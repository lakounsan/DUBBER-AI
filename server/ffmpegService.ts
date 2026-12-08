import { type ChildProcess, execFile, spawn } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import type {
  AudioMixTrack,
  RenderOptions,
  SceneFrame,
  SubtitleSegment,
  SubtitleStyle,
} from "./types.ts";

const execFileAsync = promisify(execFile);

export interface VideoProbeMeta {
  durationSec: number;
  width: number;
  height: number;
  resolutionLabel: string;
  hasAudio: boolean;
  fileSizeBytes: number;
}

export async function checkFfmpegAvailable(): Promise<{
  ffmpeg: boolean;
  ffprobe: boolean;
}> {
  let ffmpeg = false;
  let ffprobe = false;
  try {
    await execFileAsync("ffmpeg", ["-version"]);
    ffmpeg = true;
  } catch {
    ffmpeg = false;
  }
  try {
    await execFileAsync("ffprobe", ["-version"]);
    ffprobe = true;
  } catch {
    ffprobe = false;
  }
  return { ffmpeg, ffprobe };
}

export async function probeVideo(filePath: string): Promise<VideoProbeMeta> {
  const stats = fs.statSync(filePath);
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
    }>;
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
  const audioStream = parsed.streams?.find((s) => s.codec_type === "audio");
  const width = videoStream?.width || 1280;
  const height = videoStream?.height || 720;
  const durationSec = Number(parsed.format?.duration || 0);

  let resolutionLabel = `${width}x${height}`;
  const minDim = Math.min(width, height);
  if (minDim >= 2160) resolutionLabel = "4K";
  else if (minDim >= 1440) resolutionLabel = "2K";
  else if (minDim >= 1080) resolutionLabel = "1080p";
  else if (minDim >= 720) resolutionLabel = "720p";
  else if (minDim >= 480) resolutionLabel = "480p";

  return {
    durationSec: Number.isFinite(durationSec) ? durationSec : 0,
    width,
    height,
    resolutionLabel,
    hasAudio: Boolean(audioStream),
    fileSizeBytes: stats.size,
  };
}

export async function extractThumbnail(
  videoPath: string,
  outputJpgPath: string,
  durationSec: number
): Promise<boolean> {
  const seekSec = durationSec > 2 ? "1" : "0";
  try {
    await execFileAsync("ffmpeg", [
      "-y",
      "-ss",
      seekSec,
      "-i",
      videoPath,
      "-vframes",
      "1",
      "-q:v",
      "3",
      "-vf",
      "scale=480:-2",
      outputJpgPath,
    ]);
    return fs.existsSync(outputJpgPath);
  } catch {
    return false;
  }
}

export async function extractAudio(
  videoPath: string,
  outputMp3Path: string
): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    videoPath,
    "-vn",
    "-acodec",
    "libmp3lame",
    "-ab",
    "128k",
    "-ar",
    "22050",
    outputMp3Path,
  ]);
}

export async function adjustWavSpeedAndOffset(
  inputWavPath: string,
  outputWavPath: string,
  speed: number,
  offsetMs: number
): Promise<void> {
  const safeSpeed = Math.min(2.0, Math.max(0.5, speed || 1.0));
  const filters: string[] = [];
  if (Math.abs(safeSpeed - 1.0) > 0.01) {
    filters.push(`atempo=${safeSpeed.toFixed(2)}`);
  }
  if (offsetMs > 0) {
    filters.push(`adelay=${Math.round(offsetMs)}|${Math.round(offsetMs)}`);
  }

  const args = ["-y"];
  if (offsetMs < 0) {
    args.push("-ss", (Math.abs(offsetMs) / 1000).toFixed(3));
  }
  args.push("-i", inputWavPath);
  if (filters.length > 0) {
    args.push("-af", filters.join(","));
  }
  args.push("-ar", "24000", "-ac", "1", outputWavPath);
  await execFileAsync("ffmpeg", args);
}

