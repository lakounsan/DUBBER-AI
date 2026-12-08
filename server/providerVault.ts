import crypto from "crypto";
import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { DATA_ROOT, ensureDirectories } from "./storage.ts";
import { hasAnyConfiguredKey, maskApiKey } from "./keyPoolService.ts";
import { testGeminiConnection } from "./aiService.ts";
import type { ExternalProviderId, ProviderConfigPublic } from "./types.ts";

const execFileAsync = promisify(execFile);

interface StoredProviderSecret {
  apiKey?: string;
  baseUrl?: string;
  region?: string;
  defaultModel?: string;
  status?: "unconfigured" | "ready" | "connected" | "error";
  lastTestedAt?: string;
  lastError?: string;
}

type VaultMap = Partial<Record<ExternalProviderId, StoredProviderSecret>>;

const VAULT_FILE = () => path.join(DATA_ROOT, "providers.vault.json");
const KEY_FILE = () => path.join(DATA_ROOT, ".vault.key");

function getEncryptionKey(): Buffer {
  ensureDirectories();
  const envSecret = process.env.PROVIDER_VAULT_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    return crypto.createHash("sha256").update(envSecret.trim()).digest();
  }
  const keyPath = KEY_FILE();
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf-8").trim();
    if (raw.length === 64) {
      return Buffer.from(raw, "hex");
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, generated.toString("hex"), {
    encoding: "utf-8",
    mode: 0o600,
  });
  return generated;
}

function encryptText(plain: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

function decryptText(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) return "";
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], "hex");
    const tag = Buffer.from(parts[1], "hex");
    const enc = Buffer.from(parts[2], "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString(
      "utf8"
    );
  } catch {
    return "";
  }
}

function loadVault(): VaultMap {
  ensureDirectories();
  const file = VAULT_FILE();
  if (!fs.existsSync(file)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf-8")) as {
      encrypted?: string;
    };
    if (!raw.encrypted) return {};
    const dec = decryptText(raw.encrypted);
    if (!dec) return {};
    return JSON.parse(dec) as VaultMap;
  } catch {
    return {};
  }
}

function saveVault(map: VaultMap) {
  ensureDirectories();
  const encrypted = encryptText(JSON.stringify(map));
  fs.writeFileSync(
    VAULT_FILE(),
    JSON.stringify({ version: 1, alg: "aes-256-gcm", encrypted }, null, 2),
    "utf-8"
  );
}

interface ProviderDefinition {
  id: ExternalProviderId;
  name: string;
  category: "llm" | "stt" | "tts" | "multi";
  defaultModel: string;
  availableModels: string[];
  envKey?: string;
  defaultBaseUrl?: string;
  localCli?: string;
}

const PROVIDER_DEFS: ProviderDefinition[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    category: "multi",
    defaultModel: "gemini-2.5-flash",
    availableModels: [
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.5-flash-preview-tts",
    ],
    envKey: "GEMINI_API_KEY",
  },
  {
    id: "openai",
    name: "OpenAI (GPT / Whisper / TTS)",
    category: "multi",
    defaultModel: "gpt-4o-mini",
    availableModels: ["gpt-4o-mini", "gpt-4o", "whisper-1", "tts-1", "tts-1-hd"],
    envKey: "OPENAI_API_KEY",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  {
    id: "deepl",
    name: "DeepL Translator API",
    category: "llm",
    defaultModel: "deepl-free",
    availableModels: ["deepl-free", "deepl-pro"],
    envKey: "DEEPL_API_KEY",
    defaultBaseUrl: "https://api-free.deepl.com/v2",
  },
  {
    id: "whisper",
    name: "Local Whisper CLI",
    category: "stt",
    defaultModel: "small",
    availableModels: ["tiny", "base", "small", "medium", "large-v3"],
    localCli: "whisper",
  },
  {
    id: "edge_tts",
    name: "Microsoft Edge TTS (Local)",
    category: "tts",
    defaultModel: "km-KH-PisethNeural",
    availableModels: [
      "km-KH-PisethNeural",
      "km-KH-SreymomNeural",
      "en-US-AndrewNeural",
      "en-US-AriaNeural",
      "zh-CN-YunxiNeural",
      "zh-CN-XiaoxiaoNeural",
      "th-TH-NiwatNeural",
      "vi-VN-NamMinhNeural",
      "ja-JP-KeitaNeural",
      "ko-KR-InJoonNeural",
    ],
    localCli: "edge-tts",
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs Voice AI",
    category: "tts",
    defaultModel: "eleven_multilingual_v2",
    availableModels: [
      "eleven_multilingual_v2",
      "eleven_turbo_v2_5",
      "eleven_monolingual_v1",
    ],
    envKey: "ELEVENLABS_API_KEY",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
  },
  {
    id: "google_tts",
    name: "Google Cloud TTS",
    category: "tts",
    defaultModel: "en-US-Neural2-D",
    availableModels: [
      "en-US-Neural2-D",
      "en-US-Neural2-F",
      "en-US-Standard-A",
      "km-KH-Standard-A",
    ],
    envKey: "GOOGLE_TTS_API_KEY",
  },
  {
    id: "azure_speech",
    name: "Azure Speech Services",
    category: "tts",
    defaultModel: "km-KH-PisethNeural",
    availableModels: [
      "km-KH-PisethNeural",
      "km-KH-SreymomNeural",
      "en-US-JennyNeural",
      "en-US-GuyNeural",
    ],
    envKey: "AZURE_SPEECH_KEY",
  },
  {
    id: "local_ai",
    name: "Local / Cloud Ollama AI",
    category: "llm",
    defaultModel: "llama3.1",
    availableModels: ["llama3.1", "qwen2.5", "mistral", "gemma2"],
    envKey: "OLLAMA_API_KEY",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
  },
];

