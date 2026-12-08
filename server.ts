import "dotenv/config";
import type { ChildProcess } from "child_process";
import express from "express";
import fs from "fs";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import {
  generateSpeechWavBuffer,
  generateStoryRecap,
  regenerateRecapParagraph,
  runWithModelFallback,
  testGeminiConnection,
  testSingleKeySlot,
  transcribeAudioFile,
  translateSubtitleSegments,
} from "./server/aiService.ts";
import {
  clearAllKeySlots,
  clearKeySlot,
  getKeyPoolState,
  hasAnyConfiguredKey,
  updateKeyPoolConfig,
} from "./server/keyPoolService.ts";
import {
  adjustWavSpeedAndOffset,
  buildAssContent,
  buildJsonSubtitleContent,
  buildSrtContent,
  buildTxtContent,
  buildVttContent,
  checkFfmpegAvailable,
  extractAudio,
  extractSceneKeyframes,
  extractThumbnail,
  extractWaveformPeaks,
  mixMultitrackAudio,
  mixTimedWavClips,
  parseSrtContent,
  probeVideo,
  renderFinalVideo,
} from "./server/ffmpegService.ts";
import {
  listProvidersPublic,
  testProviderConnection,
  updateProviderConfig,
} from "./server/providerVault.ts";
import {
  addGlossaryEntry,
  deleteGlossaryEntry,
  listGlossary,
  listTranslationMemory,
} from "./server/glossaryService.ts";
import {
  synthesizeWithSelectedProvider,
  transcribeWithSelectedProvider,
  translateWithSelectedProvider,
} from "./server/multiProviderService.ts";
import {
  getSeparationEngineStatus,
  separateAudioWithDemucs,
} from "./server/audioSeparationService.ts";
import {
  cancelJob,
  createJob,
  listJobs,
  updateJob,
} from "./server/jobQueue.ts";
import {
  getDatabaseStatus,
  initDatabase,
  migrateLocalDataToMongo,
} from "./server/db.ts";
import {
  appendProjectLog,
  deleteProjectFolder,
  ensureDirectories,
  findProjectById,
  getProjectDir,
  getStorageSummary,
  listProjects,
  readProjectLog,
  renameProjectFolder,
  sanitizeFolderName,
  saveProjectSettings,
  TEMP_UPLOADS,
} from "./server/storage.ts";
import type {
  AudioMixTrack,
  EngineSettings,
  ExternalProviderId,
  ProjectRecord,
  RenderOptions,
  SubtitleSegment,
  SubtitleStyle,
} from "./server/types.ts";
import { ThinkingLevel } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

ensureDirectories();

const upload = multer({
  dest: TEMP_UPLOADS,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB max per video upload
  },
});

const activeRenderProcesses = new Map<string, ChildProcess>();
const cancelledProjects = new Set<string>();

function defaultSubtitleStyle(): SubtitleStyle {
  return {
    fontName: "DejaVu Sans",
    fontSize: 22,
    fontColor: "#FFFFFF",
    outlineSize: 2,
    shadowSize: 1,
    position: "bottom",
    alignment: "center",
  };
}

function defaultRenderOptions(): RenderOptions {
  return {
    resolution: "720p",
    aspectRatio: "original",
    audioMode: "replace",
    voiceVolume: 1.0,
    musicVolume: 0.35,
    burnSubtitles: true,
    codec: "h264",
  };
}

