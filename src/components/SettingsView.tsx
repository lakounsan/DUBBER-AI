import { useEffect, useState } from "react";
import {
  Bell,
  CheckCircle2,
  ClipboardPaste,
  Cpu,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_ENGINE_SETTINGS,
  RENDERING_PROFILES,
  TARGET_LANGUAGES,
} from "../i18n/strings";
import {
  ApiKeySlotPublic,
  EngineSettings,
  KeyPoolState,
  KeyRotationMode,
  NotificationPreferences,
  ProviderStatus,
  RenderingProfile,
  UiLang,
} from "../types";
import { BrowserNotificationPermission } from "../utils/notifications";
import { fetchJsonWithRetry } from "../utils/safeFetchJson";

interface SettingsViewProps {
  uiLang: UiLang;
  settings: EngineSettings;
  onChangeSettings: (next: EngineSettings) => void;
  providerStatus: ProviderStatus | null;
  onRefreshProviderStatus: () => Promise<void>;
  notificationPrefs: NotificationPreferences;
  onChangeNotificationPrefs: (next: NotificationPreferences) => void;
  notificationPermission: BrowserNotificationPermission;
  onRequestNotificationPermission: () => Promise<void>;
  onTestNotification: (outcome: "Completed" | "Failed") => void;
}

export function SettingsView({
  uiLang,
  settings,
  onChangeSettings,
  providerStatus,
  onRefreshProviderStatus,
  notificationPrefs,
  onChangeNotificationPrefs,
  notificationPermission,
  onRequestNotificationPermission,
  onTestNotification,
}: SettingsViewProps) {
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [keyPool, setKeyPool] = useState<KeyPoolState | null>(null);
  const [draftKeys, setDraftKeys] = useState<Record<number, string>>({});
  const [revealedSlots, setRevealedSlots] = useState<Record<number, boolean>>(
    {}
  );
  const [showBulkPaste, setShowBulkPaste] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [savingPool, setSavingPool] = useState(false);
  const [testingPoolSlot, setTestingPoolSlot] = useState<number | "all" | null>(
    null
  );
  const [quickAddKey, setQuickAddKey] = useState("");
  const [poolFeedback, setPoolFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  async function fetchKeyPool() {
    try {
      const { res, data } = await fetchJsonWithRetry<KeyPoolState>(
        "/api/providers/keys"
      );
      if (res.ok) {
        setKeyPool(data);
      }
    } catch {
      // ignore transient network errors on initial load
    }
  }

  useEffect(() => {
    void fetchKeyPool();
  }, []);

  function update<K extends keyof EngineSettings>(
    key: K,
    val: EngineSettings[K]
  ) {
    onChangeSettings({ ...settings, [key]: val });
  }

  function applyRenderingProfile(profileId: RenderingProfile) {
    const profile = RENDERING_PROFILES.find((p) => p.id === profileId);
    if (!profile) return;
    onChangeSettings({
      ...settings,
      ...profile.preset,
      renderingProfile: profileId,
    });
  }

  async function handleTestConnection() {
    setTestingKey(true);
    setTestResult(null);
    try {
      const { res, data } = await fetchJsonWithRetry<{
        ok?: boolean;
        model?: string;
        keyLabel?: string;
        message?: string;
        error?: string;
      }>("/api/providers/test", { method: "POST" });
      setTestResult({
        ok: Boolean(res.ok && data.ok),
        message: data.ok
          ? `Connected (${data.model} via ${data.keyLabel || "Active Key"}): ${data.message}`
          : data.error || "Connection failed",
      });
      await Promise.all([onRefreshProviderStatus(), fetchKeyPool()]);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setTestingKey(false);
    }
  }

  async function handleSaveKeyPool(
    overrideSlots?: Array<{ slot: number; apiKey: string }>
  ) {
    setSavingPool(true);
    setPoolFeedback(null);
    try {
      const apiKeysArray: string[] = Array.from({ length: 10 }, (_, idx) => {
        const slotNum = idx + 1;
        const override = overrideSlots?.find((s) => s.slot === slotNum);
        return (override?.apiKey ?? draftKeys[slotNum] ?? "").trim();
      });

      const payloadSlots = overrideSlots
        ? overrideSlots.map((item) => ({
            slot: item.slot,
            apiKey: item.apiKey,
            enabled: true,
          }))
        : (keyPool?.slots || []).map((s) => ({
            slot: s.slot,
            apiKey: draftKeys[s.slot]?.trim() || undefined,
            enabled: s.enabled,
          }));

      const { res, data } = await fetchJsonWithRetry<
        KeyPoolState & { error?: string }
      >("/api/providers/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rotationMode: keyPool?.rotationMode || "round_robin",
          apiKeys: apiKeysArray,
          slots: payloadSlots,
        }),
      });
      if (!res.ok) {
        throw new Error(data.error || "Failed to save key pool");
      }
      setKeyPool(data);
      setDraftKeys({});
      setRevealedSlots({});
      await onRefreshProviderStatus();
      setPoolFeedback({
        ok: true,
        message:
          uiLang === "km"
            ? `បានរក្សាទុក API Key ចំនួន ${data.configuredCount}/10 ស្លុតដោយជោគជ័យ (ស្លុតដំណើរការល្អ៖ ${data.healthyCount})។`
            : `Saved API Key Pool (${data.configuredCount}/10 configured, ${data.healthyCount} healthy).`,
      });
    } catch (err) {
      setPoolFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Failed to save key pool",
      });
    } finally {
      setSavingPool(false);
    }
  }

  async function handleChangeRotationMode(mode: KeyRotationMode) {
    try {
      const { res, data } = await fetchJsonWithRetry<KeyPoolState>(
        "/api/providers/keys",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rotationMode: mode }),
        }
      );
      if (res.ok) {
        setKeyPool(data);
      }
    } catch {
      // ignore
    }
  }

  async function handleToggleSlotEnabled(slotNumber: number, enabled: boolean) {
    try {
      const { res, data } = await fetchJsonWithRetry<KeyPoolState>(
        "/api/providers/keys",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slots: [{ slot: slotNumber, enabled }],
          }),
        }
      );
      if (res.ok) {
        setKeyPool(data);
        await onRefreshProviderStatus();
      }
    } catch {
      // ignore
    }
  }

  async function handleAddSingleKey() {
    const trimmed = quickAddKey.trim();
    if (!trimmed) return;
    const emptySlot = keyPool?.slots.find((s) => !s.configured);
    if (!emptySlot) {
      setPoolFeedback({
        ok: false,
        message: "All 10 slots are already filled. Remove a key first.",
      });
      return;
    }
    setQuickAddKey("");
    await handleSaveKeyPool([{ slot: emptySlot.slot, apiKey: trimmed }]);
  }

  async function handleClearAllKeys() {
    setDraftKeys({});
    try {
      const { res, data } = await fetchJsonWithRetry<KeyPoolState>(
        "/api/providers/keys",
        { method: "DELETE" }
      );
      if (res.ok) {
        setKeyPool(data);
        await onRefreshProviderStatus();
        setPoolFeedback({
          ok: true,
          message: "Cleared all 10 API key slots.",
        });
      }
    } catch (err) {
      setPoolFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Failed to clear keys",
      });
    }
  }

  async function handleClearSlot(slotNumber: number) {
    setDraftKeys((prev) => {
      const copy = { ...prev };
      delete copy[slotNumber];
      return copy;
    });
    try {
      const { res, data } = await fetchJsonWithRetry<KeyPoolState>(
        `/api/providers/keys/${slotNumber}`,
        {
          method: "DELETE",
        }
      );
      if (res.ok) {
        setKeyPool(data);
        await onRefreshProviderStatus();
      }
    } catch {
      // ignore
    }
  }

  async function handleTestPool(slot?: number) {
    setTestingPoolSlot(slot ?? "all");
    setPoolFeedback(null);
    try {
      // If user has unsaved drafts, save them first so Test works immediately
      const hasDrafts = Object.values(draftKeys).some((v) => v.trim().length > 0);
      if (hasDrafts) {
        await handleSaveKeyPool();
      }

      const { res, data } = await fetchJsonWithRetry<{
        results?: Array<{ slot: number; ok: boolean; message: string }>;
        pool?: KeyPoolState;
        error?: string;
      }>("/api/providers/keys/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(typeof slot === "number" ? { slot } : {}),
      });
      if (!res.ok) {
        throw new Error(data.error || "Test failed");
      }
      if (data.pool) setKeyPool(data.pool);
      await onRefreshProviderStatus();
      const results = data.results || [];
      const okCount = results.filter((r) => r.ok).length;
      setPoolFeedback({
        ok: okCount > 0,
        message:
          results.length === 0
            ? "No configured slots to test yet."
            : typeof slot === "number"
            ? `Slot #${slot}: ${results[0]?.ok ? "Working" : results[0]?.message}`
            : `Tested ${results.length} key(s): ${okCount} working, ${
                results.length - okCount
              } unavailable.`,
      });
    } catch (err) {
      setPoolFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Test failed",
      });
    } finally {
      setTestingPoolSlot(null);
    }
  }

  async function handleApplyBulkPaste(saveImmediately: boolean) {
    const parsed = bulkText
      .split(/[\n,;]+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 10);

    if (parsed.length === 0) return;

    const nextDrafts: Record<number, string> = { ...draftKeys };
    const slotUpdates: Array<{ slot: number; apiKey: string }> = [];
    parsed.forEach((apiKey, index) => {
      const slot = index + 1;
      nextDrafts[slot] = apiKey;
      slotUpdates.push({ slot, apiKey });
    });
    setDraftKeys(nextDrafts);
    setBulkText("");
    setShowBulkPaste(false);

    if (saveImmediately) {
      await handleSaveKeyPool(slotUpdates);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5">
        <div>
          <h1 className="text-lg font-bold text-white sm:text-xl">
            {uiLang === "km"
              ? "ការកំណត់ម៉ាស៊ីន SR DUBBER & API"
              : "SR DUBBER Engine Configuration & API Center"}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {uiLang === "km"
              ? "កំណត់គំរូ AI, របៀប Whisper, ល្បឿននិយាយ, Audio Offset និងការតភ្ជាប់ API។"
              : "Configure Gemini models, Whisper transcription, Khmer TTS timing sync, stem options, and provider security."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onChangeSettings(DEFAULT_ENGINE_SETTINGS)}
          className="rounded-xl border border-[#3B2963] bg-[#1E1436] px-4 py-2 text-xs font-semibold text-slate-200 hover:border-purple-400/50"
        >
          Reset Defaults
        </button>
      </div>

      {/* RENDERING PROFILE SELECTOR */}
      <section className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A1F47] pb-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-purple-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                {uiLang === "km"
                  ? "ទម្រង់ដំណើរការវីដេអូ (Rendering Profile)"
                  : "Rendering Profile"}
              </h2>
              <p className="text-[11px] text-slate-400">
                {uiLang === "km"
                  ? "ជ្រើសរើសទម្រង់រហ័ស ដើម្បីកំណត់គុណភាព AI និងល្បឿនបម្លែងវីដេអូដោយស្វ័យប្រវត្តិ។"
                  : "One-click preset that configures AI model speed, Whisper accuracy, GPU acceleration, and FFmpeg encoding quality."}
              </p>
            </div>
          </div>
          <span className="rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1 font-mono-num text-[11px] font-semibold text-purple-300">
            {RENDERING_PROFILES.find((p) => p.id === settings.renderingProfile)
              ?.label || "Balanced (CPU)"}
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Rendering Profile"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {RENDERING_PROFILES.map((profile) => {
            const isSelected = settings.renderingProfile === profile.id;
            const Icon =
              profile.id === "speed_gpu"
                ? Gauge
                : profile.id === "high_quality_cpu"
                ? Sparkles
                : Cpu;
            return (
              <button
                key={profile.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => applyRenderingProfile(profile.id)}
                className={`text-left rounded-xl border p-3.5 transition-colors ${
                  isSelected
                    ? "border-purple-400 bg-purple-600/15 text-white"
                    : "border-[#3B2963] bg-[#1E1436] text-slate-300 hover:border-purple-400/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    <Icon
                      className={`h-3.5 w-3.5 ${
                        isSelected ? "text-purple-300" : "text-slate-400"
                      }`}
                    />
                    <span>{profile.label}</span>
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono-num text-[10px] font-semibold ${
                      isSelected
                        ? "bg-purple-500/20 text-purple-200"
                        : "bg-[#130D24] text-slate-400"
                    }`}
                  >
                    {profile.badge}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                  {profile.summary}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* PHASE 4: ENGINE CONFIGURATION */}
        <section className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#2A1F47] pb-3">
            <Sliders className="h-4 w-4 text-purple-400" />
            <h2 className="text-sm font-bold text-white">
              Engine Configuration
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Translator Provider
              </label>
              <select
                value={settings.translatorProvider}
                onChange={(e) =>
                  update(
                    "translatorProvider",
                    e.target.value as EngineSettings["translatorProvider"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="gemini-hq">Gemini High Quality</option>
                <option value="gemini-fast">Gemini Fast</option>
                <option value="custom">Custom AI Provider</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Gemini Model
              </label>
              <select
                value={settings.geminiModel}
                onChange={(e) => update("geminiModel", e.target.value)}
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced)</option>
                <option value="gemini-3.1-flash-lite">
                  gemini-3.1-flash-lite (Fast)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Quality Mode
              </label>
              <select
                value={settings.qualityMode}
                onChange={(e) =>
                  update(
                    "qualityMode",
                    e.target.value as EngineSettings["qualityMode"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="lite">Lite Mode</option>
                <option value="standard">Standard Mode</option>
                <option value="high">High Quality</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Whisper Transcription Mode
              </label>
              <select
                value={settings.whisperMode}
                onChange={(e) =>
                  update(
                    "whisperMode",
                    e.target.value as EngineSettings["whisperMode"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="fast">Fast Mode</option>
                <option value="accurate">Accurate Mode</option>
                <option value="rescue">Auto Rescue</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Whisper Diagnostics
              </label>
              <select
                value={settings.whisperDiagnostics}
                onChange={(e) =>
                  update(
                    "whisperDiagnostics",
                    e.target.value as EngineSettings["whisperDiagnostics"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="off">Off</option>
                <option value="basic">Basic</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Translation Mode
              </label>
              <select
                value={settings.translationMode}
                onChange={(e) =>
                  update(
                    "translationMode",
                    e.target.value as EngineSettings["translationMode"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="direct">Direct Translation</option>
                <option value="natural">Natural Translation</option>
                <option value="condense">Condense Translation</option>
                <option value="context">Context-Aware Translation</option>
                <option value="recap">Story Recap</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Target Language
              </label>
              <select
                value={settings.targetLanguage}
                onChange={(e) => update("targetLanguage", e.target.value)}
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                {TARGET_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                TTS Voice Preference
              </label>
              <select
                value={settings.ttsVoiceGender}
                onChange={(e) =>
                  update(
                    "ttsVoiceGender",
                    e.target.value as EngineSettings["ttsVoiceGender"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="auto">Auto Detected Gender</option>
                <option value="female">Female Voice</option>
                <option value="male">Male Voice</option>
                <option value="custom">Custom Voice</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSwitchModel}
                onChange={(e) => update("autoSwitchModel", e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-400"
              />
              <span>Auto-Switch Model & Automatic Retry</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.speakerDiarization}
                onChange={(e) => update("speakerDiarization", e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-400"
              />
              <span>Speaker Diarization</span>
            </label>
          </div>
        </section>

        {/* PHASE 5: AUDIO & TIMING CONFIGURATION */}
        <section className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#2A1F47] pb-3">
            <Sliders className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">
              Audio & Timing Configuration
            </h2>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Speaking Speed
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[0.75, 0.85, 1.0, 1.15, 1.25, 1.5].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => update("speakingSpeed", spd)}
                  className={`rounded-lg px-3 py-1.5 font-mono-num text-xs font-semibold border ${
                    Math.abs(settings.speakingSpeed - spd) < 0.01
                      ? "border-purple-400 bg-purple-600/20 text-purple-200"
                      : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Timing Sync
              </label>
              <select
                value={settings.timingSync}
                onChange={(e) =>
                  update(
                    "timingSync",
                    e.target.value as EngineSettings["timingSync"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="auto">Auto Match Original</option>
                <option value="match_subtitle">Match Subtitle Duration</option>
                <option value="manual">Manual Synchronization</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Recap Flow Mode
              </label>
              <select
                value={settings.recapFlowMode}
                onChange={(e) =>
                  update(
                    "recapFlowMode",
                    e.target.value as EngineSettings["recapFlowMode"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="recap_only">Recap Only</option>
                <option value="full_dialogue">Full Dialogue</option>
                <option value="mixed">Mixed Mode</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                AI Stem Separator
              </label>
              <select
                value={settings.stemSeparator}
                onChange={(e) =>
                  update(
                    "stemSeparator",
                    e.target.value as EngineSettings["stemSeparator"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="all">Vocals + Background Music</option>
                <option value="vocals">Vocals</option>
                <option value="music">Background Music</option>
                <option value="drums">Drums</option>
                <option value="bass">Bass</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Separate Mode
              </label>
              <select
                value={settings.separateMode}
                onChange={(e) =>
                  update(
                    "separateMode",
                    e.target.value as EngineSettings["separateMode"]
                  )
                }
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] px-3 py-2 text-xs text-white"
              >
                <option value="cpu">CPU</option>
                <option value="gpu">GPU (where supported)</option>
                <option value="cloud">Cloud Processing</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Audio Offset (ms)</span>
              <span className="font-mono-num text-purple-300">
                {settings.audioOffsetMs >= 0 ? "+" : ""}
                {settings.audioOffsetMs} ms
              </span>
            </div>
            <input
              type="range"
              min={-2000}
              max={2000}
              step={50}
              value={settings.audioOffsetMs}
              onChange={(e) => update("audioOffsetMs", Number(e.target.value))}
              className="w-full accent-cyan-400"
            />
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.fixRushedLines}
                onChange={(e) => update("fixRushedLines", e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-400"
              />
              <span>Fix Rushed Lines</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.mergeSegments}
                onChange={(e) => update("mergeSegments", e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-400"
              />
              <span>Merge Segments</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.gpuHardwareAcceleration}
                onChange={(e) =>
                  update("gpuHardwareAcceleration", e.target.checked)
                }
                className="h-4 w-4 rounded accent-cyan-400"
              />
              <span>GPU Hardware Acceleration</span>
            </label>
          </div>
          <p className="text-[11px] text-slate-400">
            {settings.gpuHardwareAcceleration
              ? "Hardware video encoding (NVENC / VAAPI) requested during FFmpeg rendering, with automatic CPU libx264 fallback if no GPU device is present."
              : "Standard CPU libx264 rendering active. Enable GPU Hardware Acceleration to prioritize hardware encoders when available."}
          </p>
        </section>
      </div>

      {/* PHASE 12: API & PROVIDER MANAGEMENT CENTER (Server-Side Managed Secrets) */}
      <section className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A1F47] pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-purple-400" />
            <h2 className="text-sm font-bold text-white">
              AI Provider & Secret Management Center
            </h2>
          </div>
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={testingKey}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {testingKey ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>Test AI Connection</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
          <div className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5">
            <p className="text-slate-400">Gemini Server Secret</p>
            <p className="mt-1 font-semibold text-white flex items-center gap-1.5">
              <CheckCircle2
                className={`h-4 w-4 ${
                  providerStatus?.geminiConfigured
                    ? "text-emerald-400"
                    : "text-amber-400"
                }`}
              />
              <span>
                {providerStatus?.geminiKeysCount && providerStatus.geminiKeysCount > 0
                  ? `${providerStatus.geminiKeysCount}/10 Pool Keys (${
                      providerStatus.healthyKeysCount ?? 0
                    } Healthy)`
                  : providerStatus?.geminiConfigured
                  ? "Managed securely in Settings > Secrets"
                  : "Add keys below or in Secrets"}
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5">
            <p className="text-slate-400">Khmer TTS Provider</p>
            <p className="mt-1 font-semibold text-purple-200">
              Gemini 3.8 Flash Lite TTS (Khmer Verified)
            </p>
          </div>

          <div className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5">
            <p className="text-slate-400">FFmpeg Video Engine</p>
            <p className="mt-1 font-semibold text-emerald-300">
              {providerStatus?.ffmpeg && providerStatus?.ffprobe
                ? "FFmpeg + FFprobe Ready"
                : "Checking binaries..."}
            </p>
          </div>
        </div>

        {testResult && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              testResult.ok
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                : "border-rose-500/40 bg-rose-500/15 text-rose-200"
            }`}
          >
            {testResult.message}
          </div>
        )}

        {/* 10-SLOT API KEY POOL WITH AUTOMATIC ROTATION & FAILOVER */}
        <div className="mt-2 rounded-xl border border-[#2A1F47] bg-[#091324] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A1F47] pb-3">
            <div>
              <h3 className="text-xs font-bold text-white flex items-center gap-2">
                <RefreshCw className="h-3.5 w-3.5 text-purple-400" />
                <span>
                  {uiLang === "km"
                    ? "បន្ថែម API Key ១០ ស្លុត — ដំណើរការឆ្លាស់គ្នា និងប្តូរស្វ័យប្រវត្តិពេល Key មួយខូច"
                    : "10-Slot Gemini API Key Pool — Auto-Rotation & Failover"}
                </span>
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {uiLang === "km"
                  ? "បញ្ចូល API Key រហូតដល់ ១០ នៅទីនេះ។ ប្រព័ន្ធនឹងឆ្លាស់ Key គ្នា និងប្តូរចូល Key ផ្សេងដោយស្វ័យប្រវត្តិ បើ Key ណាមួយអស់កូតា ឬមិនដំណើរការ។"
                  : "Enter up to 10 Gemini API keys. Requests rotate across healthy slots and immediately fail over to the next working key if one errors or hits rate limits."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBulkPaste((v) => !v)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#3B2963] bg-[#1E1436] px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-purple-400/50"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-purple-300" />
                <span>Bulk Paste (10)</span>
              </button>

              <button
                type="button"
                onClick={() => void handleTestPool()}
                disabled={testingPoolSlot !== null}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-600/15 px-3 py-1.5 text-[11px] font-semibold text-purple-200 hover:bg-purple-600/25 disabled:opacity-50"
              >
                {testingPoolSlot === "all" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                <span>Test All Keys</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSaveKeyPool()}
                disabled={savingPool}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {savingPool ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                <span>
                  {uiLang === "km" ? "រក្សាទុក Key ទាំង ១០" : "Save 10 Keys"}
                </span>
              </button>

              {(keyPool?.configuredCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearAllKeys()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear All</span>
                </button>
              )}
            </div>
          </div>

          {/* Quick Add Single Key to Array (up to 10) */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="password"
              value={quickAddKey}
              onChange={(e) => setQuickAddKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddSingleKey();
                }
              }}
              autoComplete="off"
              spellCheck={false}
              disabled={(keyPool?.configuredCount ?? 0) >= 10}
              placeholder={
                (keyPool?.configuredCount ?? 0) >= 10
                  ? "Key array full (10/10) — remove a slot to add another"
                  : uiLang === "km"
                  ? "បញ្ចូល Gemini API Key ថ្មី រួចចុច Add Key (រហូតដល់ ១០)..."
                  : "Enter a Gemini API key to add to the pool (up to 10)..."
              }
              className="flex-1 rounded-lg border border-[#3B2963] bg-[#1E1436] px-3 py-2 font-mono-num text-xs text-white placeholder:text-slate-400 disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => void handleAddSingleKey()}
              disabled={
                !quickAddKey.trim() ||
                savingPool ||
                (keyPool?.configuredCount ?? 0) >= 10
              }
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-600/20 px-4 py-1.5 text-xs font-bold text-cyan-100 hover:bg-purple-600/30 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                Add Key ({keyPool?.configuredCount ?? 0}/10)
              </span>
            </button>
          </div>

          {/* Rotation Mode & Pool Counters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-400">
                {uiLang === "km" ? "របៀបដំណើរការ៖" : "Switching Mode:"}
              </span>
              <button
                type="button"
                onClick={() => void handleChangeRotationMode("round_robin")}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  (keyPool?.rotationMode || "round_robin") === "round_robin"
                    ? "border-purple-400 bg-purple-600/20 text-purple-200"
                    : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                }`}
              >
                Round-Robin + Auto-Failover
              </button>
              <button
                type="button"
                onClick={() => void handleChangeRotationMode("failover")}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  keyPool?.rotationMode === "failover"
                    ? "border-purple-400 bg-purple-600/20 text-purple-200"
                    : "border-[#3B2963] bg-[#1E1436] text-slate-300"
                }`}
              >
                Failover Only (Sticky Until Error)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono-num text-[11px] text-slate-300">
              <span>
                Configured:{" "}
                <strong className="text-white">
                  {keyPool?.configuredCount ?? 0}/10
                </strong>
              </span>
              <span>
                Healthy:{" "}
                <strong className="text-emerald-300">
                  {keyPool?.healthyCount ?? 0}
                </strong>
              </span>
              <span>
                Active Slot:{" "}
                <strong className="text-purple-300">
                  {keyPool?.activeSlot ? `#${keyPool.activeSlot}` : "Auto"}
                </strong>
              </span>
            </div>
          </div>

          {showBulkPaste && (
            <div className="rounded-xl border border-cyan-500/30 bg-[#130D24] p-3.5 space-y-2.5">
              <label className="block text-[11px] font-semibold text-purple-200">
                {uiLang === "km"
                  ? "បិទភ្ជាប់ API Key រហូតដល់ ១០ ជួរ (មួយជួរ មួយ Key)៖"
                  : "Paste up to 10 Gemini API keys (one per line or comma-separated):"}
              </label>
              <textarea
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={"AIzaSy...\nAIzaSy...\nAIzaSy..."}
                className="w-full rounded-xl border border-[#3B2963] bg-[#1E1436] p-2.5 font-mono-num text-xs text-white placeholder:text-slate-500"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkPaste(false)}
                  className="rounded-lg border border-[#3B2963] bg-[#1E1436] px-3 py-1.5 text-[11px] text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleApplyBulkPaste(true)}
                  className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Fill & Save Slots 1–10
                </button>
              </div>
            </div>
          )}

          {poolFeedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                poolFeedback.ok
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/15 text-rose-200"
              }`}
            >
              {poolFeedback.message}
            </div>
          )}

          {/* 10 Key Slot Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(
              keyPool?.slots ||
              Array.from(
                { length: 10 },
                (_, idx): ApiKeySlotPublic => ({
                  slot: idx + 1,
                  configured: false,
                  maskedKey: "",
                  label: `API Key #${idx + 1}`,
                  enabled: true,
                  status: "empty",
                  successCount: 0,
                  failureCount: 0,
                })
              )
            ).map((item) => {
              const draft = draftKeys[item.slot] || "";
              const isRevealed = Boolean(revealedSlots[item.slot]);
              const badgeStyle =
                item.status === "active"
                  ? "bg-purple-600/20 text-purple-200 border-purple-400/50"
                  : item.status === "ready"
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                  : item.status === "cooldown"
                  ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                  : item.status === "invalid"
                  ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                  : "bg-[#130D24] text-slate-400 border-[#3B2963]";

              const statusText =
                item.status === "active"
                  ? "Active"
                  : item.status === "ready"
                  ? "Ready"
                  : item.status === "cooldown"
                  ? "Cooldown"
                  : item.status === "invalid"
                  ? "Invalid"
                  : "Empty";

              return (
                <div
                  key={item.slot}
                  className={`rounded-xl border p-3 space-y-2 ${
                    item.status === "active"
                      ? "border-purple-400/60 bg-[#0F2038]"
                      : "border-[#2A1F47] bg-[#130D24]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(e) =>
                          void handleToggleSlotEnabled(
                            item.slot,
                            e.target.checked
                          )
                        }
                        className="h-3.5 w-3.5 rounded accent-cyan-400"
                      />
                      <span className="font-mono-num text-purple-300">
                        #{item.slot}
                      </span>
                      <span>API Key {item.slot}</span>
                    </label>

                    <div className="flex items-center gap-2">
                      {(item.successCount > 0 || item.failureCount > 0) && (
                        <span className="font-mono-num text-[10px] text-slate-400">
                          {item.successCount}ok / {item.failureCount}err
                        </span>
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badgeStyle}`}
                      >
                        {statusText}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type={isRevealed ? "text" : "password"}
                        value={draft}
                        onChange={(e) =>
                          setDraftKeys((prev) => ({
                            ...prev,
                            [item.slot]: e.target.value,
                          }))
                        }
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={
                          item.configured
                            ? `${item.maskedKey} (Saved — paste to replace)`
                            : `Paste Gemini API Key #${item.slot}...`
                        }
                        className="w-full rounded-lg border border-[#3B2963] bg-[#1E1436] py-1.5 pl-2.5 pr-8 font-mono-num text-xs text-white placeholder:text-slate-400"
                      />
                      {draft && (
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedSlots((prev) => ({
                              ...prev,
                              [item.slot]: !prev[item.slot],
                            }))
                          }
                          aria-label="Toggle API key visibility"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                        >
                          {isRevealed ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={
                        (!item.configured && !draft.trim()) ||
                        testingPoolSlot !== null
                      }
                      onClick={() => void handleTestPool(item.slot)}
                      title={`Test Key #${item.slot}`}
                      className="rounded-lg border border-[#3B2963] bg-[#1E1436] px-2.5 py-1.5 text-[11px] font-semibold text-purple-200 hover:border-purple-400/50 disabled:opacity-40"
                    >
                      {testingPoolSlot === item.slot ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        "Test"
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!item.configured && !draft.trim()}
                      onClick={() => void handleClearSlot(item.slot)}
                      title={`Clear Key #${item.slot}`}
                      aria-label={`Clear Key #${item.slot}`}
                      className="rounded-lg border border-[#3B2963] bg-[#1E1436] p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {item.lastError && (
                    <p className="truncate text-[10px] text-rose-300">
                      {item.lastError}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* BROWSER & RENDER NOTIFICATIONS */}
      <section className="rounded-2xl border border-[#2A1F47] bg-[#130D24] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A1F47] pb-3">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-purple-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                {uiLang === "km"
                  ? "ការជូនដំណឹងពេលបង្កើតវីដេអូរួចរាល់ ឬបរាជ័យ"
                  : "Browser Render Completion Notifications"}
              </h2>
              <p className="text-xs text-slate-400">
                {uiLang === "km"
                  ? "ជូនដំណឹងដល់អ្នកទោះបីអ្នកកំពុងមើល Tab ផ្សេងទៀតក៏ដោយ។"
                  : "Alerts you on Completed or Failed jobs even when viewing another browser or app tab."}
              </p>
            </div>
          </div>

          {notificationPermission !== "granted" &&
            notificationPermission !== "unsupported" && (
              <button
                type="button"
                onClick={onRequestNotificationPermission}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>
                  {uiLang === "km"
                    ? "អនុញ្ញាតការជូនដំណឹង Browser"
                    : "Enable Browser Alerts"}
                </span>
              </button>
            )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5 text-xs space-y-1">
            <p className="text-slate-400">Browser Permission Status</p>
            <p
              className={`font-semibold ${
                notificationPermission === "granted"
                  ? "text-emerald-300"
                  : notificationPermission === "denied"
                    ? "text-rose-300"
                    : "text-amber-300"
              }`}
            >
              {notificationPermission === "granted"
                ? "Granted (Active across background tabs)"
                : notificationPermission === "denied"
                  ? "Blocked in browser site settings (Tab title & chime still work)"
                  : notificationPermission === "unsupported"
                    ? "Web Notification API unsupported (Tab title & chime active)"
                    : "Permission not yet requested"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#2A1F47] bg-[#1E1436] p-3.5">
            <button
              type="button"
              onClick={() => onTestNotification("Completed")}
              className="rounded-lg bg-emerald-500/15 border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
            >
              Test Completed Alert
            </button>
            <button
              type="button"
              onClick={() => onTestNotification("Failed")}
              className="rounded-lg bg-rose-500/15 border border-rose-400/40 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
            >
              Test Failed Alert
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-5 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={notificationPrefs.browserPush}
              onChange={(e) =>
                onChangeNotificationPrefs({
                  ...notificationPrefs,
                  browserPush: e.target.checked,
                })
              }
              className="h-4 w-4 rounded accent-cyan-400"
            />
            <span>Web Push Notification (Desktop / Mobile Browser)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={notificationPrefs.tabTitleAlert}
              onChange={(e) =>
                onChangeNotificationPrefs({
                  ...notificationPrefs,
                  tabTitleAlert: e.target.checked,
                })
              }
              className="h-4 w-4 rounded accent-cyan-400"
            />
            <span>Background Tab Title Indicator</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={notificationPrefs.soundChime}
              onChange={(e) =>
                onChangeNotificationPrefs({
                  ...notificationPrefs,
                  soundChime: e.target.checked,
                })
              }
              className="h-4 w-4 rounded accent-cyan-400"
            />
            <span>Audio Chime on Finish</span>
          </label>
        </div>
      </section>
    </div>
  );
}