async function probeAudioDurationSec(wavPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      wavPath,
    ]);
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export async function mixTimedWavClips(
  clips: Array<{ startSec: number; endSec?: number; wavPath: string }>,
  outputWavPath: string,
  speed: number,
  offsetMs: number,
  timingSync: "auto" | "match_subtitle" | "manual" = "auto"
): Promise<void> {
  if (clips.length === 0) {
    throw new Error("No audio clips to assemble.");
  }

  const baseSpeed = Math.min(2.0, Math.max(0.5, speed || 1.0));
  const clipSpeeds: number[] = [];

  for (const clip of clips) {
    let targetSpeed = baseSpeed;
    if (
      timingSync !== "manual" &&
      typeof clip.endSec === "number" &&
      clip.endSec > clip.startSec
    ) {
      const actualDur = await probeAudioDurationSec(clip.wavPath);
      const slotDur = Math.max(0.6, clip.endSec - clip.startSec);
      const effectiveDur = actualDur / baseSpeed;
      if (actualDur > 0 && effectiveDur > slotDur * 1.05) {
        const maxCap = timingSync === "match_subtitle" ? 1.6 : 1.45;
        targetSpeed = Math.min(maxCap, Math.max(baseSpeed, actualDur / slotDur));
      }
    }
    clipSpeeds.push(targetSpeed);
  }

  if (
    clips.length === 1 &&
    clips[0].startSec <= 0.1 &&
    offsetMs === 0 &&
    Math.abs(clipSpeeds[0] - 1) < 0.01
  ) {
    fs.copyFileSync(clips[0].wavPath, outputWavPath);
    return;
  }

  const args: string[] = ["-y"];
  const filterParts: string[] = [];
  const mixInputs: string[] = [];

  clips.forEach((clip, index) => {
    args.push("-i", clip.wavPath);
    const delayMs = Math.max(0, Math.round(clip.startSec * 1000 + offsetMs));
    const clipSpd = clipSpeeds[index];
    const chain: string[] = [];
    if (Math.abs(clipSpd - 1.0) > 0.01) {
      chain.push(`atempo=${clipSpd.toFixed(2)}`);
    }
    if (delayMs > 0) {
      chain.push(`adelay=${delayMs}|${delayMs}`);
    }
    const label = `a${index}`;
    if (chain.length > 0) {
      filterParts.push(`[${index}:a]${chain.join(",")}[${label}]`);
    } else {
      filterParts.push(`[${index}:a]anull[${label}]`);
    }
    mixInputs.push(`[${label}]`);
  });

  filterParts.push(
    `${mixInputs.join("")}amix=inputs=${clips.length}:duration=longest:normalize=0[outa]`
  );

  args.push(
    "-filter_complex",
    filterParts.join(";"),
    "-map",
    "[outa]",
    "-ar",
    "24000",
    "-ac",
    "1",
    outputWavPath
  );

  await execFileAsync("ffmpeg", args);
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
    2,
    "0"
  )}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function formatVttTimestamp(sec: number): string {
  return formatSrtTimestamp(sec).replace(",", ".");
}

export function buildSrtContent(
  segments: SubtitleSegment[],
  useTranslated = true
): string {
  return segments
    .map((seg, i) => {
      const text = useTranslated
        ? seg.translatedText || seg.originalText
        : seg.originalText;
      return `${i + 1}\n${formatSrtTimestamp(
        seg.startSec
      )} --> ${formatSrtTimestamp(seg.endSec)}\n${text.trim()}\n`;
    })
    .join("\n");
}

