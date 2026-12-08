import { useEffect, useState } from "react";
import {
  AudioLines,
  CheckCircle2,
  Download,
  Loader2,
  Music2,
  Play,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { ProjectRecord, UiLang } from "../types";
import { safeFetchJson } from "../utils/safeFetchJson";

interface AudioSeparationViewProps {
  uiLang: UiLang;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onUpdateProject: (updated: ProjectRecord) => void;
}

export function AudioSeparationView({
  uiLang,
  projects,
  activeProject,
  onSelectProject,
  onUpdateProject,
}: AudioSeparationViewProps) {
  const [engines, setEngines] = useState<{ demucs: boolean; uvr: boolean }>({
    demucs: false,
    uvr: false,
  });
  const [loadingEngines, setLoadingEngines] = useState(true);
  const [model, setModel] = useState("htdemucs");
  const [device, setDevice] = useState<"cpu" | "cuda">("cpu");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setLoadingEngines(true);
    safeFetchJson<{ engines: { demucs: boolean; uvr: boolean } }>(
      "/api/audio/separation/status"
    )
      .then((res) => setEngines(res.engines))
      .catch(() => {})
      .finally(() => setLoadingEngines(false));
  }, []);

  const handleSeparate = async () => {
    if (!activeProject) return;
    setRunning(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await safeFetchJson<{
        project: ProjectRecord;
        vocalsFile: string;
        instrumentalFile: string;
      }>("/api/audio/separate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: activeProject.id,
          model,
          device,
        }),
      });
      onUpdateProject(res.project);
      setStatusMsg(
        uiLang === "km"
          ? `បំបែកសំឡេងរួចរាល់៖ ${res.vocalsFile} និង ${res.instrumentalFile}`
          : `Separation complete: ${res.vocalsFile} & ${res.instrumentalFile}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio separation failed.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <AudioLines className="h-4 w-4" />
              <span>MODULE D · AUDIO SEPARATION</span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-white">
              {uiLang === "km"
                ? "បំបែកសំឡេងនិយាយ និងភ្លេងផ្ទៃខាងក្រោយ"
                : "Vocal & Background Music Separation"}
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              {uiLang === "km"
                ? "ប្រើម៉ាស៊ីន Demucs ពិតប្រាកដដើម្បីបំបែកសំឡេងនិយាយចេញពីភ្លេងផ្ទៃខាងក្រោយ។"
                : "Uses installed Demucs neural models to isolate vocals and preserve original background music."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                engines.demucs
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-300"
              }`}
            >
              {loadingEngines ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : engines.demucs ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              <span>Demucs: {engines.demucs ? "Operational" : "Not Installed"}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                engines.uvr
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-[#2A1F47] bg-[#1E1436] text-slate-400"
              }`}
            >
              <span>UVR CLI: {engines.uvr ? "Operational" : "Not Installed"}</span>
            </span>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {uiLang === "km" ? "ជ្រើសរើសគម្រោង" : "Active Project"}
            </label>
            <select
              value={activeProject?.id || ""}
              onChange={(e) => onSelectProject(e.target.value)}
              className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2.5 text-sm text-white focus:border-purple-400 focus:outline-none"
            >
              {projects.length === 0 && (
                <option value="">No projects imported yet</option>
              )}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Demucs Model
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2.5 text-sm text-white focus:border-purple-400 focus:outline-none"
            >
              <option value="htdemucs">htdemucs (Balanced HQ)</option>
              <option value="htdemucs_ft">htdemucs_ft (Fine-tuned)</option>
              <option value="mdx_extra">mdx_extra (Vocal Clarity)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Compute Device
            </label>
            <select
              value={device}
              onChange={(e) => setDevice(e.target.value as "cpu" | "cuda")}
              className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2.5 text-sm text-white focus:border-purple-400 focus:outline-none"
            >
              <option value="cpu">CPU (Universal)</option>
              <option value="cuda">CUDA GPU (NVIDIA)</option>
            </select>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!activeProject || !engines.demucs || running}
            onClick={handleSeparate}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-purple-500 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-white transition-all hover:from-purple-400 hover:to-fuchsia-400 disabled:opacity-50"
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>
              {running
                ? uiLang === "km"
                  ? "កំពុងបំបែកសំឡេងជាមួយ Demucs..."
                  : "Separating stems with Demucs..."
                : uiLang === "km"
                  ? "ចាប់ផ្ដើមបំបែកសំឡេង (Vocals + Music)"
                  : "Separate Vocals & Background Music"}
            </span>
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}
      </div>

      {activeProject && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Play className="h-4 w-4 text-purple-300" />
                <span>Isolated Vocals / Dialogue</span>
              </div>
              {activeProject.files.vocalsStem && (
                <a
                  href={`/api/projects/${activeProject.id}/files/${activeProject.files.vocalsStem}?download=1`}
                  className="inline-flex items-center gap-1 rounded-lg border border-purple-400/40 bg-purple-500/15 px-2.5 py-1 text-xs font-semibold text-purple-200 hover:bg-purple-500/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>WAV</span>
                </a>
              )}
            </div>
            {activeProject.files.vocalsStem ? (
              <audio
                controls
                className="mt-4 w-full"
                src={`/api/projects/${activeProject.id}/files/${activeProject.files.vocalsStem}`}
              />
            ) : (
              <p className="mt-4 text-xs text-slate-400">
                Not separated yet. Run Demucs above to extract dialogue vocals.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Music2 className="h-4 w-4 text-fuchsia-300" />
                <span>Instrumental / Background Music</span>
              </div>
              {activeProject.files.instrumentalStem && (
                <a
                  href={`/api/projects/${activeProject.id}/files/${activeProject.files.instrumentalStem}?download=1`}
                  className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/15 px-2.5 py-1 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>WAV</span>
                </a>
              )}
            </div>
            {activeProject.files.instrumentalStem ? (
              <audio
                controls
                className="mt-4 w-full"
                src={`/api/projects/${activeProject.id}/files/${activeProject.files.instrumentalStem}`}
              />
            ) : (
              <p className="mt-4 text-xs text-slate-400">
                Not separated yet. Run Demucs above to extract clean background music.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
