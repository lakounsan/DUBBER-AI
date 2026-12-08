import { useEffect, useRef, useState } from "react";
import {
  Download,
  Loader2,
  Sliders,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import type { AudioMixTrack, ProjectRecord, UiLang } from "../types";
import { safeFetchJson } from "../utils/safeFetchJson";

interface AudioMixerViewProps {
  uiLang: UiLang;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onUpdateProject: (updated: ProjectRecord) => void;
}

function buildDefaultTracks(project: ProjectRecord | null): AudioMixTrack[] {
  if (!project) return [];
  if (project.audioMixTracks && project.audioMixTracks.length > 0) {
    return project.audioMixTracks;
  }
  return [
    {
      id: "trk_original",
      name: "Original Audio",
      kind: "original",
      file: project.files.extractedAudio || project.files.originalVideo,
      volume: project.files.instrumentalStem ? 0 : 0.25,
      muted: Boolean(project.files.instrumentalStem),
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
    {
      id: "trk_dialogue",
      name: "Original Dialogue (Vocals Stem)",
      kind: "dialogue",
      file: project.files.vocalsStem,
      volume: 0,
      muted: true,
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
    {
      id: "trk_music",
      name: "Background Music (Instrumental)",
      kind: "music",
      file: project.files.instrumentalStem,
      volume: 0.55,
      muted: !project.files.instrumentalStem,
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0.5,
      fadeOutSec: 0.5,
    },
    {
      id: "trk_dubbed",
      name: "AI Dubbed Voice",
      kind: "dubbed",
      file: project.files.khmerVoice,
      volume: 1.0,
      muted: !project.files.khmerVoice,
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
    {
      id: "trk_narration",
      name: "Additional Narration",
      kind: "narration",
      file: undefined,
      volume: 1.0,
      muted: true,
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
    {
      id: "trk_sfx",
      name: "Sound Effects (SFX)",
      kind: "sfx",
      file: undefined,
      volume: 0.7,
      muted: true,
      offsetSec: 0,
      trimStartSec: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
  ];
}

export function AudioMixerView({
  uiLang,
  projects,
  activeProject,
  onSelectProject,
  onUpdateProject,
}: AudioMixerViewProps) {
  const [tracks, setTracks] = useState<AudioMixTrack[]>(() =>
    buildDefaultTracks(activeProject)
  );
  const [peaks, setPeaks] = useState<number[]>([]);
  const [mixing, setMixing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const uploadTrackIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTracks(buildDefaultTracks(activeProject));
    setPeaks([]);
    if (!activeProject) return;
    safeFetchJson<{ peaks: number[] }>(
      `/api/audio/waveform/${activeProject.id}`
    )
      .then((res) => setPeaks(res.peaks || []))
      .catch(() => {});
  }, [activeProject?.id]);

  const updateTrack = (id: string, patch: Partial<AudioMixTrack>) => {
    setTracks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
  };

  const handleUploadAudioForTrack = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    const trackId = uploadTrackIdRef.current;
    e.target.value = "";
    if (!file || !trackId || !activeProject) return;
    try {
      const form = new FormData();
      form.append("audio", file);
      const res = await safeFetchJson<{ filename: string }>(
        `/api/audio/upload-track/${activeProject.id}`,
        { method: "POST", body: form }
      );
      updateTrack(trackId, { file: res.filename, muted: false });
      setMessage(`Attached ${file.name} to track.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio upload failed.");
    }
  };

  const handleRenderMix = async () => {
    if (!activeProject) return;
    setMixing(true);
    setError(null);
    setMessage(null);
    try {
      const res = await safeFetchJson<{
        project: ProjectRecord;
        mixedFile: string;
      }>("/api/audio/mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: activeProject.id,
          tracks,
        }),
      });
      onUpdateProject(res.project);
      setMessage(
        `Master mix rendered -> ${res.mixedFile}. Ready for Video Export!`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio mixing failed.");
    } finally {
      setMixing(false);
    }
  };

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={handleUploadAudioForTrack}
      />

      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <Sliders className="h-4 w-4" />
              <span>MODULE E · MULTITRACK AUDIO MIXER</span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-white">
              {uiLang === "km"
                ? "ឧបករណ៍លាយសំឡេង 6 ឆានែល (FFmpeg)"
                : "6-Track Professional Audio Mixer"}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={activeProject?.id || ""}
              onChange={(e) => onSelectProject(e.target.value)}
              className="rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs font-medium text-white focus:border-purple-400 focus:outline-none"
            >
              {projects.length === 0 && <option value="">No projects</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!activeProject || mixing}
              onClick={handleRenderMix}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-gradient-to-r from-purple-500 to-fuchsia-500 px-4 py-2 text-xs font-bold text-white hover:from-purple-400 hover:to-fuchsia-400 disabled:opacity-50"
            >
              {mixing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-4 w-4" />
              )}
              <span>{mixing ? "Mixing..." : "Render Master Mix"}</span>
            </button>
          </div>
        </div>

        {/* Real FFmpeg Waveform Bar */}
        <div className="mt-5 rounded-xl border border-[#2A1F47] bg-[#0B0714] p-4">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-2">
            <span>Project Audio Waveform (FFmpeg PCM Analysis)</span>
            <span className="font-mono-num">
              {activeProject?.videoMeta?.durationSec
                ? `${activeProject.videoMeta.durationSec.toFixed(1)}s`
                : "0.0s"}
            </span>
          </div>
          <div className="flex h-16 items-end gap-[2px] overflow-hidden">
            {(peaks.length > 0 ? peaks : Array(60).fill(0.12)).map((pk, idx) => (
              <div
                key={idx}
                style={{ height: `${Math.max(8, Math.round(pk * 100))}%` }}
                className="flex-1 rounded-t bg-gradient-to-t from-purple-600 to-fuchsia-400/80"
              />
            ))}
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}
        {message && (
          <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            {message}
          </div>
        )}

        {/* 6-Track Timeline Controls */}
        <div className="mt-5 space-y-3">
          {tracks.map((track) => (
            <div
              key={track.id}
              className="rounded-xl border border-[#2A1F47] bg-[#18102E] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => updateTrack(track.id, { muted: !track.muted })}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${
                      track.muted
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                        : "border-purple-400/40 bg-purple-500/20 text-purple-200"
                    }`}
                    title={track.muted ? "Unmute" : "Mute"}
                  >
                    {track.muted ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {track.name}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {track.file || "No audio file attached"}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    uploadTrackIdRef.current = track.id;
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-1.5 text-xs font-medium text-purple-200 hover:border-purple-400/50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Load Audio</span>
                </button>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-5 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">
                    Volume ({Math.round(track.volume * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={track.volume}
                    onChange={(e) =>
                      updateTrack(track.id, { volume: Number(e.target.value) })
                    }
                    className="w-full accent-purple-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Offset (s)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={track.offsetSec}
                    onChange={(e) =>
                      updateTrack(track.id, {
                        offsetSec: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-2 py-1 text-white"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Trim Start (s)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={track.trimStartSec}
                    onChange={(e) =>
                      updateTrack(track.id, {
                        trimStartSec: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-2 py-1 text-white"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Fade In (s)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={track.fadeInSec}
                    onChange={(e) =>
                      updateTrack(track.id, {
                        fadeInSec: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-2 py-1 text-white"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Fade Out (s)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={track.fadeOutSec}
                    onChange={(e) =>
                      updateTrack(track.id, {
                        fadeOutSec: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-2 py-1 text-white"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>

        {activeProject?.files.mixedAudio && (
          <div className="mt-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-300">
                Master Mix Preview ({activeProject.files.mixedAudio})
              </span>
              <a
                href={`/api/projects/${activeProject.id}/files/${activeProject.files.mixedAudio}?download=1`}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download WAV</span>
              </a>
            </div>
            <audio
              controls
              className="w-full"
              src={`/api/projects/${activeProject.id}/files/${activeProject.files.mixedAudio}`}
            />
          </div>
        )}
      </div>
    </div>
  );
}