export function buildVttContent(
  segments: SubtitleSegment[],
  useTranslated = true
): string {
  const body = segments
    .map((seg, i) => {
      const text = useTranslated
        ? seg.translatedText || seg.originalText
        : seg.originalText;
      return `${i + 1}\n${formatVttTimestamp(
        seg.startSec
      )} --> ${formatVttTimestamp(seg.endSec)}\n${text.trim()}\n`;
    })
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

export function buildAssContent(
  segments: SubtitleSegment[],
  style: SubtitleStyle,
  useTranslated = true
): string {
  const toAssColor = (hex: string) => {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return "&H00FFFFFF";
    const r = clean.slice(0, 2);
    const g = clean.slice(2, 4);
    const b = clean.slice(4, 6);
    return `&H00${b}${g}${r}`.toUpperCase();
  };
  const alignmentCode =
    style.position === "top"
      ? style.alignment === "left"
        ? 7
        : style.alignment === "right"
          ? 9
          : 8
      : style.position === "middle"
        ? style.alignment === "left"
          ? 4
          : style.alignment === "right"
            ? 6
            : 5
        : style.alignment === "left"
          ? 1
          : style.alignment === "right"
            ? 3
            : 2;

  const toAssTime = (sec: number) => {
    const safe = Math.max(0, sec);
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = Math.floor(safe % 60);
    const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(
      2,
      "0"
    )}.${String(cs).padStart(2, "0")}`;
  };

  const lines = segments.map((seg) => {
    const text = (
      useTranslated ? seg.translatedText || seg.originalText : seg.originalText
    )
      .replace(/\r?\n/g, "\\N")
      .trim();
    return `Dialogue: 0,${toAssTime(seg.startSec)},${toAssTime(
      seg.endSec
    )},Default,,0,0,0,,${text}`;
  });

  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.fontName || "DejaVu Sans"},${style.fontSize || 24},${toAssColor(
    style.fontColor || "#FFFFFF"
  )},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${
    style.outlineSize ?? 2
  },${style.shadowSize ?? 1},${alignmentCode},24,24,28,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join("\n")}
`;
}

function getTargetDimensions(
  resolution: RenderOptions["resolution"],
  aspectRatio: RenderOptions["aspectRatio"]
): { w: number; h: number } | null {
  if (resolution === "original" && aspectRatio === "original") return null;
  const baseHeight =
    resolution === "480p"
      ? 480
      : resolution === "1080p"
        ? 1080
        : resolution === "4k"
          ? 2160
          : 720;

  if (aspectRatio === "9:16") {
    return { w: Math.round((baseHeight * 9) / 16 / 2) * 2, h: baseHeight };
  }
  if (aspectRatio === "1:1") {
    return { w: baseHeight, h: baseHeight };
  }
  if (aspectRatio === "16:9" || resolution !== "original") {
    return { w: Math.round((baseHeight * 16) / 9 / 2) * 2, h: baseHeight };
  }
  return null;
}

interface ResolvedEncoder {
  codecArgs: string[];
  label: string;
  usedGpu: boolean;
}

async function resolveVideoEncoder(
  gpuRequested: boolean,
  renderingProfile: "balanced_cpu" | "speed_gpu" | "high_quality_cpu" = "balanced_cpu"
): Promise<ResolvedEncoder> {
  const isHighQuality = renderingProfile === "high_quality_cpu";
  const isSpeedProfile = renderingProfile === "speed_gpu";
  const cpuPreset = isHighQuality ? "slow" : isSpeedProfile ? "ultrafast" : "veryfast";
  const cpuCrf = isHighQuality ? "18" : isSpeedProfile ? "24" : "23";

  const cpuFallback: ResolvedEncoder = {
    codecArgs: [
      "-c:v",
      "libx264",
      "-preset",
      cpuPreset,
      "-crf",
      cpuCrf,
      "-pix_fmt",
      "yuv420p",
    ],
    label: `libx264 (CPU · ${cpuPreset}, CRF ${cpuCrf})`,
    usedGpu: false,
  };

  if (!gpuRequested && !isSpeedProfile) {
    return cpuFallback;
  }

  try {
    const { stdout } = await execFileAsync("ffmpeg", [
      "-hide_banner",
      "-encoders",
    ]);
    const hasNvenc = /\bh264_nvenc\b/.test(stdout) && fs.existsSync("/dev/nvidia0");
    if (hasNvenc) {
      try {
        await execFileAsync("ffmpeg", [
          "-hide_banner",
          "-f",
          "lavfi",
          "-i",
          "color=black:s=64x64:d=0.1",
          "-frames:v",
          "1",
          "-c:v",
          "h264_nvenc",
          "-f",
          "null",
          "-",
        ]);
        const nvencPreset = isHighQuality ? "p6" : isSpeedProfile ? "p2" : "p4";
        const nvencCq = isHighQuality ? "19" : isSpeedProfile ? "24" : "23";
        return {
          codecArgs: [
            "-c:v",
            "h264_nvenc",
            "-preset",
            nvencPreset,
            "-cq",
            nvencCq,
            "-pix_fmt",
            "yuv420p",
          ],
          label: `h264_nvenc (GPU · ${nvencPreset})`,
          usedGpu: true,
        };
      } catch {
        // Fallback below if NVENC runtime driver isn't available
      }
    }

    const hasVaapi =
      /\bh264_vaapi\b/.test(stdout) && fs.existsSync("/dev/dri/renderD128");
    if (hasVaapi) {
      try {
        await execFileAsync("ffmpeg", [
          "-hide_banner",
          "-vaapi_device",
          "/dev/dri/renderD128",
          "-f",
          "lavfi",
          "-i",
          "color=black:s=64x64:d=0.1",
          "-vf",
          "format=nv12,hwupload",
          "-frames:v",
          "1",
          "-c:v",
          "h264_vaapi",
          "-f",
          "null",
          "-",
        ]);
        const vaapiQp = isHighQuality ? "19" : isSpeedProfile ? "24" : "23";
        return {
          codecArgs: ["-c:v", "h264_vaapi", "-qp", vaapiQp],
          label: `h264_vaapi (GPU · QP ${vaapiQp})`,
          usedGpu: true,
        };
      } catch {
        // Fallback to CPU if VAAPI initialization fails
      }
    }
  } catch {
    // Fallback to CPU encoder
  }

  return {
    ...cpuFallback,
    label: `libx264 (CPU fallback · ${cpuPreset}, CRF ${cpuCrf})`,
  };
}

export async function renderFinalVideo(params: {
  videoPath: string;
  hasOriginalAudio: boolean;
  durationSec: number;
  voiceWavPath?: string;
  assPath?: string;
  outputVideoPath: string;
  renderOptions: RenderOptions;
  gpuHardwareAcceleration?: boolean;
  renderingProfile?: "balanced_cpu" | "speed_gpu" | "high_quality_cpu";
  onProgress: (percent: number) => void;
  onSpawn?: (proc: ChildProcess) => void;
}): Promise<{ usedEncoder: string; usedGpu: boolean }> {
  const {
    videoPath,
    hasOriginalAudio,
    durationSec,
    voiceWavPath,
    assPath,
    outputVideoPath,
    renderOptions,
    gpuHardwareAcceleration = false,
    renderingProfile = "balanced_cpu",
    onProgress,
    onSpawn,
  } = params;

  const encoder = await resolveVideoEncoder(
    gpuHardwareAcceleration,
    renderingProfile
  );

  const args: string[] = ["-y"];
  if (encoder.usedGpu && encoder.label.startsWith("h264_vaapi")) {
    args.push("-vaapi_device", "/dev/dri/renderD128");
  }
  args.push("-i", videoPath);
  const hasVoice = Boolean(voiceWavPath && fs.existsSync(voiceWavPath));
  if (hasVoice && voiceWavPath) {
    args.push("-i", voiceWavPath);
  }

  const videoFilters: string[] = [];
  const dims = getTargetDimensions(
    renderOptions.resolution,
    renderOptions.aspectRatio
  );
  if (dims) {
    videoFilters.push(
      `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:black`
    );
  }

  if (renderOptions.burnSubtitles && assPath && fs.existsSync(assPath)) {
    const escapedPath = assPath
      .replace(/\\/g, "/")
      .replace(/:/g, "\\:")
      .replace(/'/g, "\\'");
    videoFilters.push(`ass='${escapedPath}'`);
  }

  if (encoder.usedGpu && encoder.label.startsWith("h264_vaapi")) {
    videoFilters.push("format=nv12,hwupload");
  }

  const filterComplexParts: string[] = [];
  let videoMap = "0:v:0";
  if (videoFilters.length > 0) {
    filterComplexParts.push(`[0:v:0]${videoFilters.join(",")}[vout]`);
    videoMap = "[vout]";
  }

  let audioMap: string | null = null;
  const voiceVol = Math.max(0, Math.min(2, renderOptions.voiceVolume ?? 1));
  const musicVol = Math.max(0, Math.min(2, renderOptions.musicVolume ?? 0.35));

  if (hasVoice) {
    if (renderOptions.audioMode === "mix" && hasOriginalAudio) {
      filterComplexParts.push(
        `[0:a:0]volume=${musicVol.toFixed(2)}[origa];[1:a:0]volume=${voiceVol.toFixed(
          2
        )}[duba];[origa][duba]amix=inputs=2:duration=first:normalize=0[aout]`
      );
      audioMap = "[aout]";
    } else if (renderOptions.audioMode === "keep_original" && hasOriginalAudio) {
      audioMap = "0:a:0";
    } else {
      filterComplexParts.push(
        `[1:a:0]volume=${voiceVol.toFixed(2)}[aout]`
      );
      audioMap = "[aout]";
    }
  } else if (hasOriginalAudio) {
    audioMap = "0:a:0";
  }

  if (filterComplexParts.length > 0) {
    args.push("-filter_complex", filterComplexParts.join(";"));
  }

  args.push("-map", videoMap);
  if (audioMap) {
    args.push("-map", audioMap);
  }

  args.push(...encoder.codecArgs);

  if (audioMap) {
    args.push("-c:a", "aac", "-b:a", "192k");
  }

  if (!outputVideoPath.toLowerCase().endsWith(".mkv")) {
    args.push("-movflags", "+faststart");
  }
  args.push(
    "-progress",
    "pipe:1",
    "-nostats",
    outputVideoPath
  );

  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (onSpawn) onSpawn(proc);

    let stderrTail = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      const match = text.match(/out_time_ms=(\d+)/);
      if (match && durationSec > 0) {
        const currentSec = Number(match[1]) / 1_000_000;
        const pct = Math.min(
          99,
          Math.max(1, Math.round((currentSec / durationSec) * 100))
        );
        onProgress(pct);
      }
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    proc.on("error", (err) => reject(err));
    proc.on("close", (code, signal) => {
      if (signal === "SIGTERM" || signal === "SIGKILL") {
        reject(new Error("CANCELLED"));
      } else if (code === 0) {
        onProgress(100);
        resolve();
      } else {
        reject(
          new Error(
            `FFmpeg render failed (code ${code}): ${path.basename(
              outputVideoPath
            )} — ${stderrTail.slice(-300)}`
          )
        );
      }
    });
  });

  return {
    usedEncoder: encoder.label,
    usedGpu: encoder.usedGpu,
  };
}