export async function checkCliBinary(binary: string): Promise<boolean> {
  const cmd = process.platform === "win32" ? "where" : "which";
  try {
    await execFileAsync(cmd, [binary]);
    return true;
  } catch {
    return false;
  }
}

export function getProviderSecret(id: ExternalProviderId): {
  apiKey: string;
  baseUrl: string;
  region: string;
  defaultModel: string;
} {
  const vault = loadVault();
  const entry = vault[id] || {};
  const def = PROVIDER_DEFS.find((d) => d.id === id);
  const envVal = def?.envKey ? (process.env[def.envKey] || "").trim() : "";
  const apiKey =
    (entry.apiKey || "").trim() ||
    (envVal && !envVal.startsWith("MY_") ? envVal : "");
  return {
    apiKey,
    baseUrl: (entry.baseUrl || def?.defaultBaseUrl || "").trim(),
    region: (entry.region || process.env.AZURE_SPEECH_REGION || "eastus").trim(),
    defaultModel: (entry.defaultModel || def?.defaultModel || "").trim(),
  };
}

export async function listProvidersPublic(): Promise<ProviderConfigPublic[]> {
  const vault = loadVault();
  const results: ProviderConfigPublic[] = [];

  for (const def of PROVIDER_DEFS) {
    const stored = vault[def.id] || {};
    const secret = getProviderSecret(def.id);
    let installedLocally: boolean | undefined;
    if (def.localCli) {
      installedLocally = await checkCliBinary(def.localCli);
    }

    let configured = false;
    if (def.id === "gemini") {
      configured = hasAnyConfiguredKey() || Boolean(secret.apiKey);
    } else if (def.localCli) {
      configured = Boolean(installedLocally);
    } else if (def.id === "local_ai") {
      configured = Boolean(secret.baseUrl);
    } else {
      configured = Boolean(secret.apiKey);
    }

    const status =
      stored.status ||
      (configured ? "ready" : "unconfigured");

    results.push({
      id: def.id,
      name: def.name,
      category: def.category,
      configured,
      maskedKey: secret.apiKey ? maskApiKey(secret.apiKey) : "",
      baseUrl: secret.baseUrl || undefined,
      region: def.id === "azure_speech" ? secret.region : undefined,
      defaultModel: secret.defaultModel,
      availableModels: def.availableModels,
      installedLocally,
      status,
      lastTestedAt: stored.lastTestedAt,
      lastError: stored.lastError,
    });
  }
  return results;
}

export function updateProviderConfig(
  id: ExternalProviderId,
  patch: {
    apiKey?: string;
    clearKey?: boolean;
    baseUrl?: string;
    region?: string;
    defaultModel?: string;
  }
) {
  const vault = loadVault();
  const prev = vault[id] || {};
  const next: StoredProviderSecret = { ...prev };
  if (patch.clearKey) {
    delete next.apiKey;
    next.status = "unconfigured";
  } else if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
    next.apiKey = patch.apiKey.trim();
    next.status = "ready";
    delete next.lastError;
  }
  if (typeof patch.baseUrl === "string") {
    next.baseUrl = patch.baseUrl.trim();
  }
  if (typeof patch.region === "string") {
    next.region = patch.region.trim();
  }
  if (typeof patch.defaultModel === "string" && patch.defaultModel.trim()) {
    next.defaultModel = patch.defaultModel.trim();
  }
  vault[id] = next;
  saveVault(vault);
}

