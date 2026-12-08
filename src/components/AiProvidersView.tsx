import { useEffect, useState } from "react";
import {
  BookMarked,
  CheckCircle2,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  ExternalProviderId,
  GlossaryEntry,
  ProviderConfigPublic,
  UiLang,
} from "../types";
import { safeFetchJson } from "../utils/safeFetchJson";

interface AiProvidersViewProps {
  uiLang: UiLang;
}

export function AiProvidersView({ uiLang }: AiProvidersViewProps) {
  const [providers, setProviders] = useState<ProviderConfigPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});
  const [draftRegions, setDraftRegions] = useState<Record<string, string>>({});
  const [draftModels, setDraftModels] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testMessages, setTestMessages] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});

  // Glossary & Translation Memory state
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const [newSource, setNewSource] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newLang, setNewLang] = useState("Khmer");

  // MongoDB Database status
  const [dbStatus, setDbStatus] = useState<{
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
  } | null>(null);
  const [dbBusy, setDbBusy] = useState(false);
  const [dbMsg, setDbMsg] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [pRes, gRes, dRes] = await Promise.all([
        safeFetchJson<{ providers: ProviderConfigPublic[] }>(
          "/api/providers/vault"
        ),
        safeFetchJson<{ glossary: GlossaryEntry[]; memoryCount: number }>(
          "/api/glossary"
        ),
        safeFetchJson<{ database: typeof dbStatus }>("/api/database/status"),
      ]);
      setProviders(pRes.providers || []);
      setGlossary(gRes.glossary || []);
      setMemoryCount(gRes.memoryCount || 0);
      if (dRes.database) setDbStatus(dRes.database);
    } finally {
      setLoading(false);
    }
  };

  const handleDbReconnect = async () => {
    setDbBusy(true);
    setDbMsg(null);
    try {
      const res = await safeFetchJson<{
        ok: boolean;
        error?: string;
        database: typeof dbStatus;
      }>("/api/database/reconnect", { method: "POST" });
      if (res.database) setDbStatus(res.database);
      setDbMsg(
        res.ok
          ? "Connected to MongoDB and synced existing data!"
          : res.error || "MongoDB connection failed."
      );
    } catch (err) {
      setDbMsg(err instanceof Error ? err.message : "Reconnect failed.");
    } finally {
      setDbBusy(false);
    }
  };

  const handleDbMigrate = async () => {
    setDbBusy(true);
    setDbMsg(null);
    try {
      const res = await safeFetchJson<{
        migrated: {
          projectsSynced: number;
          glossarySynced: number;
          tmSynced: number;
          jobsSynced: number;
        };
        database: typeof dbStatus;
      }>("/api/database/migrate", { method: "POST" });
      if (res.database) setDbStatus(res.database);
      setDbMsg(
        `Synced ${res.migrated.projectsSynced} projects, ${res.migrated.glossarySynced} glossary terms, ${res.migrated.tmSynced} TM entries, and ${res.migrated.jobsSynced} jobs to MongoDB.`
      );
    } catch (err) {
      setDbMsg(err instanceof Error ? err.message : "Migration failed.");
    } finally {
      setDbBusy(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveProvider = async (id: ExternalProviderId) => {
    setBusyId(`save:${id}`);
    try {
      const res = await safeFetchJson<{ providers: ProviderConfigPublic[] }>(
        `/api/providers/vault/${id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: draftKeys[id] || undefined,
            baseUrl: draftUrls[id] || undefined,
            region: draftRegions[id] || undefined,
            defaultModel: draftModels[id] || undefined,
          }),
        }
      );
      setProviders(res.providers);
      setDraftKeys((prev) => ({ ...prev, [id]: "" }));
    } finally {
      setBusyId(null);
    }
  };

  const handleTestProvider = async (id: ExternalProviderId) => {
    setBusyId(`test:${id}`);
    try {
      const res = await safeFetchJson<{
        result: { ok: boolean; message: string; latencyMs?: number };
        providers: ProviderConfigPublic[];
      }>(`/api/providers/vault/${id}/test`, { method: "POST" });
      setProviders(res.providers);
      setTestMessages((prev) => ({
        ...prev,
        [id]: {
          ok: res.result.ok,
          text: `${res.result.message}${
            res.result.latencyMs ? ` (${res.result.latencyMs}ms)` : ""
          }`,
        },
      }));
    } catch (err) {
      setTestMessages((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          text: err instanceof Error ? err.message : "Test failed",
        },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleAddGlossary = async () => {
    if (!newSource.trim() || !newTarget.trim()) return;
    const res = await safeFetchJson<{ glossary: GlossaryEntry[] }>(
      "/api/glossary",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: newSource,
          target: newTarget,
          targetLang: newLang,
        }),
      }
    );
    setGlossary(res.glossary);
    setNewSource("");
    setNewTarget("");
  };

  const handleDeleteGlossary = async (id: string) => {
    const res = await safeFetchJson<{ glossary: GlossaryEntry[] }>(
      `/api/glossary/${id}`,
      { method: "DELETE" }
    );
    setGlossary(res.glossary);
  };

  return (
    <div className="space-y-6">
      {/* MongoDB Database Status Card */}
      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <Database className="h-4 w-4" />
              <span>MONGODB DATABASE ENGINE</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-white">
              {dbStatus?.connected
                ? `Connected to MongoDB (${dbStatus.dbName})`
                : "MongoDB Not Connected (Filesystem Fallback Active)"}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {dbStatus?.connected
                ? `Collections: ${dbStatus.collections.projects} projects · ${dbStatus.collections.glossary} glossary · ${dbStatus.collections.translationMemory} TM · ${dbStatus.collections.jobs} jobs`
                : dbStatus?.lastError ||
                  "Set MONGODB_URI in your .env file to enable MongoDB persistence."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={dbBusy}
              onClick={handleDbReconnect}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B2963] bg-[#1E1436] px-3.5 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-50"
            >
              {dbBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Reconnect MongoDB</span>
            </button>
            <button
              type="button"
              disabled={dbBusy || !dbStatus?.connected}
              onClick={handleDbMigrate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45"
            >
              <Database className="h-3.5 w-3.5" />
              <span>Sync Local → MongoDB</span>
            </button>
          </div>
        </div>
        {dbMsg && (
          <p className="mt-3 text-xs text-purple-200 bg-[#18102E] border border-[#2A1F47] rounded-xl px-3.5 py-2">
            {dbMsg}
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <Cpu className="h-4 w-4" />
              <span>AI PROVIDER VAULT (AES-256-GCM ENCRYPTED)</span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-white">
              {uiLang === "km"
                ? "គ្រប់គ្រងអ្នកផ្ដល់សេវា AI និងសោរ API"
                : "AI Providers & Encrypted Credentials"}
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Private API keys are encrypted at rest on the server and never exposed back to the browser.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B2963] bg-[#1E1436] px-3.5 py-2 text-xs font-semibold text-purple-200 hover:border-purple-400/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Status</span>
          </button>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {providers.map((p) => {
            const testRes = testMessages[p.id];
            const isLocal = p.id === "whisper" || p.id === "edge_tts";
            return (
              <div
                key={p.id}
                className="rounded-xl border border-[#2A1F47] bg-[#18102E] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white">{p.name}</h3>
                      <p className="text-[11px] uppercase tracking-wider text-purple-300/80">
                        {p.category}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                        p.status === "connected"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          : p.status === "error"
                            ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                            : p.configured
                              ? "bg-purple-500/15 text-purple-200 border border-purple-400/30"
                              : "bg-slate-800 text-slate-400 border border-slate-700"
                      }`}
                    >
                      {p.status === "connected" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : p.status === "error" ? (
                        <XCircle className="h-3 w-3" />
                      ) : (
                        <ShieldCheck className="h-3 w-3" />
                      )}
                      <span>
                        {p.status === "connected"
                          ? "Connected"
                          : p.status === "error"
                            ? "Error"
                            : p.configured
                              ? isLocal
                                ? "Installed"
                                : "Configured"
                              : "Not Configured"}
                      </span>
                    </span>
                  </div>

                  <div className="mt-3 space-y-2.5 text-xs">
                    {!isLocal && p.id !== "gemini" && (
                      <div>
                        <label className="text-slate-400 flex items-center justify-between mb-1">
                          <span className="flex items-center gap-1">
                            <KeyRound className="h-3 w-3" /> API Key
                          </span>
                          {p.maskedKey && (
                            <span className="font-mono-num text-[11px] text-purple-300">
                              Saved: {p.maskedKey}
                            </span>
                          )}
                        </label>
                        <input
                          type="password"
                          placeholder={
                            p.id === "local_ai"
                              ? "Optional bearer token"
                              : "Enter API key to save encrypted..."
                          }
                          value={draftKeys[p.id] || ""}
                          onChange={(e) =>
                            setDraftKeys((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-2 text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                        />
                      </div>
                    )}

                    {(p.id === "openai" || p.id === "local_ai") && (
                      <div>
                        <label className="text-slate-400 block mb-1">Base URL</label>
                        <input
                          type="text"
                          value={draftUrls[p.id] ?? p.baseUrl ?? ""}
                          onChange={(e) =>
                            setDraftUrls((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-1.5 text-white focus:border-purple-400 focus:outline-none"
                        />
                      </div>
                    )}

                    {p.id === "azure_speech" && (
                      <div>
                        <label className="text-slate-400 block mb-1">Azure Region</label>
                        <input
                          type="text"
                          value={draftRegions[p.id] ?? p.region ?? "eastus"}
                          onChange={(e) =>
                            setDraftRegions((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-1.5 text-white focus:border-purple-400 focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label className="text-slate-400 block mb-1">Default Model / Voice</label>
                      <select
                        value={draftModels[p.id] ?? p.defaultModel}
                        onChange={(e) =>
                          setDraftModels((prev) => ({
                            ...prev,
                            [p.id]: e.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-1.5 text-white focus:border-purple-400 focus:outline-none"
                      >
                        {p.availableModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[#2A1F47]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === `save:${p.id}`}
                      onClick={() => handleSaveProvider(p.id)}
                      className="flex-1 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
                    >
                      {busyId === `save:${p.id}` ? "Saving..." : "Save Config"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `test:${p.id}`}
                      onClick={() => handleTestProvider(p.id)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3B2963] bg-[#130D24] px-3 py-1.5 text-xs font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-50"
                    >
                      {busyId === `test:${p.id}` && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      <span>Test Live</span>
                    </button>
                  </div>

                  {(testRes || p.lastError) && (
                    <p
                      className={`text-[11px] ${
                        testRes?.ok ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {testRes?.text || p.lastError}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Glossary & Translation Memory */}
      <div className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-purple-300">
              <BookMarked className="h-4 w-4" />
              <span>TRANSLATION GLOSSARY & MEMORY</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-white">
              Terminology Consistency
            </h2>
          </div>
          <span className="rounded-xl border border-[#2A1F47] bg-[#18102E] px-3 py-1.5 text-xs font-mono-num text-purple-200">
            Translation Memory: {memoryCount} cached segments
          </span>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-4">
          <input
            type="text"
            placeholder="Source term (e.g. Sect Leader)"
            value={newSource}
            onChange={(e) => setNewSource(e.target.value)}
            className="rounded-xl border border-[#3B2963] bg-[#18102E] px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <input
            type="text"
            placeholder="Target translation (e.g. មេបក្ស)"
            value={newTarget}
            onChange={(e) => setNewTarget(e.target.value)}
            className="rounded-xl border border-[#3B2963] bg-[#18102E] px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <input
            type="text"
            placeholder="Target language"
            value={newLang}
            onChange={(e) => setNewLang(e.target.value)}
            className="rounded-xl border border-[#3B2963] bg-[#18102E] px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={handleAddGlossary}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-bold text-white hover:bg-purple-500"
          >
            <Plus className="h-4 w-4" />
            <span>Add Term</span>
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {glossary.length === 0 ? (
            <p className="text-xs text-slate-400">
              No glossary terms yet. Add character names or domain terms to enforce exact translations.
            </p>
          ) : (
            glossary.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between rounded-xl border border-[#2A1F47] bg-[#18102E] px-3.5 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white">{g.source}</span>
                  <span className="text-purple-400">→</span>
                  <span className="font-semibold text-emerald-300">
                    {g.target}
                  </span>
                  <span className="rounded bg-[#130D24] px-2 py-0.5 text-[10px] text-slate-400">
                    {g.targetLang || "all"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteGlossary(g.id)}
                  className="text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
