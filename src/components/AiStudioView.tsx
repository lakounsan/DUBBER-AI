import { useState } from "react";
import {
  BookOpen,
  Captions,
  Check,
  Clapperboard,
  Download,
  Film,
  Languages,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Volume2,
} from "lucide-react";
import { TARGET_LANGUAGES, UI_COPY, VOICE_CATALOG } from "../i18n/strings";
import {
  EngineSettings,
  ProjectRecord,
  RenderOptions,
  StoryRecapData,
  StudioSubTab,
  SubtitleSegment,
  SubtitleStyle,
  UiLang,
} from "../types";
import { fetchJsonWithRetry } from "../utils/safeFetchJson";

interface AiStudioViewProps {
  uiLang: UiLang;
  subTab: StudioSubTab;
  onSelectSubTab: (tab: StudioSubTab) => void;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onUpdateProject: (proj: ProjectRecord) => void;
  settings: EngineSettings;
  onGoToProjects: () => void;
  onJobStarted?: () => void;
}

const RECAP_STYLES = [
  "Movie Summary",
  "Dramatic Storytelling",
  "Professional Narration",
  "Emotional Storytelling",
  "Documentary Style",
];

export function AiStudioView({
  uiLang,
  subTab,
  onSelectSubTab,
  projects,
  activeProject,
  onSelectProject,
  onUpdateProject,
  settings,
  onGoToProjects,
  onJobStarted,
}: AiStudioViewProps) {
  const copy = UI_COPY[uiLang];
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"original" | "dubbed" | "recap">(
    "original"
  );

  // Story Recap Studio local state
  const [recapSourceText, setRecapSourceText] = useState("");
  const [recapStyle, setRecapStyle] = useState("Movie Summary");
  const [recapLength, setRecapLength] = useState("medium");
  const [customMinutes, setCustomMinutes] = useState(3);
  const [standaloneRecap, setStandaloneRecap] = useState<StoryRecapData | null>(
    null
  );
  const [regenTargetId, setRegenTargetId] = useState<string | null>(null);
  const [regenInstruction, setRegenInstruction] = useState("");

  // Khmer Voice Studio local state
  const [voiceInputText, setVoiceInputText] = useState(
    "សួស្តីអ្នកទាំងអស់គ្នា ថ្ងៃនេះយើងនឹងមកតាមដានដំណើររឿងដ៏ជក់ចិត្តមួយ។"
  );
  const [selectedVoice, setSelectedVoice] = useState("Kore");
  const [voiceEmotion, setVoiceEmotion] = useState(
    "Clear, expressive Khmer narrator voice"
  );
  const [voiceSpeed, setVoiceSpeed] = useState(settings.speakingSpeed || 1.0);
  const [generatedAudioB64, setGeneratedAudioB64] = useState<string | null>(
    null
  );

  // Subtitle saving indicator
  const [subSaved, setSubSaved] = useState(false);

  const activeRecap = activeProject?.recap || standaloneRecap;

  function notifySuccess(msg: string) {
    setSuccessMsg(msg);
    setErrorMsg(null);
    setTimeout(() => setSuccessMsg(null), 3200);
  }

  async function runApiStep(
    actionId: string,
    url: string,
    body: Record<string, unknown>,
    successLabel: string
  ) {
    setBusyAction(actionId);
    setErrorMsg(null);
    if (
      url.includes("/render") ||
      url.includes("/process")
    ) {
      onJobStarted?.();
    }
    try {
      const { res, data } = await fetchJsonWithRetry<{
        project?: ProjectRecord;
        error?: string;
        audioBase64?: string;
        recap?: StoryRecapData;
        text?: string;
        translatedText?: string;
      }>(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(data.error || "Operation failed.");
      }
      if (data.project) {
        onUpdateProject(data.project as ProjectRecord);
      }
      notifySuccess(successLabel);
      return data;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Operation failed.");
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  async function persistProjectPatch(patch: Partial<ProjectRecord>) {
    if (!activeProject) return;
    try {
      const { res, data } = await fetchJsonWithRetry<{
        project?: ProjectRecord;
      }>(`/api/projects/${activeProject.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok && data.project) {
        onUpdateProject(data.project as ProjectRecord);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save project.");
    }
  }

  async function handleGenerateStandaloneOrProjectVoice() {
    if (!voiceInputText.trim()) return;
    const data = await runApiStep(
      "tts-preview",
      "/api/voices/generate",
      {
        text: voiceInputText,
        voiceName: selectedVoice,
        style: voiceEmotion,
        speed: voiceSpeed,
      },
      uiLang === "km" ? "បានបង្កើតសំឡេងរួចរាល់" : "Voice audio generated"
    );
    if (data?.audioBase64) {
      setGeneratedAudioB64(data.audioBase64);
    }
  }

  function downloadBase64WavFile(b64: string, filename: string) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleGenerateRecap() {
    const data = await runApiStep(
      "recap-gen",
      "/api/recap",
      {
        projectId: activeProject?.id,
        sourceText: recapSourceText,
        style: recapStyle,
        length: recapLength,
        customMinutes: recapLength === "custom" ? customMinutes : undefined,
        targetLanguage: settings.targetLanguage || "km",
        settings,
      },
      uiLang === "km"
        ? "បានបង្កើតសម្រាយរឿងរួចរាល់"
        : "Story recap generated"
    );
    if (data?.recap) {
      setStandaloneRecap(data.recap as StoryRecapData);
    }
  }

  async function handleRegenerateParagraph(paraId: string) {
    if (!activeRecap) return;
    const target = activeRecap.paragraphs.find((p) => p.id === paraId);
    if (!target) return;
    setRegenTargetId(paraId);
    const data = await runApiStep(
      `regen-${paraId}`,
      "/api/recap/regenerate-paragraph",
      {
        fullContext: activeRecap.fullScript,
        heading: target.heading,
        currentText: target.text,
        instruction: regenInstruction,
        targetLanguage: settings.targetLanguage || "km",
      },
      uiLang === "km" ? "បានកែសម្រួលកថាខណ្ឌរួចរាល់" : "Paragraph regenerated"
    );
    const nextText = data?.text;
    if (nextText) {
      const updatedParas = activeRecap.paragraphs.map((p) =>
        p.id === paraId ? { ...p, text: nextText } : p
      );
      const updatedRecap: StoryRecapData = {
        ...activeRecap,
        paragraphs: updatedParas,
        fullScript: updatedParas.map((p) => `${p.heading}\n${p.text}`).join("\n\n"),
      };
      setStandaloneRecap(updatedRecap);
      if (activeProject) {
        onUpdateProject({ ...activeProject, recap: updatedRecap });
      }
    }
    setRegenTargetId(null);
    setRegenInstruction("");
  }

  function updateSegment(index: number, patch: Partial<SubtitleSegment>) {
    if (!activeProject) return;
    const next = activeProject.segments.map((s, idx) =>
      idx === index ? { ...s, ...patch } : s
    );
    onUpdateProject({ ...activeProject, segments: next });
  }

  function mergeWithNext(index: number) {
    if (!activeProject || index >= activeProject.segments.length - 1) return;
    const curr = activeProject.segments[index];
    const nextSeg = activeProject.segments[index + 1];
    const merged: SubtitleSegment = {
      ...curr,
      endSec: nextSeg.endSec,
      originalText: `${curr.originalText} ${nextSeg.originalText}`.trim(),
      translatedText: `${curr.translatedText} ${nextSeg.translatedText}`.trim(),
    };
    const nextList = [
      ...activeProject.segments.slice(0, index),
      merged,
      ...activeProject.segments.slice(index + 2),
    ];
    onUpdateProject({ ...activeProject, segments: nextList });
  }

  function splitSegment(index: number) {
    if (!activeProject) return;
    const seg = activeProject.segments[index];
    const mid = Number(((seg.startSec + seg.endSec) / 2).toFixed(2));
    const origWords = seg.originalText.split(" ");
    const halfOrig = Math.ceil(origWords.length / 2);
    const transWords = (seg.translatedText || "").split(" ");
    const halfTrans = Math.ceil(transWords.length / 2);

    const first: SubtitleSegment = {
      ...seg,
      endSec: mid,
      originalText: origWords.slice(0, halfOrig).join(" "),
      translatedText: transWords.slice(0, halfTrans).join(" "),
    };
    const second: SubtitleSegment = {
      ...seg,
      id: `${seg.id}-b-${Date.now().toString().slice(-3)}`,
      startSec: mid,
      originalText: origWords.slice(halfOrig).join(" ") || seg.originalText,
      translatedText: transWords.slice(halfTrans).join(" "),
    };

    const nextList = [
      ...activeProject.segments.slice(0, index),
      first,
      second,
      ...activeProject.segments.slice(index + 1),
    ];
    onUpdateProject({ ...activeProject, segments: nextList });
  }

  async function handleExportSubtitles(
    format: "srt" | "vtt" | "ass" | "txt" | "json",
    useTranslated = true
  ) {
    if (!activeProject) return;
    try {
      const { res, data } = await fetchJsonWithRetry<{ content?: string }>(
        "/api/subtitles/export",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            segments: activeProject.segments,
            format,
            style: activeProject.subtitleStyle,
            useTranslated,
          }),
        }
      );
      if (res.ok && data.content) {
        const blob = new Blob([data.content], {
          type: "text/plain;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const suffix = useTranslated ? "translated" : "original";
        a.download = `${activeProject.folderName}_${suffix}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed.");
    }
  }

  const subTabs: Array<{ id: StudioSubTab; label: string; icon: typeof Languages }> =
    [
      { id: "translate", label: copy.studioTabs.translate, icon: Languages },
      { id: "recap", label: copy.studioTabs.recap, icon: BookOpen },
      { id: "voice", label: copy.studioTabs.voice, icon: Mic },
      { id: "subtitles", label: copy.studioTabs.subtitles, icon: Captions },
      { id: "render", label: copy.studioTabs.render, icon: Film },
    ];

  const uniqueSpeakers = Array.from(
    new Set(activeProject?.segments.map((s) => s.speaker) || [])
  );

  const activeVideoUrl = activeProject
    ? previewMode === "dubbed" && activeProject.files.dubbedVideo
      ? `/api/projects/${activeProject.id}/files/${activeProject.files.dubbedVideo}`
      : previewMode === "recap" && activeProject.files.recapVideo
        ? `/api/projects/${activeProject.id}/files/${activeProject.files.recapVideo}`
        : activeProject.files.originalVideo
          ? `/api/projects/${activeProject.id}/files/${activeProject.files.originalVideo}`
          : null
    : null;

  return (
    <div className="space-y-5">
      {/* Studio Sub-Navigation + Active Project Selector */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {subTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectSubTab(t.id)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#1E1436] text-purple-300 border border-purple-400/40"
                    : "text-slate-300 hover:bg-[#1E1436]/60 hover:text-white border border-transparent"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="studio-proj-select" className="text-xs text-slate-400">
            {uiLang === "km" ? "គម្រោង៖" : "Project:"}
          </label>
          <select
            id="studio-proj-select"
            value={activeProject?.id || ""}
            onChange={(e) => onSelectProject(e.target.value)}
            className="max-w-[220px] rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs font-semibold text-white focus:border-purple-400 focus:outline-none"
          >
            {projects.length === 0 && (
              <option value="">
                {uiLang === "km" ? "មិនទាន់មានវីដេអូ" : "No video imported"}
              </option>
            )}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-xs font-medium text-rose-200"
        >
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-medium text-emerald-200">
          {successMsg}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 1: VIDEO TRANSLATION & DUBBING PIPELINE                  */}
      {/* ============================================================ */}
      {subTab === "translate" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Video Player & Pipeline Steps */}
          <div className="lg:col-span-5 space-y-4">
            <div className="overflow-hidden rounded-2xl border border-[#2A1F47] bg-[#130D24] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  {uiLang === "km" ? "មើលវីដេអូ" : "Video Preview"}
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-[#1E1436] p-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("original")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      previewMode === "original"
                        ? "bg-purple-600/20 text-purple-200"
                        : "text-slate-400"
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    disabled={!activeProject?.files.dubbedVideo}
                    onClick={() => setPreviewMode("dubbed")}
                    className={`rounded px-2.5 py-1 font-medium disabled:opacity-40 ${
                      previewMode === "dubbed"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "text-slate-400"
                    }`}
                  >
                    Khmer Dubbed
                  </button>
                </div>
              </div>

              {activeVideoUrl ? (
                <video
                  key={activeVideoUrl}
                  src={activeVideoUrl}
                  controls
                  className="aspect-video w-full rounded-xl bg-black"
                />
              ) : (
                <div className="flex aspect-video flex-col items-center justify-center rounded-xl border border-dashed border-[#3B2963] bg-[#0B0714] text-center p-4">
                  <Clapperboard className="h-7 w-7 text-slate-500 mb-2" />
                  <p className="text-xs text-slate-400">
                    {uiLang === "km"
                      ? "សូមនាំចូលវីដេអូនៅផ្ទាំងគម្រោងជាមុនសិន"
                      : "Import a video in Projects to start dubbing"}
                  </p>
                  <button
                    type="button"
                    onClick={onGoToProjects}
                    className="mt-3 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950"
                  >
                    {uiLang === "km" ? "ទៅនាំចូលវីដេអូ" : "Go to Projects"}
                  </button>
                </div>
              )}

              {activeProject && (
                <div className="space-y-2.5 pt-2 border-t border-[#2A1F47]">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runApiStep(
                        "full-auto",
                        `/api/projects/${activeProject.id}/process`,
                        { settings },
                        uiLang === "km"
                          ? "ដំណើរការបកប្រែ និងផលិតវីដេអូបានបញ្ចប់!"
                          : "Full dubbing pipeline completed!"
                      )
                    }
                    className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {busyAction === "full-auto" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    <span>
                      {busyAction === "full-auto"
                        ? uiLang === "km"
                          ? "កំពុងដំណើរការស្វ័យប្រវត្តិ..."
                          : "Running Full Pipeline..."
                        : uiLang === "km"
                          ? "ដំណើរការស្វ័យប្រវត្តិទាំងអស់ (១ ចុច)"
                          : "Run Full Auto Dubbing Pipeline"}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runApiStep(
                          "transcribe",
                          "/api/transcription",
                          { projectId: activeProject.id, settings },
                          "Audio extracted & transcribed"
                        )
                      }
                      className="min-h-[40px] rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-50"
                    >
                      {busyAction === "transcribe"
                        ? "Transcribing..."
                        : "1. Transcribe"}
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyAction !== null || activeProject.segments.length === 0
                      }
                      onClick={() =>
                        runApiStep(
                          "translate",
                          "/api/translation",
                          {
                            projectId: activeProject.id,
                            targetLanguage: settings.targetLanguage,
                            settings,
                          },
                          "Dialogue translated"
                        )
                      }
                      className="min-h-[40px] rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-50"
                    >
                      {busyAction === "translate"
                        ? "Translating..."
                        : "2. Translate"}
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyAction !== null || activeProject.segments.length === 0
                      }
                      onClick={() =>
                        runApiStep(
                          "dub-voice",
                          "/api/voices/dub-project",
                          {
                            projectId: activeProject.id,
                            speakingSpeed: settings.speakingSpeed,
                            audioOffsetMs: settings.audioOffsetMs,
                            timingSync: settings.timingSync,
                          },
                          "Khmer_Voice.wav synthesized"
                        )
                      }
                      className="min-h-[40px] rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-50"
                    >
                      {busyAction === "dub-voice"
                        ? "Generating Voice..."
                        : "3. Khmer Voice"}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        runApiStep(
                          "render-mp4",
                          "/api/render",
                          {
                            projectId: activeProject.id,
                            renderOptions: activeProject.renderOptions,
                            subtitleStyle: activeProject.subtitleStyle,
                            gpuHardwareAcceleration:
                              settings.gpuHardwareAcceleration,
                            renderingProfile: settings.renderingProfile,
                            mode: "dubbed",
                          },
                          "Khmer_Dubbed.mp4 rendered!"
                        )
                      }
                      className="min-h-[40px] rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      {busyAction === "render-mp4"
                        ? "Rendering..."
                        : "4. Render MP4"}
                    </button>
                  </div>

                  {/* Quick Original Audio Mute & MP4 Download */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeProject.renderOptions.audioMode === "replace"}
                        onChange={(e) => {
                          const nextMode = e.target.checked ? "replace" : "mix";
                          const nextOpts = {
                            ...activeProject.renderOptions,
                            audioMode: nextMode as "replace" | "mix",
                          };
                          onUpdateProject({
                            ...activeProject,
                            renderOptions: nextOpts,
                          });
                          void persistProjectPatch({ renderOptions: nextOpts });
                        }}
                        className="h-3.5 w-3.5 rounded accent-cyan-400"
                      />
                      <span>
                        {uiLang === "km"
                          ? "បិទសំឡេងដើម (Mute Original)"
                          : "Mute Original Audio"}
                      </span>
                    </label>

                    {activeProject.files.dubbedVideo && (
                      <a
                        href={`/api/projects/${activeProject.id}/files/${encodeURIComponent(
                          activeProject.files.dubbedVideo
                        )}?download=1`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 px-3 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/30"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {uiLang === "km" ? "ទាញយក MP4" : "Download MP4"}
                        </span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Detected Dialogue & Translations */}
          <div className="lg:col-span-7 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A1F47] pb-3">
              <div>
                <h2 className="text-sm font-bold text-white">
                  {uiLang === "km"
                    ? "អត្ថបទសន្ទនា និងការបកប្រែ"
                    : "Transcribed Dialogue & Translation"}
                </h2>
                <p className="text-xs text-slate-400">
                  {activeProject
                    ? `${activeProject.sourceLanguage} → ${activeProject.targetLanguage.toUpperCase()} · ${activeProject.segments.length} segments`
                    : "Select a project"}
                </p>
              </div>
              {activeProject && activeProject.segments.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportSubtitles("srt", false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-purple-400/50"
                  >
                    <Download className="h-3 w-3 text-purple-300" />
                    <span>Original SRT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportSubtitles("srt", true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-purple-400/40 bg-purple-600/15 px-2.5 py-1 text-[11px] font-semibold text-purple-200 hover:bg-purple-600/25"
                  >
                    <Download className="h-3 w-3" />
                    <span>Translated SRT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectSubTab("subtitles")}
                    className="text-xs font-semibold text-purple-400 hover:text-purple-300 pl-1"
                  >
                    {uiLang === "km" ? "កែសម្រួលលម្អិត" : "Edit Timeline"}
                  </button>
                </div>
              )}
            </div>

            {!activeProject || activeProject.segments.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                {uiLang === "km"
                  ? "ចុច «1. Transcribe» ឬ «ដំណើរការស្វ័យប្រវត្តិទាំងអស់» ដើម្បីបម្លែងសំឡេងពីវីដេអូទៅជាអក្សរ និងបកប្រែ។"
                  : "Run Transcribe or Full Auto Pipeline to extract dialogue segments and speaker labels."}
              </div>
            ) : (
              <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                {activeProject.segments.map((seg, idx) => (
                  <div
                    key={seg.id}
                    className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono-num text-purple-300">
                        {seg.startSec.toFixed(1)}s → {seg.endSec.toFixed(1)}s
                      </span>
                      <span className="font-semibold text-slate-200">
                        {seg.speaker}
                        {seg.uncertainSpeaker ? " (Verify)" : ""}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{seg.originalText}</p>
                    <textarea
                      rows={2}
                      value={seg.translatedText}
                      onChange={(e) =>
                        updateSegment(idx, { translatedText: e.target.value })
                      }
                      onBlur={() =>
                        persistProjectPatch({ segments: activeProject.segments })
                      }
                      placeholder="Translated Khmer dialogue..."
                      className="w-full rounded-lg border border-[#3B2963] bg-[#0B0714] px-3 py-2 text-xs text-white focus:border-purple-400 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: AI STORY RECAP STUDIO                                 */}
      {/* ============================================================ */}
      {subTab === "recap" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Controls & Source Input */}
          <div className="lg:col-span-5 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            <h2 className="text-sm font-bold text-white">
              {uiLang === "km"
                ? "កំណត់រចនាបថសម្រាយរឿង"
                : "Story Recap Configuration"}
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  {uiLang === "km" ? "រចនាបថ" : "Recap Style"}
                </label>
                <select
                  value={recapStyle}
                  onChange={(e) => setRecapStyle(e.target.value)}
                  className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
                >
                  {RECAP_STYLES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  {uiLang === "km" ? "ប្រវែង" : "Recap Length"}
                </label>
                <select
                  value={recapLength}
                  onChange={(e) => setRecapLength(e.target.value)}
                  className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
                >
                  <option value="short">Short Recap</option>
                  <option value="medium">Medium Recap</option>
                  <option value="long">Long Recap</option>
                  <option value="custom">Custom Duration</option>
                </select>
              </div>
            </div>

            {recapLength === "custom" && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Custom Duration (Minutes): {customMinutes} min
                </label>
                <input
                  type="range"
                  min={1}
                  max={15}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                {uiLang === "km"
                  ? "បញ្ចូលអត្ថបទរឿង ឬទុកទទេដើម្បីប្រើសំឡេងពីវីដេអូគម្រោង"
                  : "Paste plot/transcript (or leave blank to analyze active video project)"}
              </label>
              <textarea
                rows={7}
                value={recapSourceText}
                onChange={(e) => setRecapSourceText(e.target.value)}
                placeholder={
                  activeProject
                    ? `Active video: ${activeProject.title} (will auto-extract transcript if blank)`
                    : "Paste movie transcript, story plot, or subtitle text..."
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#0B0714] p-3 text-xs leading-relaxed text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
              />
            </div>

            {activeProject && (
              <div className="rounded-xl border border-[#2A1F47] bg-[#18102E] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-purple-200">
                    Scene Keyframes ({activeProject.scenes?.length || 0})
                  </span>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runApiStep(
                        "extract-scenes",
                        "/api/recap/extract-scenes",
                        { projectId: activeProject.id, maxFrames: 6 },
                        "Scene keyframes extracted via FFmpeg!"
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-500/15 px-3 py-1 text-xs font-semibold text-purple-200 hover:bg-purple-500/25 disabled:opacity-50"
                  >
                    {busyAction === "extract-scenes" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Film className="h-3.5 w-3.5" />
                    )}
                    <span>Extract Scenes</span>
                  </button>
                </div>
                {activeProject.scenes && activeProject.scenes.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {activeProject.scenes.map((sc) => (
                      <div
                        key={sc.id}
                        className="overflow-hidden rounded-lg border border-[#2A1F47] bg-[#0B0714]"
                      >
                        <img
                          src={`/api/projects/${activeProject.id}/files/${sc.frameFile}`}
                          alt={`Scene at ${sc.timestampSec}s`}
                          className="h-14 w-full object-cover"
                        />
                        <div className="px-1.5 py-0.5 text-center font-mono-num text-[10px] text-slate-400">
                          {sc.timestampSec.toFixed(1)}s
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={
                busyAction !== null || (!recapSourceText.trim() && !activeProject)
              }
              onClick={handleGenerateRecap}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
            >
              {busyAction === "recap-gen" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>
                {busyAction === "recap-gen"
                  ? uiLang === "km"
                    ? "កំពុងវិភាគ និងសម្រាយរឿង..."
                    : "Generating Story Recap..."
                  : uiLang === "km"
                    ? "បង្កើតសម្រាយរឿង"
                    : "Generate Story Recap"}
              </span>
            </button>
          </div>

          {/* Right: Recap Script, Paragraph Regeneration, Voice & Render */}
          <div className="lg:col-span-7 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            {!activeRecap ? (
              <div className="py-16 text-center text-xs text-slate-400">
                {uiLang === "km"
                  ? "លទ្ធផលសម្រាយរឿង តួអង្គ និងស្គ្រីបនិទាននឹងបង្ហាញនៅទីនេះ។"
                  : "Generated Khmer story recap, characters, and editable script will appear here."}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2A1F47] pb-3">
                  <div>
                    <p className="text-xs font-semibold text-purple-300">
                      {activeRecap.genre} · {activeRecap.style}
                    </p>
                    <h3 className="mt-1 text-lg font-bold text-white">
                      {activeRecap.title}
                    </h3>
                  </div>

                  {activeProject && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          runApiStep(
                            "recap-tts",
                            "/api/recap/synthesize-voice",
                            {
                              projectId: activeProject.id,
                              scriptText: activeRecap.fullScript,
                              voiceName: selectedVoice,
                              speakingSpeed: settings.speakingSpeed,
                            },
                            "Khmer narrator voiceover saved!"
                          )
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1E1436] border border-purple-400/40 px-3 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-600/20 disabled:opacity-50"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>
                          {busyAction === "recap-tts"
                            ? "Synthesizing..."
                            : "Narrator Voice"}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          runApiStep(
                            "recap-render",
                            "/api/render",
                            {
                              projectId: activeProject.id,
                              renderOptions: activeProject.renderOptions,
                              subtitleStyle: activeProject.subtitleStyle,
                              gpuHardwareAcceleration:
                                settings.gpuHardwareAcceleration,
                              renderingProfile: settings.renderingProfile,
                              mode: "recap",
                            },
                            "Story_Recap.mp4 rendered!"
                          )
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        <Film className="h-3.5 w-3.5" />
                        <span>
                          {busyAction === "recap-render"
                            ? "Rendering..."
                            : "Render Recap MP4"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Characters */}
                {activeRecap.characters.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-purple-300">
                      Main Characters
                    </h4>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {activeRecap.characters.map((c, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3 text-xs"
                        >
                          <p className="font-bold text-white">
                            {c.name}{" "}
                            <span className="font-normal text-purple-300">
                              · {c.role}
                            </span>
                          </p>
                          <p className="mt-1 text-slate-300">{c.description}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Editable Paragraphs + Per-Paragraph Regeneration */}
                <div className="space-y-3">
                  {activeRecap.paragraphs.map((para) => (
                    <div
                      key={para.id}
                      className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">
                          {para.heading}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRegenerateParagraph(para.id)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-300 hover:text-purple-200 disabled:opacity-40"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              regenTargetId === para.id ? "animate-spin" : ""
                            }`}
                          />
                          <span>Regenerate</span>
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        value={para.text}
                        onChange={(e) => {
                          const nextParas = activeRecap.paragraphs.map((p) =>
                            p.id === para.id ? { ...p, text: e.target.value } : p
                          );
                          const updated: StoryRecapData = {
                            ...activeRecap,
                            paragraphs: nextParas,
                            fullScript: nextParas
                              .map((p) => `${p.heading}\n${p.text}`)
                              .join("\n\n"),
                          };
                          setStandaloneRecap(updated);
                          if (activeProject) {
                            onUpdateProject({ ...activeProject, recap: updated });
                          }
                        }}
                        className="w-full rounded-lg border border-[#3B2963] bg-[#0B0714] p-2.5 text-xs leading-relaxed text-slate-100 focus:border-purple-400 focus:outline-none"
                      />
                    </div>
                  ))}
                </div>

                {activeRecap.moralOrTakeaway && (
                  <div className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5 text-xs text-slate-200">
                    <span className="font-bold text-purple-300">Takeaway: </span>
                    {activeRecap.moralOrTakeaway}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: KHMER AI VOICE STUDIO & CHARACTER ASSIGNMENT          */}
      {/* ============================================================ */}
      {subTab === "voice" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Voice Preview & Export */}
          <div className="lg:col-span-7 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-white">
                {uiLang === "km"
                  ? "ស្ទូឌីយោបង្កើតសំឡេង AI ខ្មែរ"
                  : "Khmer AI Voice Generator"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Provider: Gemini 3.8 Flash Lite TTS (Real WAV Output · Khmer Supported)
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Voice Character
                </label>
                <select
                  value={selectedVoice}
                  onChange={(e) => setSelectedVoice(e.target.value)}
                  className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
                >
                  {VOICE_CATALOG.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Emotion & Style
                </label>
                <select
                  value={voiceEmotion}
                  onChange={(e) => setVoiceEmotion(e.target.value)}
                  className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
                >
                  <option value="Clear, expressive Khmer narrator voice">
                    Expressive Narrator
                  </option>
                  <option value="Dramatic, intense cinema trailer voice">
                    Dramatic Cinema
                  </option>
                  <option value="Warm, gentle, friendly storytelling voice">
                    Warm Storytelling
                  </option>
                  <option value="Calm, professional documentary voice">
                    Documentary
                  </option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                <span>Speaking Speed</span>
                <span className="font-mono-num text-purple-300">
                  {voiceSpeed.toFixed(2)}x
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[0.75, 0.85, 1.0, 1.15, 1.25, 1.5].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setVoiceSpeed(spd)}
                    className={`rounded-lg px-3 py-1.5 font-mono-num text-xs font-semibold ${
                      Math.abs(voiceSpeed - spd) < 0.01
                        ? "bg-purple-600/20 text-purple-200 border border-purple-400/50"
                        : "bg-[#1E1436] text-slate-300 border border-[#3B2963]"
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>

            <textarea
              rows={5}
              value={voiceInputText}
              onChange={(e) => setVoiceInputText(e.target.value)}
              placeholder="Enter Khmer or English script to synthesize..."
              className="w-full rounded-xl border border-[#3B2963] bg-[#0B0714] p-3.5 text-sm text-white focus:border-purple-400 focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busyAction !== null || !voiceInputText.trim()}
                onClick={handleGenerateStandaloneOrProjectVoice}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {busyAction === "tts-preview" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                <span>
                  {generatedAudioB64
                    ? uiLang === "km"
                      ? "បង្កើតសំឡេងម្តងទៀត"
                      : "Regenerate Voice"
                    : uiLang === "km"
                      ? "បង្កើតសំឡេង"
                      : "Generate Voice"}
                </span>
              </button>

              {generatedAudioB64 && (
                <button
                  type="button"
                  onClick={() =>
                    downloadBase64WavFile(
                      generatedAudioB64,
                      `dubber_voice_${selectedVoice.toLowerCase()}.wav`
                    )
                  }
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#3B2963] bg-[#1E1436] px-4 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export WAV</span>
                </button>
              )}
            </div>

            {generatedAudioB64 && (
              <audio
                controls
                src={`data:audio/wav;base64,${generatedAudioB64}`}
                className="w-full h-10 rounded-xl"
              />
            )}
          </div>

          {/* Character / Speaker Assignment */}
          <div className="lg:col-span-5 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            <h2 className="text-sm font-bold text-white">
              {uiLang === "km"
                ? "កំណត់សំឡេងតាមតួអង្គ (Speaker Assignment)"
                : "Character Speaker Assignment"}
            </h2>
            <p className="text-xs text-slate-400">
              {uiLang === "km"
                ? "រក្សាសំឡេងតួអង្គនីមួយៗឱ្យដូចគ្នាពេញមួយវីដេអូ។"
                : "Assign consistent Khmer AI voices to every detected speaker."}
            </p>

            {!activeProject ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                Select a video project to assign speaker voices.
              </p>
            ) : (
              <div className="space-y-3">
                {(uniqueSpeakers.length > 0
                  ? uniqueSpeakers
                  : Object.keys(activeProject.speakerVoices)
                ).map((spk) => (
                  <div
                    key={spk}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3"
                  >
                    <span className="text-xs font-bold text-white">{spk}</span>
                    <select
                      value={activeProject.speakerVoices[spk] || "Kore"}
                      onChange={async (e) => {
                        const updated = {
                          ...activeProject.speakerVoices,
                          [spk]: e.target.value,
                        };
                        onUpdateProject({
                          ...activeProject,
                          speakerVoices: updated,
                        });
                        await persistProjectPatch({ speakerVoices: updated });
                      }}
                      className="rounded-lg border border-[#3B2963] bg-[#0B0714] px-2.5 py-1.5 text-xs text-purple-200"
                    >
                      {VOICE_CATALOG.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 4: SUBTITLE STUDIO                                       */}
      {/* ============================================================ */}
      {subTab === "subtitles" && (
        <div className="space-y-4">
          {/* Styling & Export Controls */}
          <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A1F47] pb-3">
              <h2 className="text-sm font-bold text-white">
                {uiLang === "km"
                  ? "ស្ទូឌីយោអក្សររត់ និងការកំណត់រូបរាង"
                  : "Subtitle Timeline & Styling Studio"}
              </h2>
              {activeProject && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer rounded-lg border border-purple-400/40 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-500/25">
                    <span>Import .SRT</span>
                    <input
                      type="file"
                      accept=".srt,text/plain"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file || !activeProject) return;
                        try {
                          const srtContent = await file.text();
                          const { res, data } = await fetchJsonWithRetry<{
                            project?: ProjectRecord;
                            error?: string;
                          }>("/api/subtitles/import", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              projectId: activeProject.id,
                              srtContent,
                            }),
                          });
                          if (!res.ok) throw new Error(data.error || "SRT import failed");
                          if (data.project) onUpdateProject(data.project);
                          setSubSaved(true);
                          setTimeout(() => setSubSaved(false), 1800);
                        } catch (err) {
                          setErrorMsg(
                            err instanceof Error ? err.message : "SRT import failed"
                          );
                        }
                      }}
                    />
                  </label>
                  {(["srt", "vtt", "ass", "txt", "json"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleExportSubtitles(fmt)}
                      className="rounded-lg border border-[#3B2963] bg-[#1E1436] px-3 py-1.5 font-mono-num text-xs font-semibold text-purple-200 hover:border-purple-400/50"
                    >
                      .{fmt.toUpperCase()}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={async () => {
                      await persistProjectPatch({
                        segments: activeProject.segments,
                        subtitleStyle: activeProject.subtitleStyle,
                      });
                      setSubSaved(true);
                      setTimeout(() => setSubSaved(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950"
                  >
                    {subSaved && <Check className="h-3.5 w-3.5" />}
                    <span>{subSaved ? "Saved" : "Save"}</span>
                  </button>
                </div>
              )}
            </div>

            {activeProject && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Font Size
                  </label>
                  <input
                    type="number"
                    min={12}
                    max={48}
                    value={activeProject.subtitleStyle.fontSize}
                    onChange={(e) => {
                      const nextStyle: SubtitleStyle = {
                        ...activeProject.subtitleStyle,
                        fontSize: Number(e.target.value) || 22,
                      };
                      onUpdateProject({
                        ...activeProject,
                        subtitleStyle: nextStyle,
                      });
                    }}
                    className="w-full rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1.5 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Color
                  </label>
                  <input
                    type="color"
                    value={activeProject.subtitleStyle.fontColor}
                    onChange={(e) => {
                      const nextStyle: SubtitleStyle = {
                        ...activeProject.subtitleStyle,
                        fontColor: e.target.value,
                      };
                      onUpdateProject({
                        ...activeProject,
                        subtitleStyle: nextStyle,
                      });
                    }}
                    className="h-8 w-full rounded-lg border border-[#3B2963] bg-[#1E1436] p-1"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Outline
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={activeProject.subtitleStyle.outlineSize}
                    onChange={(e) => {
                      const nextStyle: SubtitleStyle = {
                        ...activeProject.subtitleStyle,
                        outlineSize: Number(e.target.value) || 0,
                      };
                      onUpdateProject({
                        ...activeProject,
                        subtitleStyle: nextStyle,
                      });
                    }}
                    className="w-full rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1.5 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Position
                  </label>
                  <select
                    value={activeProject.subtitleStyle.position}
                    onChange={(e) => {
                      const nextStyle: SubtitleStyle = {
                        ...activeProject.subtitleStyle,
                        position: e.target.value as SubtitleStyle["position"],
                      };
                      onUpdateProject({
                        ...activeProject,
                        subtitleStyle: nextStyle,
                      });
                    }}
                    className="w-full rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="bottom">Bottom</option>
                    <option value="middle">Middle</option>
                    <option value="top">Top</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Alignment
                  </label>
                  <select
                    value={activeProject.subtitleStyle.alignment}
                    onChange={(e) => {
                      const nextStyle: SubtitleStyle = {
                        ...activeProject.subtitleStyle,
                        alignment: e.target.value as SubtitleStyle["alignment"],
                      };
                      onUpdateProject({
                        ...activeProject,
                        subtitleStyle: nextStyle,
                      });
                    }}
                    className="w-full rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="center">Center</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Timeline Segment List */}
          {!activeProject || activeProject.segments.length === 0 ? (
            <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-12 text-center text-xs text-slate-400">
              No subtitle segments yet. Transcribe a video first.
            </div>
          ) : (
            <div className="space-y-2.5">
              {activeProject.segments.map((seg, idx) => (
                <div
                  key={seg.id}
                  className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-num text-purple-300 font-bold">
                        #{idx + 1}
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        value={seg.startSec}
                        onChange={(e) =>
                          updateSegment(idx, {
                            startSec: Number(e.target.value) || 0,
                          })
                        }
                        className="w-20 rounded-lg border border-[#3B2963] bg-[#1E1436] px-2 py-1 font-mono-num text-xs text-white"
                      />
                      <span className="text-slate-400">→</span>
                      <input
                        type="number"
                        step="0.1"
                        value={seg.endSec}
                        onChange={(e) =>
                          updateSegment(idx, {
                            endSec: Number(e.target.value) || 0,
                          })
                        }
                        className="w-20 rounded-lg border border-[#3B2963] bg-[#1E1436] px-2 py-1 font-mono-num text-xs text-white"
                      />
                      <input
                        type="text"
                        value={seg.speaker}
                        onChange={(e) =>
                          updateSegment(idx, { speaker: e.target.value })
                        }
                        className="w-28 rounded-lg border border-[#3B2963] bg-[#1E1436] px-2 py-1 text-xs text-purple-200"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => splitSegment(idx)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1 text-[11px] text-slate-200 hover:border-purple-400/50"
                      >
                        <Scissors className="h-3 w-3" />
                        <span>Split</span>
                      </button>
                      {idx < activeProject.segments.length - 1 && (
                        <button
                          type="button"
                          onClick={() => mergeWithNext(idx)}
                          className="rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1 text-[11px] text-slate-200 hover:border-purple-400/50"
                        >
                          Merge Next
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    <textarea
                      rows={2}
                      value={seg.originalText}
                      onChange={(e) =>
                        updateSegment(idx, { originalText: e.target.value })
                      }
                      className="w-full rounded-xl border border-[#3B2963] bg-[#0B0714] p-2.5 text-xs text-slate-300"
                    />
                    <textarea
                      rows={2}
                      value={seg.translatedText}
                      onChange={(e) =>
                        updateSegment(idx, { translatedText: e.target.value })
                      }
                      className="w-full rounded-xl border border-[#3B2963] bg-[#0B0714] p-2.5 text-xs text-white"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 5: VIDEO RENDERING ENGINE                                */}
      {/* ============================================================ */}
      {subTab === "render" && (
        <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-6 space-y-5">
          <div className="border-b border-[#2A1F47] pb-4">
            <h2 className="text-base font-bold text-white">
              {uiLang === "km"
                ? "ម៉ាស៊ីនបង្កើត និងនាំចេញវីដេអូ FFmpeg (MP4)"
                : "FFmpeg Video Rendering Engine"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              H.264 / AAC · Custom Aspect Ratio · Audio Mixing · Burned Subtitles
            </p>
          </div>

          {!activeProject ? (
            <p className="py-10 text-center text-xs text-slate-400">
              Select a project first.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Output Resolution
                  </label>
                  <div className="grid grid-cols-5 gap-2">
                    {(["original", "480p", "720p", "1080p", "4k"] as const).map(
                      (res) => (
                        <button
                          key={res}
                          type="button"
                          onClick={() =>
                            onUpdateProject({
                              ...activeProject,
                              renderOptions: {
                                ...activeProject.renderOptions,
                                resolution: res,
                              },
                            })
                          }
                          className={`rounded-xl py-2 font-mono-num text-xs font-semibold border ${
                            activeProject.renderOptions.resolution === res
                              ? "border-purple-400 bg-purple-600/20 text-purple-200"
                              : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                          }`}
                        >
                          {res}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Aspect Ratio
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {(["original", "16:9", "9:16", "1:1"] as const).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() =>
                          onUpdateProject({
                            ...activeProject,
                            renderOptions: {
                              ...activeProject.renderOptions,
                              aspectRatio: ar,
                            },
                          })
                        }
                        className={`rounded-xl py-2 font-mono-num text-xs font-semibold border ${
                          activeProject.renderOptions.aspectRatio === ar
                            ? "border-purple-400 bg-purple-600/20 text-purple-200"
                            : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                        }`}
                      >
                        {ar}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Container Format
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(["mp4", "mkv"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() =>
                          onUpdateProject({
                            ...activeProject,
                            renderOptions: {
                              ...activeProject.renderOptions,
                              container: fmt,
                            },
                          })
                        }
                        className={`rounded-xl py-2 font-mono-num text-xs font-semibold uppercase border ${
                          (activeProject.renderOptions.container || "mp4") === fmt
                            ? "border-purple-400 bg-purple-600/20 text-purple-200"
                            : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                        }`}
                      >
                        .{fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Audio Mix Mode
                  </label>
                  <select
                    value={activeProject.renderOptions.audioMode}
                    onChange={(e) =>
                      onUpdateProject({
                        ...activeProject,
                        renderOptions: {
                          ...activeProject.renderOptions,
                          audioMode: e.target.value as RenderOptions["audioMode"],
                        },
                      })
                    }
                    className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2.5 text-xs text-white"
                  >
                    <option value="replace">Replace Original Voice</option>
                    <option value="mix">Mix Dubbed Voice + Original Music</option>
                    <option value="keep_original">Keep Original Audio Only</option>
                  </select>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="flex justify-between text-xs text-slate-300 mb-1">
                    <span>Dubbed Voice Volume</span>
                    <span className="font-mono-num text-purple-300">
                      {Math.round(activeProject.renderOptions.voiceVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={activeProject.renderOptions.voiceVolume}
                    onChange={(e) =>
                      onUpdateProject({
                        ...activeProject,
                        renderOptions: {
                          ...activeProject.renderOptions,
                          voiceVolume: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-300 mb-1">
                    <span>Original Background Music Volume</span>
                    <span className="font-mono-num text-purple-300">
                      {Math.round(activeProject.renderOptions.musicVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={activeProject.renderOptions.musicVolume}
                    onChange={(e) =>
                      onUpdateProject({
                        ...activeProject,
                        renderOptions: {
                          ...activeProject.renderOptions,
                          musicVolume: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-200 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={activeProject.renderOptions.burnSubtitles}
                    onChange={(e) =>
                      onUpdateProject({
                        ...activeProject,
                        renderOptions: {
                          ...activeProject.renderOptions,
                          burnSubtitles: e.target.checked,
                        },
                      })
                    }
                    className="h-4 w-4 rounded accent-cyan-400"
                  />
                  <span>Burn Styled Subtitles onto MP4 Video</span>
                </label>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    runApiStep(
                      "render-final",
                      "/api/render",
                      {
                        projectId: activeProject.id,
                        renderOptions: activeProject.renderOptions,
                        subtitleStyle: activeProject.subtitleStyle,
                        gpuHardwareAcceleration:
                          settings.gpuHardwareAcceleration,
                        renderingProfile: settings.renderingProfile,
                        mode: "dubbed",
                      },
                      "MP4 rendered & saved in DUBBER_OUTPUT!"
                    )
                  }
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {busyAction === "render-final" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                  <span>
                    {busyAction === "render-final"
                      ? `Rendering (${activeProject.progress}%)...`
                      : "Render Final MP4"}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