function formatError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: number }).status) || 500
      : 500;

  if (
    raw.includes("GEMINI_API_KEY") ||
    raw.includes("API_KEY_INVALID") ||
    raw.includes("PERMISSION_DENIED") ||
    status === 403
  ) {
    return {
      status: 403,
      message:
        "Gemini API key missing or invalid. Check Settings > Secrets in AI Studio.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || status === 429) {
    return {
      status: 429,
      message: "AI rate limit reached temporarily. Please wait and retry.",
    };
  }
  if (
    status === 503 ||
    /"code"\s*:\s*503\b/.test(raw) ||
    raw.includes("UNAVAILABLE") ||
    raw.toLowerCase().includes("high demand")
  ) {
    return {
      status: 503,
      message:
        "AI model is experiencing temporary high demand (503). Please retry in a few seconds.",
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: raw || "Server processing error.",
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "30mb" }));

  // ------------------------------------------------------------------
  // 1. Provider & API Key Status (Server-side only; key never exposed)
  // ------------------------------------------------------------------
  app.get("/api/providers/status", async (_req, res) => {
    const tools = await checkFfmpegAvailable();
    const storage = getStorageSummary();
    const pool = getKeyPoolState();
    const ready = hasAnyConfiguredKey();
    res.json({
      geminiConfigured: ready,
      geminiKeysCount: pool.configuredCount,
      healthyKeysCount: pool.healthyCount,
      ffmpeg: tools.ffmpeg,
      ffprobe: tools.ffprobe,
      storage,
      ttsProviders: [
        {
          id: "gemini-tts",
          name: "Gemini 3.8 Flash Lite TTS",
          khmerSupported: true,
          voices: ["Kore", "Puck", "Charon", "Fenrir", "Zephyr"],
          status: ready ? "ready" : "missing_key",
        },
      ],
    });
  });

  app.post("/api/providers/test", async (_req, res) => {
    try {
      const result = await testGeminiConnection();
      res.json(result);
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ ok: false, error: message });
    }
  });

  app.get("/api/providers/keys", (_req, res) => {
    res.json(getKeyPoolState());
  });

  app.post("/api/providers/keys", (req, res) => {
    const body = req.body as {
      rotationMode?: "round_robin" | "failover";
      apiKeys?: string[];
      slots?: Array<{
        slot: number;
        apiKey?: string;
        label?: string;
        enabled?: boolean;
        clear?: boolean;
      }>;
    };
    const nextState = updateKeyPoolConfig(body || {});
    res.json(nextState);
  });

  app.delete("/api/providers/keys", (_req, res) => {
    res.json(clearAllKeySlots());
  });

  app.delete("/api/providers/keys/:slot", (req, res) => {
    const slotNum = Number(req.params.slot);
    if (!Number.isInteger(slotNum) || slotNum < 1 || slotNum > 10) {
      return res.status(400).json({ error: "Slot must be between 1 and 10." });
    }
    res.json(clearKeySlot(slotNum));
  });

  app.post("/api/providers/keys/test", async (req, res) => {
    const { slot } = req.body as { slot?: number };
    if (typeof slot === "number") {
      if (!Number.isInteger(slot) || slot < 1 || slot > 10) {
        return res.status(400).json({ error: "Slot must be between 1 and 10." });
      }
      const result = await testSingleKeySlot(slot);
      return res.json({ results: [result], pool: getKeyPoolState() });
    }

    const current = getKeyPoolState();
    const configuredSlots = current.slots.filter((s) => s.configured);
    const results = [];
    for (const item of configuredSlots) {
      results.push(await testSingleKeySlot(item.slot));
    }
    res.json({ results, pool: getKeyPoolState() });
  });

  // ------------------------------------------------------------------
  // 2. Projects & Output Folder Management (DUBBER_OUTPUT)
  // ------------------------------------------------------------------
  app.get("/api/projects", (_req, res) => {
    const projects = listProjects();
    const storage = getStorageSummary();
    res.json({ projects, storage });
  });

  app.get("/api/projects/:id", (req, res) => {
    const project = findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: "Project not found." });
    res.json({ project });
  });

  app.patch("/api/projects/:id", (req, res) => {
    try {
      const { title, speakerVoices, segments, subtitleStyle, renderOptions, targetLanguage } =
        req.body as Partial<ProjectRecord>;
      let project = findProjectById(req.params.id);
      if (!project) return res.status(404).json({ error: "Project not found." });

      if (title && title.trim() && title.trim() !== project.title) {
        project = renameProjectFolder(project.id, title);
      }
      if (speakerVoices) project.speakerVoices = speakerVoices;
      if (segments) project.segments = segments;
      if (subtitleStyle) project.subtitleStyle = subtitleStyle;
      if (renderOptions) project.renderOptions = renderOptions;
      if (targetLanguage) project.targetLanguage = targetLanguage;

      saveProjectSettings(project);
      res.json({ project });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/projects/:id", (req, res) => {
    const proc = activeRenderProcesses.get(req.params.id);
    if (proc) {
      proc.kill("SIGTERM");
      activeRenderProcesses.delete(req.params.id);
    }
    const ok = deleteProjectFolder(req.params.id);
    if (!ok) return res.status(404).json({ error: "Project not found." });
    res.json({ ok: true });
  });

  app.get("/api/projects/:id/log", (req, res) => {
    const project = findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: "Project not found." });
    res.json({ log: readProjectLog(project.folderName) });
  });

  app.get("/api/projects/:id/files/:filename", (req, res) => {
    const project = findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const safeFile = path.basename(req.params.filename);
    const fullPath = path.join(getProjectDir(project.folderName), safeFile);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: "File not found." });
    }
    if (req.query.download === "1") {
      return res.download(fullPath, safeFile);
    }
    res.sendFile(fullPath);
  });

  // ------------------------------------------------------------------
  // 3. Video Upload & FFprobe Inspection
  // ------------------------------------------------------------------
  app.post("/api/videos/upload", upload.array("videos", 10), async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      return res.status(400).json({ error: "Please select at least one video file." });
    }

    const overwrite = req.body.overwrite === "true";
    const targetLanguage = String(req.body.targetLanguage || "km");
    const createdProjects: ProjectRecord[] = [];
    const conflicts: string[] = [];

    try {
      for (const file of files) {
        const ext = path.extname(file.originalname).toLowerCase() || ".mp4";
        const baseName = path.basename(file.originalname, ext);
        const safeFolder = sanitizeFolderName(baseName);
        let finalFolder = safeFolder;

        if (fs.existsSync(getProjectDir(safeFolder))) {
          if (!overwrite) {
            finalFolder = `${safeFolder}_${Date.now().toString().slice(-4)}`;
            conflicts.push(baseName);
          } else {
            fs.rmSync(getProjectDir(safeFolder), { recursive: true, force: true });
          }
        }

        const projectDir = getProjectDir(finalFolder);
        fs.mkdirSync(projectDir, { recursive: true });

        const originalName = `Original_Video${ext}`;
        const destVideoPath = path.join(projectDir, originalName);
        fs.renameSync(file.path, destVideoPath);

        const meta = await probeVideo(destVideoPath);
        const thumbName = "thumbnail.jpg";
        const thumbOk = await extractThumbnail(
          destVideoPath,
          path.join(projectDir, thumbName),
          meta.durationSec
        );

        const project: ProjectRecord = {
          id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          folderName: finalFolder,
          title: baseName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          sourceLanguage: "Auto",
          targetLanguage,
          status: "Waiting",
          progress: 0,
          videoMeta: {
            originalFilename: file.originalname,
            fileSizeBytes: meta.fileSizeBytes,
            durationSec: meta.durationSec,
            width: meta.width,
            height: meta.height,
            resolutionLabel: meta.resolutionLabel,
            hasAudio: meta.hasAudio,
          },
          files: {
            originalVideo: originalName,
            thumbnail: thumbOk ? thumbName : undefined,
          },
          speakerVoices: {
            "Speaker 1": "Kore",
            "Speaker 2": "Puck",
            "Speaker 3": "Charon",
          },
          segments: [],
          subtitleStyle: defaultSubtitleStyle(),
          renderOptions: defaultRenderOptions(),
        };

        saveProjectSettings(project);
        appendProjectLog(
          finalFolder,
          `Imported "${file.originalname}" (${meta.resolutionLabel}, ${meta.durationSec.toFixed(
            1
          )}s)`
        );
        createdProjects.push(project);
      }

      res.json({ projects: createdProjects, renamedConflicts: conflicts });
    } catch (err) {
      for (const f of files) {
        if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
      }
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // ------------------------------------------------------------------
  // 4. Full End-to-End Video Dubbing Pipeline (Queue Processing)
  // ------------------------------------------------------------------
  app.post("/api/projects/:id/cancel", (req, res) => {
    const project = findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: "Project not found." });

    cancelledProjects.add(project.id);
    const proc = activeRenderProcesses.get(project.id);
    if (proc) {
      proc.kill("SIGTERM");
      activeRenderProcesses.delete(project.id);
    }
    project.status = "Cancelled";
    saveProjectSettings(project);
    appendProjectLog(project.folderName, "Processing cancelled by user.");
    res.json({ project });
  });

  app.post("/api/projects/:id/process", async (req, res) => {
    const project = findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const { settings = {}, resume = false } = req.body as {
      settings?: Partial<EngineSettings>;
      resume?: boolean;
    };
    cancelledProjects.delete(project.id);

    const checkCancel = () => {
      if (cancelledProjects.has(project.id)) {
        throw new Error("CANCELLED");
      }
    };

    try {
      const dir = getProjectDir(project.folderName);
      const videoName = project.files.originalVideo;
      if (!videoName) {
        return res.status(400).json({ error: "Original video missing." });
      }
      const videoPath = path.join(dir, videoName);
      const targetLang = settings.targetLanguage || project.targetLanguage || "km";
      const mp3Name = "extracted_audio.mp3";
      const mp3Path = path.join(dir, mp3Name);

      // Step 1: Extract Audio (reuse if resuming and file exists)
      if (resume && project.files.extractedAudio && fs.existsSync(mp3Path)) {
        appendProjectLog(project.folderName, "Resuming: reusing extracted_audio.mp3.");
      } else {
        project.status = "Extracting Audio";
        project.progress = 12;
        project.errorMessage = undefined;
        saveProjectSettings(project);
        appendProjectLog(project.folderName, "Step 1: Extracting audio via FFmpeg...");

        await extractAudio(videoPath, mp3Path);
        project.files.extractedAudio = mp3Name;
        saveProjectSettings(project);
      }
      checkCancel();

      // Step 2: Transcribe + Diarize (reuse if resuming and segments exist)
      if (resume && project.segments.length > 0) {
        appendProjectLog(
          project.folderName,
          `Resuming: reusing ${project.segments.length} transcribed segments.`
        );
      } else {
        project.status = "Transcribing";
        project.progress = 28;
        saveProjectSettings(project);
        appendProjectLog(
          project.folderName,
          "Step 2: Transcribing speech & detecting speakers..."
        );

        const transcript = await transcribeAudioFile({
          audioPath: mp3Path,
          durationSec: project.videoMeta?.durationSec || 60,
          settings,
        });
        project.sourceLanguage = transcript.detectedLanguage;
        project.segments = transcript.segments;
        saveProjectSettings(project);
        appendProjectLog(
          project.folderName,
          `Detected language: ${transcript.detectedLanguage}, segments: ${transcript.segments.length}`
        );
      }
      checkCancel();

      if (project.segments.length === 0) {
        throw new Error(
          "No spoken dialogue was detected in the video audio track."
        );
      }

      // Step 3: Translate (reuse if resuming and all segments already translated for same target language)
      const allTranslated =
        project.segments.length > 0 &&
        project.segments.every((s) => Boolean(s.translatedText?.trim()));
      if (resume && allTranslated && project.targetLanguage === targetLang) {
        appendProjectLog(
          project.folderName,
          `Resuming: reusing ${project.segments.length} translated segments (${targetLang}).`
        );
      } else {
        project.status = "Translating";
        project.progress = 48;
        saveProjectSettings(project);
        project.targetLanguage = targetLang;
        appendProjectLog(
          project.folderName,
          `Step 3: Translating ${project.segments.length} segments to ${targetLang}...`
        );

        const translated = await translateSubtitleSegments({
          segments: project.segments,
          targetLanguage: targetLang,
          settings,
        });
        project.segments = translated.segments;

        // Save SRT
        const srtName = "Khmer_Subtitles.srt";
        fs.writeFileSync(
          path.join(dir, srtName),
          buildSrtContent(project.segments, true),
          "utf-8"
        );
        project.files.subtitlesSrt = srtName;
        saveProjectSettings(project);
      }
      checkCancel();

      // Step 4: Generate Khmer TTS Voice per speaker
      project.status = "Generating Voice";
      project.progress = 64;
      project.errorMessage = undefined;
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        "Step 4: Synthesizing dubbed voiceover via Gemini TTS..."
      );

      const tempClipsDir = path.join(dir, "_clips");
      if (!fs.existsSync(tempClipsDir)) {
        fs.mkdirSync(tempClipsDir, { recursive: true });
      }

      const timedClips: Array<{
        startSec: number;
        endSec?: number;
        wavPath: string;
      }> = [];
      for (let i = 0; i < project.segments.length; i++) {
        checkCancel();
        const seg = project.segments[i];
        const clipPath = path.join(tempClipsDir, `clip_${i}.wav`);
        const cachedOk =
          resume && fs.existsSync(clipPath) && fs.statSync(clipPath).size > 44;

        if (!cachedOk) {
          const voiceName =
            project.speakerVoices[seg.speaker] ||
            (settings.ttsVoiceGender === "male" ? "Charon" : "Kore");
          const wavBuf = await generateSpeechWavBuffer({
            text: seg.translatedText || seg.originalText,
            voiceName,
            style: "Natural expressive movie dubbing voice",
          });
          fs.writeFileSync(clipPath, wavBuf);
          if (i < project.segments.length - 1) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        timedClips.push({
          startSec: seg.startSec,
          endSec: seg.endSec,
          wavPath: clipPath,
        });
      }

      // Step 5: Synchronizing timeline audio
      project.status = "Synchronizing";
      project.progress = 78;
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        "Step 5: Synchronizing dubbed audio timeline..."
      );

      const voiceWavName = "Khmer_Voice.wav";
      const voiceWavPath = path.join(dir, voiceWavName);
      await mixTimedWavClips(
        timedClips,
        voiceWavPath,
        settings.speakingSpeed || 1.0,
        settings.audioOffsetMs || 0,
        settings.timingSync || "auto"
      );
      fs.rmSync(tempClipsDir, { recursive: true, force: true });
      project.files.khmerVoice = voiceWavName;
      saveProjectSettings(project);
      checkCancel();

      // Step 6: Render Final MP4 via FFmpeg
      project.status = "Rendering";
      project.progress = 85;
      saveProjectSettings(project);
      appendProjectLog(project.folderName, "Step 6: Rendering final MP4 video...");

      const assPath = path.join(dir, "styled_subtitles.ass");
      fs.writeFileSync(
        assPath,
        buildAssContent(project.segments, project.subtitleStyle, true),
        "utf-8"
      );

      const dubbedName = "Khmer_Dubbed.mp4";
      const dubbedPath = path.join(dir, dubbedName);
      const renderResult = await renderFinalVideo({
        videoPath,
        hasOriginalAudio: Boolean(project.videoMeta?.hasAudio),
        durationSec: project.videoMeta?.durationSec || 10,
        voiceWavPath,
        assPath,
        outputVideoPath: dubbedPath,
        renderOptions: project.renderOptions,
        gpuHardwareAcceleration: Boolean(settings.gpuHardwareAcceleration),
        renderingProfile: settings.renderingProfile || "balanced_cpu",
        onProgress: (pct) => {
          project.progress = Math.min(99, 85 + Math.round(pct * 0.14));
          saveProjectSettings(project);
        },
        onSpawn: (proc) => activeRenderProcesses.set(project.id, proc),
      });
      appendProjectLog(
        project.folderName,
        `Video encoder used: ${renderResult.usedEncoder}`
      );

      activeRenderProcesses.delete(project.id);
      project.files.dubbedVideo = dubbedName;
      project.status = "Completed";
      project.progress = 100;
      saveProjectSettings(project);
      appendProjectLog(project.folderName, "Completed full dubbing & render pipeline.");
      res.json({ project });
    } catch (err) {
      activeRenderProcesses.delete(project.id);
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (rawMsg === "CANCELLED") {
        project.status = "Cancelled";
      } else {
        project.status = "Failed";
        project.errorMessage = formatError(err).message;
      }
      saveProjectSettings(project);
      appendProjectLog(project.folderName, `Error: ${project.errorMessage || rawMsg}`);
      const { status, message } = formatError(err);
      res.status(rawMsg === "CANCELLED" ? 200 : status).json({
        project,
        error: rawMsg === "CANCELLED" ? undefined : message,
      });
    }
  });

  // ------------------------------------------------------------------
  // 5. Individual Pipeline Steps (Transcription, Translation, Subtitles, Render)
  // ------------------------------------------------------------------
  app.post("/api/transcription", async (req, res) => {
    try {
      const { projectId, settings = {} } = req.body as {
        projectId: string;
        settings?: Partial<EngineSettings>;
      };
      const project = findProjectById(projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });

      const dir = getProjectDir(project.folderName);
      const videoPath = path.join(dir, project.files.originalVideo || "");
      if (!fs.existsSync(videoPath)) {
        return res.status(400).json({ error: "Original video missing." });
      }

      const mp3Name = "extracted_audio.mp3";
      const mp3Path = path.join(dir, mp3Name);
      await extractAudio(videoPath, mp3Path);
      project.files.extractedAudio = mp3Name;

      const transcript = await transcribeAudioFile({
        audioPath: mp3Path,
        durationSec: project.videoMeta?.durationSec || 60,
        settings,
      });

      project.sourceLanguage = transcript.detectedLanguage;
      project.segments = transcript.segments;
      const origSrtName = "Original_Subtitles.srt";
      fs.writeFileSync(
        path.join(dir, origSrtName),
        buildSrtContent(project.segments, false),
        "utf-8"
      );
      if (!project.files.subtitlesSrt) {
        project.files.subtitlesSrt = origSrtName;
      }
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        `Transcribed ${transcript.segments.length} segments (${transcript.detectedLanguage}) and generated ${origSrtName}.`
      );
      res.json({ project, rawTranscript: transcript.rawTranscript });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/translation", async (req, res) => {
    try {
      const { projectId, targetLanguage, settings = {} } = req.body as {
        projectId: string;
        targetLanguage?: string;
        settings?: Partial<EngineSettings>;
      };
      const project = findProjectById(projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });
      if (project.segments.length === 0) {
        return res
          .status(400)
          .json({ error: "No subtitle segments found. Run transcription first." });
      }

      const lang = targetLanguage || project.targetLanguage || "km";
      const translated = await translateSubtitleSegments({
        segments: project.segments,
        targetLanguage: lang,
        settings,
      });
      project.targetLanguage = lang;
      project.segments = translated.segments;

      const srtName = "Khmer_Subtitles.srt";
      fs.writeFileSync(
        path.join(getProjectDir(project.folderName), srtName),
        buildSrtContent(project.segments, true),
        "utf-8"
      );
      project.files.subtitlesSrt = srtName;
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        `Translated subtitles to ${lang} using ${translated.modelUsed}.`
      );
      res.json({ project, modelUsed: translated.modelUsed });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/subtitles/export", (req, res) => {
    const {
      segments = [],
      format = "srt",
      style = defaultSubtitleStyle(),
      useTranslated = true,
    } = req.body as {
      segments: SubtitleSegment[];
      format: "srt" | "vtt" | "ass" | "txt" | "json";
      style?: SubtitleStyle;
      useTranslated?: boolean;
    };

    let content = "";
    if (format === "vtt") content = buildVttContent(segments, useTranslated);
    else if (format === "ass")
      content = buildAssContent(segments, style, useTranslated);
    else if (format === "txt") {
      content = buildTxtContent(segments, useTranslated);
    } else if (format === "json") {
      content = buildJsonSubtitleContent(segments);
    } else {
      content = buildSrtContent(segments, useTranslated);
    }
    res.json({ content, format });
  });

  app.post("/api/subtitles/import", (req, res) => {
    const { projectId, srtContent } = req.body as {
      projectId?: string;
      srtContent?: string;
    };
    if (!srtContent || !srtContent.trim()) {
      return res.status(400).json({ error: "SRT content is required." });
    }
    const segments = parseSrtContent(srtContent);
    if (segments.length === 0) {
      return res
        .status(400)
        .json({ error: "No valid subtitle entries found in SRT content." });
    }
    if (projectId) {
      const project = findProjectById(projectId);
      if (project) {
        project.segments = segments;
        const dir = getProjectDir(project.folderName);
        fs.writeFileSync(
          path.join(dir, "Khmer_Subtitles.srt"),
          buildSrtContent(segments, true),
          "utf-8"
        );
        project.files.subtitlesSrt = "Khmer_Subtitles.srt";
        saveProjectSettings(project);
        appendProjectLog(
          project.folderName,
          `Imported ${segments.length} subtitle segments from SRT.`
        );
        return res.json({ project, segments });
      }
    }
    res.json({ segments });
  });

  app.post("/api/voices/generate", async (req, res) => {
    try {
      const {
        text,
        voiceName = "Kore",
        style = "Clear, expressive narrator voice",
        speed = 1.0,
        pitch = "+0Hz",
        provider = "gemini",
      } = req.body as {
        text: string;
        voiceName?: string;
        style?: string;
        speed?: number;
        pitch?: string;
        provider?: ExternalProviderId;
      };

      const wavBuffer =
        provider && provider !== "gemini"
          ? await synthesizeWithSelectedProvider({
              provider,
              text,
              voiceName,
              speed,
              pitch,
              styleInstruction: style,
            })
          : await generateSpeechWavBuffer({ text, voiceName, style });

      if (provider === "gemini" && Math.abs((speed || 1.0) - 1.0) > 0.02) {
        const tmpIn = path.join(TEMP_UPLOADS, `tts_in_${Date.now()}.wav`);
        const tmpOut = path.join(TEMP_UPLOADS, `tts_out_${Date.now()}.wav`);
        fs.writeFileSync(tmpIn, wavBuffer);
        await adjustWavSpeedAndOffset(tmpIn, tmpOut, speed, 0);
        const adjusted = fs.readFileSync(tmpOut);
        fs.unlinkSync(tmpIn);
        fs.unlinkSync(tmpOut);
        return res.json({
          audioBase64: adjusted.toString("base64"),
          mimeType: "audio/wav",
          provider,
        });
      }

      res.json({
        audioBase64: wavBuffer.toString("base64"),
        mimeType: "audio/wav",
        provider,
      });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/voices/dub-project", async (req, res) => {
    try {
      const {
        projectId,
        speakingSpeed = 1.0,
        audioOffsetMs = 0,
        timingSync = "auto",
      } = req.body as {
        projectId: string;
        speakingSpeed?: number;
        audioOffsetMs?: number;
        timingSync?: "auto" | "match_subtitle" | "manual";
      };
      const project = findProjectById(projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });
      if (project.segments.length === 0) {
        return res.status(400).json({ error: "No dialogue segments available." });
      }

      const dir = getProjectDir(project.folderName);
      const tempClipsDir = path.join(dir, "_clips");
      if (!fs.existsSync(tempClipsDir)) {
        fs.mkdirSync(tempClipsDir, { recursive: true });
      }

      const timedClips: Array<{
        startSec: number;
        endSec?: number;
        wavPath: string;
      }> = [];
      for (let i = 0; i < project.segments.length; i++) {
        const seg = project.segments[i];
        const voiceName = project.speakerVoices[seg.speaker] || "Kore";
        const wavBuf = await generateSpeechWavBuffer({
          text: seg.translatedText || seg.originalText,
          voiceName,
          style: "Natural expressive dubbing",
        });
        const clipPath = path.join(tempClipsDir, `clip_${i}.wav`);
        fs.writeFileSync(clipPath, wavBuf);
        timedClips.push({
          startSec: seg.startSec,
          endSec: seg.endSec,
          wavPath: clipPath,
        });
      }

      const voiceWavName = "Khmer_Voice.wav";
      const voiceWavPath = path.join(dir, voiceWavName);
      await mixTimedWavClips(
        timedClips,
        voiceWavPath,
        speakingSpeed,
        audioOffsetMs,
        timingSync
      );
      fs.rmSync(tempClipsDir, { recursive: true, force: true });

      project.files.khmerVoice = voiceWavName;
      saveProjectSettings(project);
      appendProjectLog(project.folderName, "Generated multi-speaker Khmer_Voice.wav");
      res.json({ project });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/render", async (req, res) => {
    const {
      projectId,
      renderOptions,
      subtitleStyle,
      gpuHardwareAcceleration = false,
      renderingProfile = "balanced_cpu",
      mode = "dubbed",
    } = req.body as {
      projectId: string;
      renderOptions?: RenderOptions;
      subtitleStyle?: SubtitleStyle;
      gpuHardwareAcceleration?: boolean;
      renderingProfile?: "balanced_cpu" | "speed_gpu" | "high_quality_cpu";
      mode?: "dubbed" | "recap";
    };

    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    try {
      const dir = getProjectDir(project.folderName);
      const videoPath = path.join(dir, project.files.originalVideo || "");
      if (!fs.existsSync(videoPath)) {
        return res.status(400).json({ error: "Original video file not found." });
      }

      if (renderOptions) project.renderOptions = renderOptions;
      if (subtitleStyle) project.subtitleStyle = subtitleStyle;

      project.status = "Rendering";
      project.progress = 10;
      saveProjectSettings(project);

      const assPath = path.join(dir, "styled_subtitles.ass");
      if (project.segments.length > 0) {
        fs.writeFileSync(
          assPath,
          buildAssContent(project.segments, project.subtitleStyle, true),
          "utf-8"
        );
      }

      const voiceWavPath = project.files.mixedAudio
        ? path.join(dir, project.files.mixedAudio)
        : project.files.khmerVoice
          ? path.join(dir, project.files.khmerVoice)
          : undefined;
      const ext: "mp4" | "mkv" =
        project.renderOptions.container === "mkv" ? "mkv" : "mp4";
      const outName =
        mode === "recap" ? `Story_Recap.${ext}` : `Khmer_Dubbed.${ext}`;
      const outPath = path.join(dir, outName);

      const job = createJob({
        projectId: project.id,
        projectTitle: project.title,
        type: "render",
        message: `Rendering ${outName} (${project.renderOptions.resolution})`,
      });

      const renderResult = await renderFinalVideo({
        videoPath,
        hasOriginalAudio: Boolean(project.videoMeta?.hasAudio),
        durationSec: project.videoMeta?.durationSec || 10,
        voiceWavPath,
        assPath: project.segments.length > 0 ? assPath : undefined,
        outputVideoPath: outPath,
        renderOptions: project.renderOptions,
        gpuHardwareAcceleration: Boolean(gpuHardwareAcceleration),
        renderingProfile,
        onProgress: (pct) => {
          project.progress = pct;
          saveProjectSettings(project);
          updateJob(job.id, { progress: pct });
        },
        onSpawn: (proc) => activeRenderProcesses.set(project.id, proc),
      });

      activeRenderProcesses.delete(project.id);
      if (mode === "recap") project.files.recapVideo = outName;
      else project.files.dubbedVideo = outName;

      const sizeBytes = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
      project.exportHistory = [
        {
          id: `exp_${Date.now()}`,
          filename: outName,
          format: ext,
          resolution: project.renderOptions.resolution,
          sizeBytes,
          createdAt: new Date().toISOString(),
        },
        ...(project.exportHistory || []),
      ].slice(0, 30);

      project.status = "Completed";
      project.progress = 100;
      saveProjectSettings(project);
      updateJob(job.id, {
        status: "completed",
        progress: 100,
        message: `Rendered ${outName} (${renderResult.usedEncoder})`,
        logLine: `Render complete: ${outName}`,
      });
      appendProjectLog(
        project.folderName,
        `Rendered ${outName} successfully (${renderResult.usedEncoder}).`
      );
      res.json({ project });
    } catch (err) {
      activeRenderProcesses.delete(project.id);
      const rawMsg = err instanceof Error ? err.message : String(err);
      project.status = rawMsg === "CANCELLED" ? "Cancelled" : "Failed";
      project.errorMessage = rawMsg === "CANCELLED" ? undefined : formatError(err).message;
      saveProjectSettings(project);
      const { status, message } = formatError(err);
      res.status(rawMsg === "CANCELLED" ? 200 : status).json({
        project,
        error: rawMsg === "CANCELLED" ? undefined : message,
      });
    }
  });

  // ------------------------------------------------------------------
  // 6. AI Story Recap Studio (Project-based or Standalone Text)
  // ------------------------------------------------------------------
  app.post("/api/recap", async (req, res) => {
    try {
      const {
        projectId,
        sourceText = "",
        style = "Movie Summary",
        length = "medium",
        customMinutes,
        targetLanguage = "km",
        settings = {},
      } = req.body as {
        projectId?: string;
        sourceText?: string;
        style?: string;
        length?: string;
        customMinutes?: number;
        targetLanguage?: string;
        settings?: Partial<EngineSettings>;
      };

      let inputMaterial = sourceText.trim();
      let project: ProjectRecord | null = null;

      if (projectId) {
        project = findProjectById(projectId);
        if (!project) return res.status(404).json({ error: "Project not found." });

        if (!inputMaterial) {
          if (project.segments.length > 0) {
            inputMaterial = project.segments
              .map((s) => `[${s.speaker}] ${s.originalText}`)
              .join("\n");
          } else if (project.files.originalVideo) {
            const dir = getProjectDir(project.folderName);
            const mp3Path = path.join(dir, "extracted_audio.mp3");
            if (!fs.existsSync(mp3Path)) {
              await extractAudio(path.join(dir, project.files.originalVideo), mp3Path);
              project.files.extractedAudio = "extracted_audio.mp3";
            }
            const tr = await transcribeAudioFile({
              audioPath: mp3Path,
              durationSec: project.videoMeta?.durationSec || 60,
              settings,
            });
            project.segments = tr.segments;
            project.sourceLanguage = tr.detectedLanguage;
            inputMaterial = tr.rawTranscript;
          }
        }
      }

      if (!inputMaterial) {
        return res
          .status(400)
          .json({ error: "Provide story text or select a video project with audio." });
      }

      const { recap, modelUsed } = await generateStoryRecap({
        sourceText: inputMaterial,
        style,
        length,
        customMinutes,
        targetLanguage,
        settings,
      });

      if (project) {
        project.recap = recap;
        const scriptName = "Story_Recap_Script.txt";
        fs.writeFileSync(
          path.join(getProjectDir(project.folderName), scriptName),
          `${recap.title}\n\n${recap.fullScript}`,
          "utf-8"
        );
        project.files.recapScript = scriptName;
        saveProjectSettings(project);
        appendProjectLog(
          project.folderName,
          `Generated Story Recap (${style}, ${length}) using ${modelUsed}.`
        );
      }

      res.json({ recap, project, modelUsed });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/recap/regenerate-paragraph", async (req, res) => {
    try {
      const {
        fullContext,
        heading,
        currentText,
        instruction,
        targetLanguage = "km",
      } = req.body as {
        fullContext: string;
        heading: string;
        currentText: string;
        instruction: string;
        targetLanguage?: string;
      };
      const updatedText = await regenerateRecapParagraph({
        fullContext,
        heading,
        currentText,
        instruction,
        targetLanguage,
      });
      res.json({ text: updatedText });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/recap/synthesize-voice", async (req, res) => {
    try {
      const {
        projectId,
        scriptText,
        voiceName = "Kore",
        speakingSpeed = 1.0,
      } = req.body as {
        projectId: string;
        scriptText: string;
        voiceName?: string;
        speakingSpeed?: number;
      };
      const project = findProjectById(projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });

      const wavBuf = await generateSpeechWavBuffer({
        text: scriptText,
        voiceName,
        style: "Engaging dramatic Khmer movie recap narrator",
      });

      const dir = getProjectDir(project.folderName);
      const voiceNameFile = "Khmer_Voice.wav";
      const outPath = path.join(dir, voiceNameFile);
      const tmpIn = path.join(TEMP_UPLOADS, `recap_tts_${Date.now()}.wav`);
      fs.writeFileSync(tmpIn, wavBuf);
      await adjustWavSpeedAndOffset(tmpIn, outPath, speakingSpeed, 0);
      fs.unlinkSync(tmpIn);

      project.files.khmerVoice = voiceNameFile;
      saveProjectSettings(project);
      appendProjectLog(project.folderName, "Generated Khmer Story Recap voiceover.");
      res.json({ project });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Standalone quick text translator
  app.post("/api/translate-text", async (req, res) => {
    try {
      const { text, targetLanguage = "km", mode = "natural" } = req.body as {
        text: string;
        targetLanguage?: string;
        mode?: string;
      };
      if (!text?.trim()) {
        return res.status(400).json({ error: "Input text is required." });
      }
      const { result: resp } = await runWithModelFallback({}, (model, ai) =>
        ai.models.generateContent({
          model,
          contents: `Translate the following text into ${targetLanguage} (${mode} style):\n\n${text}`,
          config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
        })
      );
      res.json({ translatedText: (resp.text || "").trim() });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // ------------------------------------------------------------------
  // 7. Pro Platform Extensions: Multi-Provider Vault, Glossary, Demucs, Mixer, Scenes & Jobs
  // ------------------------------------------------------------------
  app.get("/api/providers/vault", async (_req, res) => {
    try {
      const providers = await listProvidersPublic();
      res.json({ providers });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/providers/vault/:id", async (req, res) => {
    try {
      const id = req.params.id as ExternalProviderId;
      updateProviderConfig(id, req.body || {});
      const providers = await listProvidersPublic();
      res.json({ providers });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/providers/vault/:id/test", async (req, res) => {
    try {
      const id = req.params.id as ExternalProviderId;
      const result = await testProviderConnection(id);
      const providers = await listProvidersPublic();
      res.json({ result, providers });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/glossary", (_req, res) => {
    res.json({ glossary: listGlossary(), memoryCount: listTranslationMemory().length });
  });

  app.post("/api/glossary", (req, res) => {
    const { source, target, sourceLang, targetLang, notes } = req.body as {
      source?: string;
      target?: string;
      sourceLang?: string;
      targetLang?: string;
      notes?: string;
    };
    if (!source?.trim() || !target?.trim()) {
      return res.status(400).json({ error: "Both source and target terms are required." });
    }
    const entry = addGlossaryEntry({ source, target, sourceLang, targetLang, notes });
    res.json({ entry, glossary: listGlossary() });
  });

  app.delete("/api/glossary/:id", (req, res) => {
    deleteGlossaryEntry(req.params.id);
    res.json({ glossary: listGlossary() });
  });

  app.get("/api/translation-memory", (_req, res) => {
    res.json({ entries: listTranslationMemory() });
  });

  app.post("/api/transcription/provider", async (req, res) => {
    const { projectId, provider = "gemini", settings } = req.body as {
      projectId: string;
      provider?: ExternalProviderId;
      settings?: Partial<EngineSettings>;
    };
    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const job = createJob({
      projectId: project.id,
      projectTitle: project.title,
      type: "transcribe",
      message: `Transcribing with ${provider}`,
    });

    try {
      const dir = getProjectDir(project.folderName);
      const audioPath = path.join(dir, project.files.extractedAudio || "extracted_audio.mp3");
      if (!fs.existsSync(audioPath)) {
        const vid = path.join(dir, project.files.originalVideo || "");
        if (!fs.existsSync(vid)) throw new Error("No video or audio file found.");
        await extractAudio(vid, audioPath);
        project.files.extractedAudio = "extracted_audio.mp3";
      }

      const result = await transcribeWithSelectedProvider({
        provider,
        audioPath,
        durationSec: project.videoMeta?.durationSec || 30,
        settings,
        targetLanguage: project.targetLanguage,
      });

      project.sourceLanguage = result.detectedLanguage;
      project.segments = result.segments;
      saveProjectSettings(project);
      updateJob(job.id, {
        status: "completed",
        progress: 100,
        message: `Transcribed ${result.segments.length} segments via ${provider}`,
      });
      res.json({ project, detectedLanguage: result.detectedLanguage });
    } catch (err) {
      const { status, message } = formatError(err);
      updateJob(job.id, { status: "failed", error: message, message });
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/translation/provider", async (req, res) => {
    const {
      projectId,
      provider = "gemini",
      targetLanguage = "Khmer",
      mode = "natural",
      settings,
    } = req.body as {
      projectId: string;
      provider?: ExternalProviderId;
      targetLanguage?: string;
      mode?: string;
      settings?: Partial<EngineSettings>;
    };
    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const job = createJob({
      projectId: project.id,
      projectTitle: project.title,
      type: "translate",
      message: `Translating to ${targetLanguage} via ${provider}`,
    });

    try {
      const translated = await translateWithSelectedProvider({
        provider,
        segments: project.segments,
        targetLanguage,
        mode,
        settings,
      });
      project.targetLanguage = targetLanguage;
      project.segments = translated;
      const dir = getProjectDir(project.folderName);
      fs.writeFileSync(
        path.join(dir, "Khmer_Subtitles.srt"),
        buildSrtContent(translated, true),
        "utf-8"
      );
      project.files.subtitlesSrt = "Khmer_Subtitles.srt";
      saveProjectSettings(project);
      updateJob(job.id, {
        status: "completed",
        progress: 100,
        message: `Translated ${translated.length} segments to ${targetLanguage}`,
      });
      res.json({ project });
    } catch (err) {
      const { status, message } = formatError(err);
      updateJob(job.id, { status: "failed", error: message, message });
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/audio/separation/status", async (_req, res) => {
    const engines = await getSeparationEngineStatus();
    res.json({ engines });
  });

  app.post("/api/audio/separate", async (req, res) => {
    const { projectId, model = "htdemucs", device = "cpu" } = req.body as {
      projectId: string;
      model?: string;
      device?: "cpu" | "cuda";
    };
    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const job = createJob({
      projectId: project.id,
      projectTitle: project.title,
      type: "separate",
      message: `Separating vocals & instrumental with Demucs (${model})`,
    });

    try {
      const dir = getProjectDir(project.folderName);
      const audioPath = path.join(dir, project.files.extractedAudio || "extracted_audio.mp3");
      if (!fs.existsSync(audioPath)) {
        const videoPath = path.join(dir, project.files.originalVideo || "");
        if (!fs.existsSync(videoPath)) {
          throw new Error("No audio or original video found in project.");
        }
        await extractAudio(videoPath, audioPath);
        project.files.extractedAudio = "extracted_audio.mp3";
      }

      const { vocalsFile, instrumentalFile } = await separateAudioWithDemucs({
        inputAudioPath: audioPath,
        projectDir: dir,
        model,
        device,
        onLog: (line) => updateJob(job.id, { logLine: line, progress: 50 }),
      });

      project.files.vocalsStem = vocalsFile;
      project.files.instrumentalStem = instrumentalFile;
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        `Separated stems via Demucs: ${vocalsFile}, ${instrumentalFile}`
      );
      updateJob(job.id, {
        status: "completed",
        progress: 100,
        message: "Vocal & instrumental separation completed",
      });
      res.json({ project, vocalsFile, instrumentalFile });
    } catch (err) {
      const { status, message } = formatError(err);
      updateJob(job.id, { status: "failed", error: message, message });
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/audio/waveform/:projectId", async (req, res) => {
    try {
      const project = findProjectById(req.params.projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });
      const file =
        String(req.query.file || "") ||
        project.files.extractedAudio ||
        project.files.originalVideo ||
        "";
      const dir = getProjectDir(project.folderName);
      const fullPath = path.join(dir, path.basename(file));
      if (!file || !fs.existsSync(fullPath)) {
        return res.json({ peaks: [], file });
      }
      const peaks = await extractWaveformPeaks(fullPath, 100);
      res.json({ peaks, file: path.basename(file) });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post(
    "/api/audio/upload-track/:projectId",
    upload.single("audio"),
    (req, res) => {
      const project = findProjectById(req.params.projectId);
      if (!project) return res.status(404).json({ error: "Project not found." });
      const file = req.file;
      if (!file) return res.status(400).json({ error: "Audio file is required." });

      const dir = getProjectDir(project.folderName);
      const safeName = `track_${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const dest = path.join(dir, safeName);
      fs.renameSync(file.path, dest);
      res.json({ filename: safeName });
    }
  );

  app.post("/api/audio/mix", async (req, res) => {
    const { projectId, tracks = [] } = req.body as {
      projectId: string;
      tracks: AudioMixTrack[];
    };
    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    const job = createJob({
      projectId: project.id,
      projectTitle: project.title,
      type: "mix",
      message: `Mixing ${tracks.length} audio tracks via FFmpeg`,
    });

    try {
      const dir = getProjectDir(project.folderName);
      const outFile = "Mixed_Master.wav";
      const outPath = path.join(dir, outFile);
      await mixMultitrackAudio({ tracks, projectDir: dir, outputWavPath: outPath });

      project.audioMixTracks = tracks;
      project.files.mixedAudio = outFile;
      saveProjectSettings(project);
      appendProjectLog(project.folderName, `Mixed multitrack audio -> ${outFile}`);
      updateJob(job.id, {
        status: "completed",
        progress: 100,
        message: `Mixed master saved to ${outFile}`,
      });
      res.json({ project, mixedFile: outFile });
    } catch (err) {
      const { status, message } = formatError(err);
      updateJob(job.id, { status: "failed", error: message, message });
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/recap/extract-scenes", async (req, res) => {
    const { projectId, maxFrames = 6 } = req.body as {
      projectId: string;
      maxFrames?: number;
    };
    const project = findProjectById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found." });

    try {
      const dir = getProjectDir(project.folderName);
      const videoPath = path.join(dir, project.files.originalVideo || "");
      if (!fs.existsSync(videoPath)) {
        return res.status(400).json({ error: "Original video file not found." });
      }
      const scenes = await extractSceneKeyframes({
        videoPath,
        projectDir: dir,
        durationSec: project.videoMeta?.durationSec || 30,
        maxFrames,
      });
      project.scenes = scenes;
      saveProjectSettings(project);
      appendProjectLog(
        project.folderName,
        `Extracted ${scenes.length} scene keyframes for Story Recap.`
      );
      res.json({ project, scenes });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/jobs", (_req, res) => {
    res.json({ jobs: listJobs() });
  });

  app.post("/api/jobs/:id/cancel", (req, res) => {
    const ok = cancelJob(req.params.id);
    res.json({ ok, jobs: listJobs() });
  });

  // ------------------------------------------------------------------
  // 8. MongoDB Database Status, Reconnect & Migration
  // ------------------------------------------------------------------
  app.get("/api/database/status", async (_req, res) => {
    try {
      const status = await getDatabaseStatus();
      res.json({ database: status });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/database/reconnect", async (_req, res) => {
    try {
      const result = await initDatabase();
      if (result.connected) {
        await migrateLocalDataToMongo({
          projects: listProjects(),
          glossary: listGlossary(),
          translationMemory: listTranslationMemory(),
          jobs: listJobs(),
        });
      }
      const database = await getDatabaseStatus();
      res.json({ ok: result.connected, error: result.error, database });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/database/migrate", async (_req, res) => {
    try {
      const migrated = await migrateLocalDataToMongo({
        projects: listProjects(),
        glossary: listGlossary(),
        translationMemory: listTranslationMemory(),
        jobs: listJobs(),
      });
      const database = await getDatabaseStatus();
      res.json({ ok: true, migrated, database });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Guarantee all unmatched /api/* routes and middleware errors return JSON (never HTML)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  app.use(
    "/api",
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  );

  // Mount Vite asynchronously in dev so /api/* routes listen immediately on restart
  if (process.env.NODE_ENV !== "production") {
    const vitePromise = import("vite").then(({ createServer: createViteServer }) =>
      createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      })
    );
    app.use((req, res, next) => {
      vitePromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build artifacts not found.");
      }
    });
  }

  const dbInit = await initDatabase();
  if (dbInit.connected) {
    await migrateLocalDataToMongo({
      projects: listProjects(),
      glossary: listGlossary(),
      translationMemory: listTranslationMemory(),
      jobs: listJobs(),
    }).catch((err) => console.error("[DB] Initial sync warning:", err));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`AI VIDEO TRANSLATOR PRO running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