export async function testProviderConnection(
  id: ExternalProviderId
): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
  const start = Date.now();
  const vault = loadVault();
  const secret = getProviderSecret(id);

  const recordResult = (ok: boolean, message: string) => {
    vault[id] = {
      ...(vault[id] || {}),
      status: ok ? "connected" : "error",
      lastTestedAt: new Date().toISOString(),
      lastError: ok ? undefined : message,
    };
    saveVault(vault);
    return { ok, message, latencyMs: Date.now() - start };
  };

  try {
    if (id === "gemini") {
      const res = await testGeminiConnection();
      return recordResult(res.ok, res.message);
    }

    if (id === "whisper") {
      const found = await checkCliBinary("whisper");
      return recordResult(
        found,
        found
          ? "Local Whisper CLI is installed and ready."
          : "Whisper CLI not found in PATH."
      );
    }

    if (id === "edge_tts") {
      const found = await checkCliBinary("edge-tts");
      if (!found) {
        return recordResult(false, "edge-tts CLI not found in PATH.");
      }
      const { stdout } = await execFileAsync("edge-tts", ["--version"]);
      return recordResult(
        true,
        `Edge TTS CLI operational (${stdout.trim() || "installed"}).`
      );
    }

    if (id === "openai") {
      if (!secret.apiKey) {
        return recordResult(false, "OpenAI API key is not configured.");
      }
      const base = secret.baseUrl || "https://api.openai.com/v1";
      const resp = await fetch(`${base.replace(/\/$/, "")}/models`, {
        headers: { Authorization: `Bearer ${secret.apiKey}` },
      });
      if (!resp.ok) {
        return recordResult(false, `OpenAI returned HTTP ${resp.status}.`);
      }
      return recordResult(true, "Connected to OpenAI API successfully.");
    }

    if (id === "deepl") {
      if (!secret.apiKey) {
        return recordResult(false, "DeepL API key is not configured.");
      }
      const base = secret.apiKey.endsWith(":fx")
        ? "https://api-free.deepl.com/v2"
        : "https://api.deepl.com/v2";
      const resp = await fetch(`${base}/usage`, {
        headers: { Authorization: `DeepL-Auth-Key ${secret.apiKey}` },
      });
      if (!resp.ok) {
        return recordResult(false, `DeepL returned HTTP ${resp.status}.`);
      }
      const usage = (await resp.json()) as {
        character_count?: number;
        character_limit?: number;
      };
      return recordResult(
        true,
        `Connected to DeepL (${usage.character_count ?? 0}/${usage.character_limit ?? 0} chars used).`
      );
    }

    if (id === "elevenlabs") {
      if (!secret.apiKey) {
        return recordResult(false, "ElevenLabs API key is not configured.");
      }
      const resp = await fetch("https://api.elevenlabs.io/v1/voices", {
        headers: { "xi-api-key": secret.apiKey },
      });
      if (!resp.ok) {
        return recordResult(false, `ElevenLabs returned HTTP ${resp.status}.`);
      }
      const data = (await resp.json()) as { voices?: unknown[] };
      return recordResult(
        true,
        `Connected to ElevenLabs (${data.voices?.length || 0} voices available).`
      );
    }

    if (id === "google_tts") {
      if (!secret.apiKey) {
        return recordResult(false, "Google Cloud TTS API key is not configured.");
      }
      const resp = await fetch(
        `https://texttospeech.googleapis.com/v1/voices?key=${encodeURIComponent(
          secret.apiKey
        )}`
      );
      if (!resp.ok) {
        return recordResult(
          false,
          `Google Cloud TTS returned HTTP ${resp.status}.`
        );
      }
      return recordResult(true, "Connected to Google Cloud TTS API.");
    }

    if (id === "azure_speech") {
      if (!secret.apiKey) {
        return recordResult(false, "Azure Speech key is not configured.");
      }
      const region = secret.region || "eastus";
      const resp = await fetch(
        `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
        {
          headers: { "Ocp-Apim-Subscription-Key": secret.apiKey },
        }
      );
      if (!resp.ok) {
        return recordResult(false, `Azure Speech returned HTTP ${resp.status}.`);
      }
      return recordResult(
        true,
        `Connected to Azure Speech (${region}) successfully.`
      );
    }

    if (id === "local_ai") {
      const base = secret.baseUrl || "http://127.0.0.1:11434/v1";
      const headers: Record<string, string> = {};
      if (secret.apiKey) headers.Authorization = `Bearer ${secret.apiKey}`;
      const resp = await fetch(`${base.replace(/\/$/, "")}/models`, {
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (!resp.ok) {
        return recordResult(false, `Local AI server returned HTTP ${resp.status}.`);
      }
      return recordResult(true, `Connected to Local AI at ${base}.`);
    }

    return recordResult(false, `Unknown provider: ${id}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return recordResult(false, msg);
  }
}
