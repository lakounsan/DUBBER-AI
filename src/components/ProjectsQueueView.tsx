import { useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Download,
  Edit3,
  FileText,
  FolderUp,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { formatBytes, formatDuration } from "../i18n/strings";
import { ProjectRecord, StudioSubTab, UiLang } from "../types";
import { fetchJsonWithRetry } from "../utils/safeFetchJson";

interface ProjectsQueueViewProps {
  uiLang: UiLang;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  queueRunning: boolean;
  queuePaused: boolean;
  uploading: boolean;
  onUploadFiles: (files: FileList | File[]) => Promise<void>;
  onStartQueue: () => void;
  onPauseQueue: () => void;
  onResumeQueue: () => void;
  onCancelProject: (projectId: string) => void;
  onRetryFailed: () => void;
  onRetryProject: (projectId: string) => void;
  onReorder: (projectId: string, direction: "up" | "down") => void;
  onRemoveProject: (projectId: string) => void;
  onRemoveAll: () => void;
  onRenameProject: (projectId: string, newTitle: string) => Promise<void>;
  onOpenInStudio: (projectId: string, subTab: StudioSubTab) => void;
}

export function ProjectsQueueView({
  uiLang,
  projects,
  activeProjectId,
  queueRunning,
  queuePaused,
  uploading,
  onUploadFiles,
  onStartQueue,
  onPauseQueue,
  onResumeQueue,
  onCancelProject,
  onRetryFailed,
  onRetryProject,
  onReorder,
  onRemoveProject,
  onRemoveAll,
  onRenameProject,
  onOpenInStudio,
}: ProjectsQueueViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [logModal, setLogModal] = useState<{ title: string; text: string } | null>(
    null
  );

  const failedCount = projects.filter((p) => p.status === "Failed").length;
  const waitingCount = projects.filter((p) => p.status === "Waiting").length;

  async function handleViewLog(proj: ProjectRecord) {
    try {
      const { data } = await fetchJsonWithRetry<{ log?: string; error?: string }>(
        `/api/projects/${proj.id}/log`
      );
      setLogModal({
        title: `${proj.title} · Processing_Log.txt`,
        text: data.log || data.error || "No log entries recorded yet.",
      });
    } catch (err) {
      setLogModal({
        title: `${proj.title} · Processing_Log.txt`,
        text: err instanceof Error ? err.message : "Failed to load log.",
      });
    }
  }

  function statusColor(status: ProjectRecord["status"]) {
    if (status === "Completed") return "text-emerald-400";
    if (status === "Failed") return "text-rose-400";
    if (status === "Cancelled") return "text-amber-400";
    if (status === "Waiting") return "text-slate-300";
    return "text-purple-300";
  }

  function estimateRemaining(proj: ProjectRecord): string {
    if (proj.progress <= 0 || proj.progress >= 100) return "";
    const dur = proj.videoMeta?.durationSec || 30;
    const estTotalSec = Math.max(15, dur * 1.4);
    const remSec = Math.max(2, Math.round((estTotalSec * (100 - proj.progress)) / 100));
    return `~${remSec}s`;
  }

  return (
    <div className="space-y-5">
      {/* Header & Queue Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
        <div>
          <h1 className="text-lg font-bold text-white sm:text-xl">
            {uiLang === "km"
              ? "គ្រប់គ្រងគម្រោង និងជួរដំណើរការវីដេអូ"
              : "Video Queue & Output Manager"}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {uiLang === "km"
              ? "នាំចូលវីដេអូមួយ ឬច្រើន រៀបចំលំដាប់ និងដំណើរការបកប្រែដោយស្វ័យប្រវត្តិ។"
              : "Import single/multiple videos, reorder queue, run batch dubbing, and manage DUBBER_OUTPUT."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!queueRunning ? (
            <button
              type="button"
              onClick={onStartQueue}
              disabled={waitingCount === 0}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>
                {uiLang === "km"
                  ? `ចាប់ផ្តើមដំណើរការ (${waitingCount})`
                  : `Start Queue (${waitingCount})`}
              </span>
            </button>
          ) : queuePaused ? (
            <button
              type="button"
              onClick={onResumeQueue}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{uiLang === "km" ? "បន្តដំណើរការ" : "Resume"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onPauseQueue}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
            >
              <Pause className="h-3.5 w-3.5" />
              <span>{uiLang === "km" ? "ផ្អាកជួរ" : "Pause"}</span>
            </button>
          )}

          {failedCount > 0 && (
            <button
              type="button"
              onClick={onRetryFailed}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-[#1E1436] px-3.5 py-2 text-xs font-semibold text-purple-300 hover:bg-purple-600/15 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>
                {uiLang === "km"
                  ? `ព្យាយាមម្តងទៀត (${failedCount})`
                  : `Retry Failed (${failedCount})`}
              </span>
            </button>
          )}

          {projects.length > 0 && (
            <button
              type="button"
              onClick={onRemoveAll}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{uiLang === "km" ? "លុបទាំងអស់" : "Remove All"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Drag & Drop / Multi-Video Import Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) {
            onUploadFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
          dragOver
            ? "border-purple-400 bg-purple-600/10"
            : "border-[#3B2963] bg-[#130D24]"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*"
          onChange={(e) => {
            if (e.target.files?.length) onUploadFiles(e.target.files);
            e.target.value = "";
          }}
          className="hidden"
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          accept="video/*"
          onChange={(e) => {
            if (e.target.files?.length) onUploadFiles(e.target.files);
            e.target.value = "";
          }}
          className="hidden"
        />

        <div className="flex flex-col items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1E1436] text-purple-400">
            <Upload className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              {uploading
                ? uiLang === "km"
                  ? "កំពុងផ្ទុកឡើង និងវិភាគវីដេអូតាម FFprobe..."
                  : "Uploading & inspecting video via FFprobe..."
                : uiLang === "km"
                  ? "ទម្លាក់វីដេអូនៅទីនេះ ឬជ្រើសរើសឯកសារ (MP4, MOV, WebM, MKV)"
                  : "Drag & drop videos here or select single/multiple videos"}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {uiLang === "km"
                ? "បង្កើតថតគម្រោងស្វ័យប្រវត្តិនៅក្នុង DUBBER_OUTPUT/<Title>/"
                : "Automatically creates safe folders in DUBBER_OUTPUT/<Title>/"}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#1E1436] border border-[#3B2963] px-4 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50 hover:text-white disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {uiLang === "km"
                  ? "នាំចូលវីដេអូ (មួយ ឬច្រើន)"
                  : "Import Single / Multiple"}
              </span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#1E1436] border border-[#3B2963] px-4 py-2 text-xs font-semibold text-slate-200 hover:border-purple-400/50 disabled:opacity-50"
            >
              <FolderUp className="h-3.5 w-3.5" />
              <span>{uiLang === "km" ? "នាំចូលថតវីដេអូ" : "Import Folder"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Video Queue Cards */}
      <div className="space-y-3.5">
        {projects.map((proj, index) => {
          const isSelected = proj.id === activeProjectId;
          const isActiveProcessing =
            proj.status !== "Waiting" &&
            proj.status !== "Completed" &&
            proj.status !== "Failed" &&
            proj.status !== "Cancelled";

          return (
            <div
              key={proj.id}
              className={`rounded-2xl border bg-[#130D24] p-4 sm:p-5 transition-colors ${
                isSelected
                  ? "border-purple-400/60"
                  : "border-[#2A1F47]"
              }`}
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                {/* Thumbnail + Metadata */}
                <div className="flex items-start gap-4 min-w-0 flex-1">
                  <div className="h-20 w-32 shrink-0 overflow-hidden rounded-xl border border-[#2A1F47] bg-[#1E1436]">
                    {proj.files.thumbnail ? (
                      <img
                        src={`/api/projects/${proj.id}/files/${proj.files.thumbnail}`}
                        alt={proj.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-500">
                        <Clapperboard className="h-6 w-6" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    {editingId === proj.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await onRenameProject(proj.id, renameValue);
                          setEditingId(null);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="w-full max-w-xs rounded-lg border border-purple-400 bg-[#1E1436] px-2.5 py-1 text-sm text-white focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950"
                        >
                          Save
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-sm font-bold text-white sm:text-base">
                          {proj.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(proj.id);
                            setRenameValue(proj.title);
                          }}
                          aria-label="Rename project"
                          className="rounded p-1 text-slate-400 hover:bg-[#1E1436] hover:text-purple-300"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 font-mono-num text-xs text-slate-400">
                      <span>{proj.videoMeta?.resolutionLabel || "HD"}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatDuration(proj.videoMeta?.durationSec || 0)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatBytes(proj.videoMeta?.fileSizeBytes || 0)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {proj.sourceLanguage} → {proj.targetLanguage.toUpperCase()}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className={`font-semibold ${statusColor(proj.status)}`}>
                        {proj.status}
                      </span>
                      <span className="font-mono-num text-slate-300">
                        {proj.progress}%
                      </span>
                      {isActiveProcessing && (
                        <span className="font-mono-num text-slate-400">
                          {estimateRemaining(proj)}
                        </span>
                      )}
                      {proj.errorMessage && (
                        <span className="text-rose-400">{proj.errorMessage}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Queue & Studio Action Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => onReorder(proj.id, "up")}
                    aria-label="Move up"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2A1F47] bg-[#1E1436] text-slate-300 hover:border-purple-400/50 disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={index === projects.length - 1}
                    onClick={() => onReorder(proj.id, "down")}
                    aria-label="Move down"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2A1F47] bg-[#1E1436] text-slate-300 hover:border-purple-400/50 disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>

                  {isActiveProcessing && (
                    <button
                      type="button"
                      onClick={() => onCancelProject(proj.id)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
                    >
                      <Square className="h-3 w-3" />
                      <span>{uiLang === "km" ? "បោះបង់" : "Cancel"}</span>
                    </button>
                  )}

                  {(proj.status === "Failed" || proj.status === "Cancelled") && (
                    <button
                      type="button"
                      onClick={() => onRetryProject(proj.id)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{uiLang === "km" ? "សាកល្បងម្តងទៀត" : "Retry"}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenInStudio(proj.id, "translate")}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-purple-600/15 border border-purple-400/40 px-3 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-600/25"
                  >
                    <span>{uiLang === "km" ? "បើកក្នុងស្ទូឌីយោ" : "Open Studio"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleViewLog(proj)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#2A1F47] bg-[#1E1436] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Log</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveProject(proj.id)}
                    aria-label="Delete project"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="mt-3.5 h-1.5 overflow-hidden rounded-full bg-[#1E1436]">
                <div
                  className={`h-full transition-all ${
                    proj.status === "Completed"
                      ? "bg-emerald-400"
                      : proj.status === "Failed"
                        ? "bg-rose-500"
                        : "bg-purple-500"
                  }`}
                  style={{ width: `${proj.progress}%` }}
                />
              </div>

              {/* Available Export Files in DUBBER_OUTPUT */}
              {(proj.files.dubbedVideo ||
                proj.files.recapVideo ||
                proj.files.subtitlesSrt ||
                proj.files.khmerVoice ||
                proj.files.recapScript) && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#2A1F47] pt-3 text-xs">
                  <span className="text-slate-400">
                    DUBBER_OUTPUT/{proj.folderName}/:
                  </span>
                  {proj.files.dubbedVideo && (
                    <a
                      href={`/api/projects/${proj.id}/files/${proj.files.dubbedVideo}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <Download className="h-3 w-3" />
                      <span>{proj.files.dubbedVideo}</span>
                    </a>
                  )}
                  {proj.files.recapVideo && (
                    <a
                      href={`/api/projects/${proj.id}/files/${proj.files.recapVideo}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <Download className="h-3 w-3" />
                      <span>{proj.files.recapVideo}</span>
                    </a>
                  )}
                  {proj.files.subtitlesSrt && (
                    <a
                      href={`/api/projects/${proj.id}/files/${proj.files.subtitlesSrt}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1E1436] border border-[#3B2963] px-2.5 py-1 text-purple-200 hover:border-purple-400/40"
                    >
                      <Download className="h-3 w-3" />
                      <span>{proj.files.subtitlesSrt}</span>
                    </a>
                  )}
                  {proj.files.khmerVoice && (
                    <a
                      href={`/api/projects/${proj.id}/files/${proj.files.khmerVoice}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1E1436] border border-[#3B2963] px-2.5 py-1 text-purple-200 hover:border-purple-400/40"
                    >
                      <Download className="h-3 w-3" />
                      <span>{proj.files.khmerVoice}</span>
                    </a>
                  )}
                  {proj.files.recapScript && (
                    <a
                      href={`/api/projects/${proj.id}/files/${proj.files.recapScript}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1E1436] border border-[#3B2963] px-2.5 py-1 text-purple-200 hover:border-purple-400/40"
                    >
                      <Download className="h-3 w-3" />
                      <span>{proj.files.recapScript}</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Processing_Log.txt Modal */}
      {logModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
            <div className="flex items-center justify-between border-b border-[#2A1F47] pb-3">
              <h3 className="text-sm font-bold text-white">{logModal.title}</h3>
              <button
                type="button"
                onClick={() => setLogModal(null)}
                className="rounded-lg bg-[#1E1436] px-3 py-1 text-xs font-semibold text-slate-200 hover:text-white"
              >
                Close
              </button>
            </div>
            <pre className="mt-3 max-h-[60vh] overflow-auto rounded-xl bg-[#0B0714] p-4 font-mono-num text-xs leading-relaxed text-purple-200 whitespace-pre-wrap">
              {logModal.text}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
