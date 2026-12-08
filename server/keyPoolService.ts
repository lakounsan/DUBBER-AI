import type { ApiKeySlotPublic, KeyPoolState, KeyRotationMode } from "./types.ts";

interface ApiKeySlotInternal {
  slot: number; // 1..10
  apiKey: string;
  label: string;
  enabled: boolean;
  status: "empty" | "ready" | "active" | "cooldown" | "invalid";
  cooldownUntil?: number;
  successCount: number;
  failureCount: number;
  lastUsedAt?: string;
  lastError?: string;
}

const MAX_SLOTS = 10;
const COOLDOWN_MS = 60_000;

const slots: ApiKeySlotInternal[] = Array.from({ length: MAX_SLOTS }, (_, idx) => ({
  slot: idx + 1,
  apiKey: "",
  label: `API Key #${idx + 1}`,
  enabled: true,
  status: "empty",
  successCount: 0,
  failureCount: 0,
}));

let rotationMode: KeyRotationMode = "round_robin";
let roundRobinCursor = 0;
let activeSlot: number | null = null;

// Seed optional GEMINI_API_KEYS from server environment (comma, semicolon, or newline separated)
(function seedFromEnv() {
  const raw = process.env.GEMINI_API_KEYS || "";
  if (!raw.trim()) return;
  const parsed = raw
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter(Boolean)
    .slice(0, MAX_SLOTS);
  parsed.forEach((key, idx) => {
    slots[idx].apiKey = key;
    slots[idx].status = "ready";
    slots[idx].enabled = true;
  });
})();

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••" + trimmed.slice(-2);
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function sanitizeKeyError(message: string): string {
  return message
    .replace(/AIza[A-Za-z0-9_-]{8,}/g, "[REDACTED_KEY]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED_KEY]")
    .slice(0, 220);
}

function refreshCooldowns(now = Date.now()) {
  for (const s of slots) {
    if (!s.apiKey) {
      s.status = "empty";
      s.cooldownUntil = undefined;
      continue;
    }
    if (s.status === "cooldown" && s.cooldownUntil && now >= s.cooldownUntil) {
      s.status = "ready";
      s.cooldownUntil = undefined;
    }
  }
}

export function getKeyPoolState(): KeyPoolState {
  refreshCooldowns();
  const publicSlots: ApiKeySlotPublic[] = slots.map((s) => ({
    slot: s.slot,
    configured: Boolean(s.apiKey),
    maskedKey: s.apiKey ? maskApiKey(s.apiKey) : "",
    label: s.label,
    enabled: s.enabled,
    status: s.apiKey ? s.status : "empty",
    cooldownUntil: s.cooldownUntil,
    successCount: s.successCount,
    failureCount: s.failureCount,
    lastUsedAt: s.lastUsedAt,
    lastError: s.lastError,
  }));

  const configuredCount = publicSlots.filter((s) => s.configured).length;
  const healthyCount = publicSlots.filter(
    (s) =>
      s.configured &&
      s.enabled &&
      (s.status === "ready" || s.status === "active")
  ).length;

  return {
    rotationMode,
    activeSlot,
    envFallbackConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    configuredCount,
    healthyCount,
    slots: publicSlots,
  };
}

export function updateKeyPoolConfig(input: {
  rotationMode?: KeyRotationMode;
  apiKeys?: string[];
  slots?: Array<{
    slot: number;
    apiKey?: string;
    label?: string;
    enabled?: boolean;
    clear?: boolean;
  }>;
}): KeyPoolState {
  if (
    input.rotationMode === "round_robin" ||
    input.rotationMode === "failover"
  ) {
    rotationMode = input.rotationMode;
  }

  if (Array.isArray(input.apiKeys)) {
    const incoming = input.apiKeys.slice(0, MAX_SLOTS);
    for (let idx = 0; idx < incoming.length; idx++) {
      const val = incoming[idx];
      if (typeof val !== "string") continue;
      const trimmed = val.trim();
      if (trimmed) {
        slots[idx].apiKey = trimmed;
        slots[idx].status = "ready";
        slots[idx].enabled = true;
        slots[idx].cooldownUntil = undefined;
        slots[idx].lastError = undefined;
      }
    }
  }

  if (Array.isArray(input.slots)) {
    for (const item of input.slots) {
      const idx = Number(item.slot) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= MAX_SLOTS) continue;
      const target = slots[idx];

      if (typeof item.label === "string" && item.label.trim()) {
        target.label = item.label.trim().slice(0, 40);
      }
      if (typeof item.enabled === "boolean") {
        target.enabled = item.enabled;
      }

      if (item.clear) {
        target.apiKey = "";
        target.status = "empty";
        target.cooldownUntil = undefined;
        target.lastError = undefined;
        target.successCount = 0;
        target.failureCount = 0;
        if (activeSlot === target.slot) activeSlot = null;
        continue;
      }

      if (typeof item.apiKey === "string") {
        const trimmed = item.apiKey.trim();
        if (trimmed) {
          target.apiKey = trimmed;
          target.status = "ready";
          target.enabled = true;
          target.cooldownUntil = undefined;
          target.lastError = undefined;
        }
      }
    }
  }

  return getKeyPoolState();
}