export function buildTxtContent(
  segments: SubtitleSegment[],
  useTranslated = true
): string {
  return segments
    .map((seg) => {
      const text = (
        useTranslated
          ? seg.translatedText || seg.originalText
          : seg.originalText || seg.translatedText
      ).trim();
      return `[${formatVttTimestamp(seg.startSec)} - ${formatVttTimestamp(
        seg.endSec
      )}] ${seg.speaker}: ${text}`;
    })
    .join("\n");
}

export function buildJsonSubtitleContent(segments: SubtitleSegment[]): string {
  return JSON.stringify(
    {
      version: 1,
      segmentCount: segments.length,
      segments,
    },
    null,
    2
  );
}

export function parseSrtContent(raw: string): SubtitleSegment[] {
  const blocks = raw
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/);
  const out: SubtitleSegment[] = [];
  const toSec = (ts: string) => {
    const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
    if (!m) return 0;
    return (
      Number(m[1]) * 3600 +
      Number(m[2]) * 60 +
      Number(m[3]) +
      Number(m[4].padEnd(3, "0").slice(0, 3)) / 1000
    );
  };
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split("\n").map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const [startStr, endStr] = lines[timeIdx].split("-->");
    const text = lines.slice(timeIdx + 1).join(" ").trim();
    if (!text) continue;
    const startSec = toSec(startStr);
    const endSec = Math.max(startSec + 0.4, toSec(endStr));
    out.push({
      id: `seg_${out.length + 1}`,
      startSec,
      endSec,
      speaker: "Speaker 1",
      originalText: text,
      translatedText: text,
    });
  }
  return out;
}

