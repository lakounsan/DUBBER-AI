import { MongoClient, type Collection, type Db } from "mongodb";
import type {
  BackgroundJobRecord,
  GlossaryEntry,
  ProjectRecord,
  TranslationMemoryEntry,
} from "./types.ts";

export interface DatabaseStatus {
  engine: "mongodb" | "filesystem";
  connected: boolean;
  uriConfigured: boolean;
  dbName: string;
  collections: {
    projects: number;
    glossary: number;
    translationMemory: number;
    jobs: number;
  };
  lastError?: string;
}

let client: MongoClient | null = null;
let db: Db | null = null;
let lastError: string | undefined;

function getMongoUri(): string {
  const raw = (process.env.MONGODB_URI || "").trim();
  if (!raw || raw.startsWith("MY_") || raw === "mongodb+srv://<user>:<password>@cluster.mongodb.net/") {
    return "";
  }
  return raw;
}

function getDbName(): string {
  return (process.env.MONGODB_DB_NAME || "ai_video_translator_pro").trim();
}

export function isMongoConnected(): boolean {
  return Boolean(db);
}

export function getProjectsCollection(): Collection<ProjectRecord> | null {
  return db ? db.collection<ProjectRecord>("projects") : null;
}

export function getGlossaryCollection(): Collection<GlossaryEntry> | null {
  return db ? db.collection<GlossaryEntry>("glossary") : null;
}

export function getTranslationMemoryCollection(): Collection<TranslationMemoryEntry> | null {
  return db
    ? db.collection<TranslationMemoryEntry>("translation_memory")
    : null;
}

export function getJobsCollection(): Collection<BackgroundJobRecord> | null {
  return db ? db.collection<BackgroundJobRecord>("jobs") : null;
}

export async function initDatabase(): Promise<{
  connected: boolean;
  error?: string;
}> {
  const uri = getMongoUri();
  if (!uri) {
    lastError = "MONGODB_URI is not configured in .env (using local filesystem JSON fallback).";
    console.log(`[DB] ${lastError}`);
    return { connected: false, error: lastError };
  }

  try {
    if (client) {
      await client.close().catch(() => {});
    }
    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    await client.connect();
    const dbName = getDbName();
    db = client.db(dbName);
    await db.command({ ping: 1 });

    // Create indexes for fast lookups and uniqueness
    await Promise.all([
      db.collection("projects").createIndex({ id: 1 }, { unique: true }),
      db.collection("projects").createIndex({ updatedAt: -1 }),
      db.collection("glossary").createIndex({ id: 1 }, { unique: true }),
      db.collection("translation_memory").createIndex({ id: 1 }, { unique: true }),
      db.collection("jobs").createIndex({ id: 1 }, { unique: true }),
      db.collection("jobs").createIndex({ createdAt: -1 }),
    ]);

    lastError = undefined;
    console.log(`[DB] Connected to MongoDB database "${dbName}" successfully.`);
    return { connected: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    lastError = msg;
    db = null;
    client = null;
    console.error(`[DB] MongoDB connection failed (falling back to filesystem): ${msg}`);
    return { connected: false, error: msg };
  }
}

export async function getDatabaseStatus(): Promise<DatabaseStatus> {
  const uriConfigured = Boolean(getMongoUri());
  const dbName = getDbName();

  if (!db) {
    return {
      engine: "filesystem",
      connected: false,
      uriConfigured,
      dbName,
      collections: { projects: 0, glossary: 0, translationMemory: 0, jobs: 0 },
      lastError,
    };
  }

  try {
    const [projects, glossary, translationMemory, jobs] = await Promise.all([
      db.collection("projects").countDocuments(),
      db.collection("glossary").countDocuments(),
      db.collection("translation_memory").countDocuments(),
      db.collection("jobs").countDocuments(),
    ]);
    return {
      engine: "mongodb",
      connected: true,
      uriConfigured,
      dbName,
      collections: { projects, glossary, translationMemory, jobs },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      engine: "filesystem",
      connected: false,
      uriConfigured,
      dbName,
      collections: { projects: 0, glossary: 0, translationMemory: 0, jobs: 0 },
      lastError: msg,
    };
  }
}

export async function syncProjectToMongo(project: ProjectRecord): Promise<void> {
  const col = getProjectsCollection();
  if (!col) return;
  try {
    await col.updateOne(
      { id: project.id },
      { $set: project },
      { upsert: true }
    );
  } catch (err) {
    console.error("[DB] Failed to sync project to MongoDB:", err);
  }
}

export async function deleteProjectFromMongo(projectId: string): Promise<void> {
  const col = getProjectsCollection();
  if (!col) return;
  try {
    await col.deleteOne({ id: projectId });
  } catch (err) {
    console.error("[DB] Failed to delete project from MongoDB:", err);
  }
}

export async function syncGlossaryEntryToMongo(
  entry: GlossaryEntry
): Promise<void> {
  const col = getGlossaryCollection();
  if (!col) return;
  try {
    await col.updateOne({ id: entry.id }, { $set: entry }, { upsert: true });
  } catch (err) {
    console.error("[DB] Failed to sync glossary entry to MongoDB:", err);
  }
}

export async function deleteGlossaryEntryFromMongo(id: string): Promise<void> {
  const col = getGlossaryCollection();
  if (!col) return;
  try {
    await col.deleteOne({ id });
  } catch (err) {
    console.error("[DB] Failed to delete glossary entry from MongoDB:", err);
  }
}

export async function syncTranslationMemoryToMongo(
  entries: TranslationMemoryEntry[]
): Promise<void> {
  const col = getTranslationMemoryCollection();
  if (!col || entries.length === 0) return;
  try {
    const ops = entries.map((e) => ({
      updateOne: {
        filter: { id: e.id },
        update: { $set: e },
        upsert: true,
      },
    }));
    await col.bulkWrite(ops, { ordered: false });
  } catch (err) {
    console.error("[DB] Failed to sync translation memory to MongoDB:", err);
  }
}

export async function syncJobToMongo(job: BackgroundJobRecord): Promise<void> {
  const col = getJobsCollection();
  if (!col) return;
  try {
    await col.updateOne({ id: job.id }, { $set: job }, { upsert: true });
  } catch (err) {
    console.error("[DB] Failed to sync job to MongoDB:", err);
  }
}

export async function migrateLocalDataToMongo(params: {
  projects: ProjectRecord[];
  glossary: GlossaryEntry[];
  translationMemory: TranslationMemoryEntry[];
  jobs: BackgroundJobRecord[];
}): Promise<{
  projectsSynced: number;
  glossarySynced: number;
  tmSynced: number;
  jobsSynced: number;
}> {
  if (!db) {
    throw new Error("MongoDB is not connected. Configure MONGODB_URI in .env first.");
  }

  for (const p of params.projects) {
    await syncProjectToMongo(p);
  }
  for (const g of params.glossary) {
    await syncGlossaryEntryToMongo(g);
  }
  if (params.translationMemory.length > 0) {
    await syncTranslationMemoryToMongo(params.translationMemory);
  }
  for (const j of params.jobs) {
    await syncJobToMongo(j);
  }

  return {
    projectsSynced: params.projects.length,
    glossarySynced: params.glossary.length,
    tmSynced: params.translationMemory.length,
    jobsSynced: params.jobs.length,
  };
}