export function clearKeySlot(slotNumber: number): KeyPoolState {
  return updateKeyPoolConfig({
    slots: [{ slot: slotNumber, clear: true }],
  });
}

export function clearAllKeySlots(): KeyPoolState {
  return updateKeyPoolConfig({
    slots: Array.from({ length: MAX_SLOTS }, (_, idx) => ({
      slot: idx + 1,
      clear: true,
    })),
  });
}

export interface KeyCandidate {
  slot: number | "env";
  label: string;
  apiKey: string;
}

/**
 * Returns an ordered list of candidate keys for the next AI call.
 * - In "round_robin" mode, advances the starting cursor on every request
 *   so requests rotate evenly across healthy slots, while keeping remaining
 *   healthy slots queued immediately behind for automatic failover.
 * - In "failover" mode, starts from the current healthy active cursor and
 *   switches to subsequent slots if the active key fails.
 * - Appends process.env.GEMINI_API_KEY at the end if configured and not
 *   already present in the 10-slot pool.
 */
export function getOrderedKeyCandidates(): KeyCandidate[] {
  refreshCooldowns();

  const healthyIndexes: number[] = [];
  const cooldownIndexes: number[] = [];

  for (let i = 0; i < MAX_SLOTS; i++) {
    const s = slots[i];
    if (!s.apiKey || !s.enabled) continue;
    if (s.status === "ready" || s.status === "active") {
      healthyIndexes.push(i);
    } else if (s.status === "cooldown") {
      cooldownIndexes.push(i);
    }
  }

  // Sort cooldown slots by earliest expiry so if all keys are rate-limited we still try the oldest cooldown
  cooldownIndexes.sort(
    (a, b) => (slots[a].cooldownUntil || 0) - (slots[b].cooldownUntil || 0)
  );

  const orderedIndexes: number[] = [];
  if (healthyIndexes.length > 0) {
    // Pick starting index at or after roundRobinCursor
    let startPos = healthyIndexes.findIndex((idx) => idx >= roundRobinCursor);
    if (startPos === -1) startPos = 0;

    for (let k = 0; k < healthyIndexes.length; k++) {
      orderedIndexes.push(healthyIndexes[(startPos + k) % healthyIndexes.length]);
    }

    if (rotationMode === "round_robin") {
      const usedFirstIdx = orderedIndexes[0];
      roundRobinCursor = (usedFirstIdx + 1) % MAX_SLOTS;
    }
  }

  for (const idx of cooldownIndexes) {
    orderedIndexes.push(idx);
  }

  const candidates: KeyCandidate[] = orderedIndexes.map((idx) => ({
    slot: slots[idx].slot,
    label: slots[idx].label,
    apiKey: slots[idx].apiKey,
  }));

  const envKey = process.env.GEMINI_API_KEY?.trim();
  if (envKey && !candidates.some((c) => c.apiKey === envKey)) {
    candidates.push({
      slot: "env",
      label: "Server Secret (GEMINI_API_KEY)",
      apiKey: envKey,
    });
  }

  return candidates;
}

export function getSingleSlotCandidate(slotNumber: number): KeyCandidate | null {
  refreshCooldowns();
  const s = slots[slotNumber - 1];
  if (!s || !s.apiKey) return null;
  return {
    slot: s.slot,
    label: s.label,
    apiKey: s.apiKey,
  };
}

export function markKeySuccess(slot: number | "env") {
  if (slot === "env") return;
  const s = slots[slot - 1];
  if (!s || !s.apiKey) return;

  for (const item of slots) {
    if (item.status === "active") {
      item.status = "ready";
    }
  }

  s.status = "active";
  s.successCount += 1;
  s.cooldownUntil = undefined;
  s.lastError = undefined;
  s.lastUsedAt = new Date().toISOString();
  activeSlot = s.slot;

  if (rotationMode === "failover") {
    roundRobinCursor = s.slot - 1;
  }
}

export function markKeyFailure(
  slot: number | "env",
  kind: "invalid" | "cooldown" | "transient",
  errorMessage: string
) {
  if (slot === "env") return;
  const s = slots[slot - 1];
  if (!s || !s.apiKey) return;

  s.failureCount += 1;
  s.lastUsedAt = new Date().toISOString();
  s.lastError = sanitizeKeyError(errorMessage);

  if (kind === "invalid") {
    s.status = "invalid";
    s.cooldownUntil = undefined;
  } else if (kind === "cooldown") {
    s.status = "cooldown";
    s.cooldownUntil = Date.now() + COOLDOWN_MS;
  } else {
    s.status = "cooldown";
    s.cooldownUntil = Date.now() + 15_000;
  }

  if (activeSlot === s.slot) {
    activeSlot = null;
  }

  // Advance cursor past failed slot so failover mode moves immediately to the next slot
  roundRobinCursor = s.slot % MAX_SLOTS;
}

export function hasAnyConfiguredKey(): boolean {
  return (
    slots.some((s) => Boolean(s.apiKey && s.enabled)) ||
    Boolean(process.env.GEMINI_API_KEY?.trim())
  );
}