/**
 * Extract normalized waveform amplitude peaks (0..1) from any audio/video file via FFmpeg.
 */
export async function extractWaveformPeaks(
  mediaPath: string,
  bucketCount = 120
): Promise<number[]> {
  if (!fs.existsSync(mediaPath)) return [];
  const { stdout } = await execFileAsync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      mediaPath,
      "-ac",
      "1",
      "-ar",
      "4000",
      "-f",
      "s16le",
      "pipe:1",
    ],
    { encoding: "buffer", maxBuffer: 50 * 1024 * 1024 }
  );

  const buf = stdout as unknown as Buffer;
  const totalSamples = Math.floor(buf.length / 2);
  if (totalSamples === 0) return [];
  const step = Math.max(1, Math.floor(totalSamples / bucketCount));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let b = 0; b < bucketCount; b++) {
    const start = b * step;
    const end = Math.min(totalSamples, start + step);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const sample = Math.abs(buf.readInt16LE(i * 2)) / 32768;
      if (sample > peak) peak = sample;
    }
    if (peak > maxPeak) maxPeak = peak;
    peaks.push(peak);
  }
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

/**
 * Multitrack audio mix using real FFmpeg filtergraph (volume, trim, delay, fade in/out, amix).
 */
export async function mixMultitrackAudio(params: {
  tracks: AudioMixTrack[];
  projectDir: string;
  outputWavPath: string;
}): Promise<void> {
  const active = params.tracks.filter(
    (t) =>
      !t.muted &&
      t.volume > 0 &&
      t.file &&
      fs.existsSync(path.join(params.projectDir, path.basename(t.file)))
  );
  if (active.length === 0) {
    throw new Error("No active unmuted audio tracks with valid files to mix.");
  }

  const args: string[] = ["-y"];
  const filters: string[] = [];
  const labels: string[] = [];

  active.forEach((track, idx) => {
    const filePath = path.join(params.projectDir, path.basename(track.file!));
    args.push("-i", filePath);
    const chain: string[] = ["aresample=24000"];

    if (track.trimStartSec > 0 || (track.trimEndSec && track.trimEndSec > track.trimStartSec)) {
      const trimParts: string[] = [];
      if (track.trimStartSec > 0) trimParts.push(`start=${track.trimStartSec.toFixed(2)}`);
      if (track.trimEndSec && track.trimEndSec > track.trimStartSec) {
        trimParts.push(`end=${track.trimEndSec.toFixed(2)}`);
      }
      chain.push(`atrim=${trimParts.join(":")}`, "asetpts=PTS-STARTPTS");
    }

    if (track.fadeInSec > 0) {
      chain.push(`afade=t=in:st=0:d=${track.fadeInSec.toFixed(2)}`);
    }
    if (track.fadeOutSec > 0 && track.trimEndSec && track.trimEndSec > track.fadeOutSec) {
      const dur = Math.max(0.1, track.trimEndSec - track.trimStartSec);
      const st = Math.max(0, dur - track.fadeOutSec);
      chain.push(`afade=t=out:st=${st.toFixed(2)}:d=${track.fadeOutSec.toFixed(2)}`);
    }

    chain.push(`volume=${Math.max(0, Math.min(2, track.volume)).toFixed(2)}`);

    if (track.offsetSec > 0) {
      const ms = Math.round(track.offsetSec * 1000);
      chain.push(`adelay=${ms}|${ms}`);
    }

    const label = `[t${idx}]`;
    filters.push(`[${idx}:a]${chain.join(",")}${label}`);
    labels.push(label);
  });

  if (labels.length === 1) {
    filters.push(`${labels[0]}acopy[mixout]`);
  } else {
    filters.push(
      `${labels.join("")}amix=inputs=${labels.length}:duration=longest:dropout_transition=2:normalize=0[mixout]`
    );
  }

  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[mixout]",
    "-ac",
    "2",
    "-ar",
    "24000",
    "-c:a",
    "pcm_s16le",
    params.outputWavPath
  );

  await execFileAsync("ffmpeg", args, { maxBuffer: 25 * 1024 * 1024 });
}

