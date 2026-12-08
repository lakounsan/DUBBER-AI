import { useMemo, useState } from "react";
import { Download, FileText, Play, Search } from "lucide-react";
import { formatBytes, formatDuration } from "../i18n/strings";
import { ProjectRecord, StudioSubTab, UiLang } from "../types";
import { fetchJsonWithRetry } from "../utils/safeFetchJson";

interface HistoryViewProps {
  uiLang: UiLang;
  projects: ProjectRecord[];
  onOpenProject: (id: string, subTab: StudioSubTab) => void;
}

export function HistoryView({
  uiLang,
  projects,
  onOpenProject,
}: HistoryViewProps) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [logText, setLogText] = useState<{ title: string; content: string } | null>(
    null
  );

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (!query.trim()) return true;
      return p.title.toLowerCase().includes(query.toLowerCase());
    });
  }, [projects, statusFilter, query]);

  async function viewLog(proj: ProjectRecord) {
    try {
      const { data } = await fetchJsonWithRetry<{ log?: string; error?: string }>(
        `/api/projects/${proj.id}/log`
      );
      setLogText({
        title: `${proj.title} · Processing_Log.txt`,
        content: data.log || data.error || "No log recorded.",
      });
    } catch (err) {
      setLogText({
        title: `${proj.title} · Processing_Log.txt`,
        content: err instanceof Error ? err.message : "Failed to load log.",
      });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
        <div>
          <h1 className="text-lg font-bold text-white sm:text-xl">
            {uiLang === "km"
              ? "ប្រវត្តិដំណើរការ និងកំណត់ត្រា"
              : "Processing History & Export Logs"}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {uiLang === "km"
              ? "តាមដានកិច្ចការដែលបានដំណើរការ និងទាញយកឯកសារលទ្ធផល។"
              : "Review all project runs, inspect FFmpeg logs, and download exported deliverables."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={uiLang === "km" ? "ស្វែងរក..." : "Search history..."}
              className="rounded-xl border border-[#3B2963] bg-[#1E1436] py-2 pl-8 pr-3 text-xs text-white focus:border-purple-400 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
          >
            <option value="all">All Statuses</option>
            <option value="Completed">Completed</option>
            <option value="Failed">Failed</option>
            <option value="Waiting">Waiting</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-12 text-center text-xs text-slate-400">
          {uiLang === "km"
            ? "មិនមានប្រវត្តិការងារត្រូវនឹងការស្វែងរកទេ។"
            : "No matching history records found."}
        </div>
      ) : (
        <div className="divide-y divide-[#2A1F47] overflow-hidden rounded-2xl border border-[#2A1F47] bg-[#130D24]">
          {filtered.map((proj) => (
            <div
              key={proj.id}
              className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-5"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`font-semibold ${
                      proj.status === "Completed"
                        ? "text-emerald-400"
                        : proj.status === "Failed"
                          ? "text-rose-400"
                          : "text-purple-300"
                    }`}
                  >
                    {proj.status}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="font-mono-num text-slate-400">
                    {new Date(proj.updatedAt).toLocaleString()}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="font-mono-num text-slate-400">
                    {formatDuration(proj.videoMeta?.durationSec || 0)} ·{" "}
                    {formatBytes(proj.videoMeta?.fileSizeBytes || 0)}
                  </span>
                </div>
                <p className="truncate text-sm font-bold text-white">
                  {proj.title}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {proj.files.dubbedVideo && (
                  <a
                    href={`/api/projects/${proj.id}/files/${proj.files.dubbedVideo}?download=1`}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 px-3 py-1.5 text-xs font-semibold text-emerald-300"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>MP4</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => viewLog(proj)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#3B2963] bg-[#1E1436] px-3 py-1.5 text-xs text-slate-200 hover:border-purple-400/50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Log</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenProject(proj.id, "translate")}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1E1436] border border-purple-400/40 px-3 py-1.5 text-xs font-semibold text-purple-200"
                >
                  <Play className="h-3 w-3" />
                  <span>Open</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {logText && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
            <div className="flex items-center justify-between border-b border-[#2A1F47] pb-3">
              <h3 className="text-sm font-bold text-white">{logText.title}</h3>
              <button
                type="button"
                onClick={() => setLogText(null)}
                className="rounded-lg bg-[#1E1436] px-3 py-1 text-xs font-semibold text-white"
              >
                Close
              </button>
            </div>
            <pre className="mt-3 max-h-[60vh] overflow-auto rounded-xl bg-[#0B0714] p-4 font-mono-num text-xs text-purple-200 whitespace-pre-wrap">
              {logText.content}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
