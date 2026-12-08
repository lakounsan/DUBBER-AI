import crypto from "crypto";
import fs from "fs";
import path from "path";
import { syncJobToMongo } from "./db.ts";
import { DATA_ROOT, ensureDirectories } from "./storage.ts";
import type { BackgroundJobRecord } from "./types.ts";

const JOBS_FILE = () => path.join(DATA_ROOT, "background_jobs.json");
const MAX_STORED_JOBS = 100;

let jobsCache: BackgroundJobRecord[] | null = null;
const cancelHandlers = new Map<string, () => void>();

function loadJobs(): BackgroundJobRecord[] {
  if (jobsCache) return jobsCache;
  ensureDirectories();
  const file = JOBS_FILE();
  if (!fs.existsSync(file)) {
    jobsCache = [];
    return jobsCache;
  }
  try {
    jobsCache = JSON.parse(
      fs.readFileSync(file, "utf-8")
    ) as BackgroundJobRecord[];
    // Recover any stale "running" jobs from previous server crashes
    let changed = false;
    for (const j of jobsCache) {
      if (j.status === "running" || j.status === "queued") {
        j.status = "failed";
        j.error = "Interrupted by server restart";
        changed = true;
      }
    }
    if (changed) persistJobs();
    return jobsCache;
  } catch {
    jobsCache = [];
    return jobsCache;
  }
}

function persistJobs() {
  ensureDirectories();
  const list = (jobsCache || []).slice(0, MAX_STORED_JOBS);
  fs.writeFileSync(JOBS_FILE(), JSON.stringify(list, null, 2), "utf-8");
}

export function listJobs(): BackgroundJobRecord[] {
  return loadJobs();
}

export function createJob(params: {
  projectId: string;
  projectTitle: string;
  type: BackgroundJobRecord["type"];
  message?: string;
}): BackgroundJobRecord {
  const jobs = loadJobs();
  const now = new Date().toISOString();
  const job: BackgroundJobRecord = {
    id: `job_${crypto.randomBytes(6).toString("hex")}`,
    projectId: params.projectId,
    projectTitle: params.projectTitle,
    type: params.type,
    status: "running",
    progress: 5,
    message: params.message || `Started ${params.type}`,
    logs: [`[${now}] Started ${params.type}`],
    createdAt: now,
    updatedAt: now,
  };
  jobs.unshift(job);
  if (jobs.length > MAX_STORED_JOBS) jobs.length = MAX_STORED_JOBS;
  persistJobs();
  void syncJobToMongo(job);
  return job;
}

export function updateJob(
  jobId: string,
  patch: Partial<
    Pick<BackgroundJobRecord, "status" | "progress" | "message" | "error">
  > & { logLine?: string }
) {
  const jobs = loadJobs();
  const job = jobs.find((j) => j.id === jobId);
  if (!job) return;
  if (patch.status) job.status = patch.status;
  if (typeof patch.progress === "number") job.progress = patch.progress;
  if (patch.message) job.message = patch.message;
  if (patch.error !== undefined) job.error = patch.error;
  if (patch.logLine) {
    job.logs.push(`[${new Date().toISOString()}] ${patch.logLine}`);
    if (job.logs.length > 80) job.logs = job.logs.slice(-80);
  }
  job.updatedAt = new Date().toISOString();
  if (
    job.status === "completed" ||
    job.status === "failed" ||
    job.status === "cancelled"
  ) {
    cancelHandlers.delete(jobId);
  }
  persistJobs();
  void syncJobToMongo(job);
}

export function registerJobCanceller(jobId: string, fn: () => void) {
  cancelHandlers.set(jobId, fn);
}

export function cancelJob(jobId: string): boolean {
  const jobs = loadJobs();
  const job = jobs.find((j) => j.id === jobId);
  if (!job) return false;
  const handler = cancelHandlers.get(jobId);
  if (handler) {
    try {
      handler();
    } catch {
      // ignore
    }
    cancelHandlers.delete(jobId);
  }
  job.status = "cancelled";
  job.message = "Cancelled by user";
  job.logs.push(`[${new Date().toISOString()}] Cancelled by user`);
  job.updatedAt = new Date().toISOString();
  persistJobs();
  void syncJobToMongo(job);
  return true;
}