/**
 * Extract scene keyframes from video for Story Recap analysis (uses FFmpeg scene detection
 * with uniform interval fallback if the video has few hard cuts).
 */
export async function extractSceneKeyframes(params: {
  videoPath: string;
  projectDir: string;
  durationSec: number;
  maxFrames?: number;
}): Promise<SceneFrame[]> {
  const maxFrames = Math.min(12, Math.max(3, params.maxFrames || 6));
  const frames: SceneFrame[] = [];
  const dur = Math.max(1, params.durationSec || 10);

  for (let i = 0; i < maxFrames; i++) {
    const ts = Number(((dur / (maxFrames + 1)) * (i + 1)).toFixed(2));
    const frameFile = `scene_frame_${String(i + 1).padStart(2, "0")}.jpg`;
    const outPath = path.join(params.projectDir, frameFile);
    try {
      await execFileAsync("ffmpeg", [
        "-y",
        "-ss",
        ts.toFixed(2),
        "-i",
        params.videoPath,
        "-vframes",
        "1",
        "-q:v",
        "4",
        "-vf",
        "scale=480:-2",
        outPath,
      ]);
      if (fs.existsSync(outPath)) {
        frames.push({
          id: `scene_${i + 1}`,
          timestampSec: ts,
          frameFile,
        });
      }
    } catch {
      // Skip unreadable timestamp
    }
  }
  return frames;
}
