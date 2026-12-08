import { AlertTriangle, CheckCircle2, Download, ExternalLink, X } from "lucide-react";
import { JobToast, UiLang } from "../types";

interface NotificationToastsProps {
  uiLang: UiLang;
  toasts: JobToast[];
  onDismiss: (id: string) => void;
  onOpenProject: (projectId: string) => void;
}

export function NotificationToasts({
  uiLang,
  toasts,
  onDismiss,
  onOpenProject,
}: NotificationToastsProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-20 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2.5 md:bottom-5"
    >
      {toasts.map((toast) => {
        const isDone = toast.status === "Completed";
        return (
          <div
            key={toast.id}
            role="status"
            className={`rounded-2xl border bg-[#130D24]/95 p-4 shadow-xl backdrop-blur-md ${
              isDone ? "border-emerald-400/50" : "border-rose-500/50"
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                  isDone
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-rose-500/15 text-rose-400"
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <AlertTriangle className="h-4 w-4" />
                )}
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p
                    className={`text-xs font-bold ${
                      isDone ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {isDone
                      ? uiLang === "km"
                        ? "បង្កើតវីដេអូបានជោគជ័យ"
                        : "Rendering Completed"
                      : uiLang === "km"
                        ? "ដំណើរការបរាជ័យ"
                        : "Rendering Failed"}
                  </p>
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Dismiss notification"
                    className="rounded p-0.5 text-slate-400 hover:bg-[#1E1436] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <p className="truncate text-sm font-semibold text-white">
                  {toast.title}
                </p>
                <p className="text-xs text-slate-300">{toast.message}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenProject(toast.projectId);
                      onDismiss(toast.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1E1436] border border-purple-400/40 px-2.5 py-1 text-[11px] font-semibold text-purple-200 hover:bg-purple-600/20"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{uiLang === "km" ? "បើកគម្រោង" : "Open"}</span>
                  </button>

                  {isDone && toast.downloadFile && (
                    <a
                      href={`/api/projects/${toast.projectId}/files/${toast.downloadFile}?download=1`}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <Download className="h-3 w-3" />
                      <span>MP4</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
