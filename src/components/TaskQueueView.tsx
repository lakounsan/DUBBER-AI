import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Loader2,
  RefreshCw,
  StopCircle,
  XCircle,
} from "lucide-react";
import type { BackgroundJobRecord, UiLang } from "../types";
import { safeFetchJson } from "../utils/safeFetchJson";

interface TaskQueueViewProps {
  uiLang: UiLang;
}

export function TaskQueueView({ uiLang }: TaskQueueViewProps) {
  const [jobs, setJobs] = useState<BackgroundJobRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadJobs = async () => {
    try {
      const res = await safeFetchJson<{ jobs: BackgroundJobRecord[] }>(
        "/api/jobs"
      );
      setJobs(res.jobs || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadJobs();
    const timer = window.setInterval(loadJobs, 3000);
    return () => window.clearInterval(timer);
  }, []);

  const handleCancel = async (id: string) => {
    const res = await safeFetchJson<{ jobs: BackgroundJobRecord[] }>(
      `/api/jobs/${id}/cancel`,
      { method: "POST" }
    );
    setJobs(res.jobs || []);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <Activity className="h-4 w-4" />
              <span>BACKGROUND PROCESSING MONITOR</span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-white">
              {uiLang === "km" ? "ជួរការងារ និងកំណត់ត្រាដំណើរការ" : "Task Queue & Job Logs"}
            </h1>
          </div>
          <button
            type="button"
            onClick={loadJobs}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B2963] bg-[#1E1436] px-3.5 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="mt-5 space-y-3">
          {jobs.length === 0 ? (
            <div className="rounded-xl border border-[#2A1F47] bg-[#18102E] p-8 text-center text-xs text-slate-400">
              No background jobs recorded yet. Run transcription, translation, Demucs separation, mixing, or video rendering to track progress here.
            </div>
          ) : (
            jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl border border-[#2A1F47] bg-[#18102E] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {job.status === "running" ? (
                      <Loader2 className="h-4 w-4 animate-spin text-purple-400" />
                    ) : job.status === "completed" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-400" />
                    )}
                    <div>
                      <p className="text-sm font-bold text-white">
                        {job.projectTitle}{" "}
                        <span className="ml-1 rounded bg-purple-500/20 px-2 py-0.5 text-[10px] uppercase text-purple-200">
                          {job.type}
                        </span>
                      </p>
                      <p className="text-xs text-slate-400">{job.message}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono-num text-xs font-semibold text-purple-200">
                      {job.progress}%
                    </span>
                    {job.status === "running" && (
                      <button
                        type="button"
                        onClick={() => handleCancel(job.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
                      >
                        <StopCircle className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0714]">
                  <div
                    style={{ width: `${job.progress}%` }}
                    className={`h-full transition-all ${
                      job.status === "failed"
                        ? "bg-rose-500"
                        : job.status === "completed"
                          ? "bg-emerald-500"
                          : "bg-gradient-to-r from-purple-500 to-fuchsia-500"
                    }`}
                  />
                </div>

                {job.logs.length > 0 && (
                  <pre className="mt-3 max-h-24 overflow-y-auto rounded-lg bg-[#0B0714] p-2.5 font-mono text-[11px] text-slate-400">
                    {job.logs.slice(-6).join("\n")}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
