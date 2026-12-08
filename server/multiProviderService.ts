import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import {
  generateSpeechWavBuffer,
  transcribeAudioFile,
  translateSubtitleSegments,
} from "./aiService.ts";
import {
  buildGlossaryPromptSection,
  upsertTranslationMemory,
} from "./glossaryService.ts";
import { checkCliBinary, getProviderSecret } from "./providerVault.ts";
import type { EngineSettings, ExternalProviderId, SubtitleSegment } from "./types.ts";

const execFileAsync = promisify(execFile);

/**
 * Local Whisper CLI transcription (uses installed `whisper` executable).
 */
export async function transcribeWithLocalWhisper(params: {
  audioPath: string;
  model?: string;
  language?: string;
}): Promise<{ detectedLanguage: string; segments: SubtitleSegment[] }> {
  const installed = await checkCliBinary("whisper");
  if (!installed) {
    throw new Error("Local Whisper CLI is not installed in PATH.");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "whisper_out_"));
  try {
    const args = [
      params.audioPath,
      "--model",
      params.model || "small",
      "--output_format",
      "json",
      "--output_dir",
      tmpDir,
    ];
    if (params.language && params.language !== "auto") {
      args.push("--language", params.language);
    }

    await execFileAsync("whisper", args, { maxBuffer: 25 * 1024 * 1024 });

    const baseName = path.basename(
      params.audioPath,
      path.extname(params.audioPath)
    );
    const jsonFile = path.join(tmpDir, `${baseName}.json`);
    if (!fs.existsSync(jsonFile)) {
      throw new Error("Whisper finished without producing a JSON transcript.");
    }

    const parsed = JSON.parse(fs.readFileSync(jsonFile, "utf-8")) as {
      language?: string;
      segments?: Array<{ start: number; end: number; text: string }>;
    };

    const segments: SubtitleSegment[] = (parsed.segments || []).map((s, i) => ({
      id: `seg_${i + 1}`,
      startSec: Number(s.start || 0),
      endSec: Math.max(Number(s.end || 0), Number(s.start || 0) + 0.5),
      speaker: "Speaker 1",
      originalText: (s.text || "").trim(),
      translatedText: "",
    }));

    return {
      detectedLanguage: parsed.language || "auto",
      segments,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * OpenAI Whisper API transcription (requires configured OpenAI API key).
 */
export async function transcribeWithOpenAI(params: {
  audioPath: string;
  model?: string;
}): Promise<{ detectedLanguage: string; segments: SubtitleSegment[] }> {
  const secret = getProviderSecret("openai");
  if (!secret.apiKey) {
    throw new Error("OpenAI API key is not configured.");
  }
  const base = (secret.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
  const audioBuf = fs.readFileSync(params.audioPath);
  const form = new FormData();
  form.append(
    "file",
    new Blob([audioBuf], { type: "audio/mpeg" }),
    path.basename(params.audioPath)
  );
  form.append("model", params.model || "whisper-1");
  form.append("response_format", "verbose_json");

  const resp = await fetch(`${base}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret.apiKey}` },
    body: form,
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`OpenAI Whisper failed (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as {
    language?: string;
    segments?: Array<{ start: number; end: number; text: string }>;
  };

  return {
    detectedLanguage: data.language || "auto",
    segments: (data.segments || []).map((s, i) => ({
      id: `seg_${i + 1}`,
      startSec: Number(s.start || 0),
      endSec: Math.max(Number(s.end || 0), Number(s.start || 0) + 0.5),
      speaker: "Speaker 1",
      originalText: (s.text || "").trim(),
      translatedText: "",
    })),
  };
}

/**
 * Unified Transcription dispatcher across Gemini, Local Whisper, and OpenAI Whisper.
 */
export async function transcribeWithSelectedProvider(params: {
  provider: ExternalProviderId;
  audioPath: string;
  durationSec: number;
  settings?: Partial<EngineSettings>;
  targetLanguage?: string;
}): Promise<{ detectedLanguage: string; segments: SubtitleSegment[] }> {
  if (params.provider === "whisper") {
    const secret = getProviderSecret("whisper");
    return transcribeWithLocalWhisper({
      audioPath: params.audioPath,
      model: secret.defaultModel || "small",
    });
  }
  if (params.provider === "openai") {
    return transcribeWithOpenAI({ audioPath: params.audioPath });
  }
  return transcribeAudioFile({
    audioPath: params.audioPath,
    durationSec: params.durationSec,
    settings: {
      ...(params.settings || {}),
      ...(params.targetLanguage ? { targetLanguage: params.targetLanguage } : {}),
    },
  });
}

/**
 * OpenAI or Local AI (Ollama/LM Studio) chat-completions translation with Glossary + TM.
 */
async function translateWithOpenAICompatible(params: {
  provider: "openai" | "local_ai";
  segments: SubtitleSegment[];
  targetLanguage: string;
  mode: string;
}): Promise<SubtitleSegment[]> {
  const secret = getProviderSecret(params.provider);
  if (params.provider === "openai" && !secret.apiKey) {
    throw new Error("OpenAI API key is not configured.");
  }
  const base = (
    secret.baseUrl ||
    (params.provider === "openai"
      ? "https://api.openai.com/v1"
      : "http://127.0.0.1:11434/v1")
  ).replace(/\/$/, "");
  const model = secret.defaultModel || (params.provider === "openai" ? "gpt-4o-mini" : "llama3.1");
  const glossaryBlock = buildGlossaryPromptSection(params.targetLanguage);

  const payloadLines = params.segments.map((s) => ({
    id: s.id,
    speaker: s.speaker,
    text: s.originalText,
  }));

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secret.apiKey) {
    headers.Authorization = `Bearer ${secret.apiKey}`;
  }

  const resp = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are an expert subtitle translator. Translate every segment into ${params.targetLanguage} using style "${params.mode}". Preserve timing alignment and speaker tone.${glossaryBlock}\nReturn strict JSON: {"translations":[{"id":"...","translatedText":"..."}]}`,
        },
        {
          role: "user",
          content: JSON.stringify(payloadLines),
        },
      ],
    }),
  });

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`${params.provider} translation failed (${resp.status}): ${txt.slice(0, 200)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content || "{}";
  const parsed = JSON.parse(content) as {
    translations?: Array<{ id: string; translatedText: string }>;
  };
  const map = new Map<string, string>();
  for (const item of parsed.translations || []) {
    map.set(item.id, item.translatedText);
  }

  const updated = params.segments.map((seg) => ({
    ...seg,
    translatedText: map.get(seg.id) || seg.translatedText || seg.originalText,
  }));

  upsertTranslationMemory(
    updated.map((s) => ({
      sourceText: s.originalText,
      translatedText: s.translatedText,
      sourceLang: "auto",
      targetLang: params.targetLanguage,
    }))
  );

  return updated;
}

/**
 * DeepL API batch subtitle translation.
 */
async function translateWithDeepL(params: {
  segments: SubtitleSegment[];
  targetLanguage: string;
}): Promise<SubtitleSegment[]> {
  const secret = getProviderSecret("deepl");
  if (!secret.apiKey) throw new Error("DeepL API key is not configured.");
  const base = secret.apiKey.endsWith(":fx")
    ? "https://api-free.deepl.com/v2"
    : "https://api.deepl.com/v2";

  const langMap: Record<string, string> = {
    english: "EN-US",
    en: "EN-US",
    chinese: "ZH",
    zh: "ZH",
    japanese: "JA",
    ja: "JA",
    korean: "KO",
    ko: "KO",
    french: "FR",
    fr: "FR",
    german: "DE",
    de: "DE",
    spanish: "ES",
    es: "ES",
    thai: "TH",
    th: "TH",
    vietnamese: "VI",
    vi: "VI",
    indonesian: "ID",
    id: "ID",
  };
  const targetLang =
    langMap[params.targetLanguage.toLowerCase()] ||
    params.targetLanguage.toUpperCase().slice(0, 2);

  const resp = await fetch(`${base}/translate`, {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${secret.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: params.segments.map((s) => s.originalText),
      target_lang: targetLang,
    }),
  });
  if (!resp.ok) {
    throw new Error(
      `DeepL translation failed (${resp.status}): ${(await resp.text()).slice(0, 180)}`
    );
  }
  const data = (await resp.json()) as {
    translations?: Array<{ text: string }>;
  };
  const updated = params.segments.map((seg, i) => ({
    ...seg,
    translatedText: data.translations?.[i]?.text || seg.originalText,
  }));
  upsertTranslationMemory(
    updated.map((s) => ({
      sourceText: s.originalText,
      translatedText: s.translatedText,
      sourceLang: "auto",
      targetLang: params.targetLanguage,
    }))
  );
  return updated;
}

/**
 * Unified Translation dispatcher.
 */
export async function translateWithSelectedProvider(params: {
  provider: ExternalProviderId;
  segments: SubtitleSegment[];
  targetLanguage: string;
  mode?: string;
  settings?: Partial<EngineSettings>;
}): Promise<SubtitleSegment[]> {
  if (params.provider === "deepl") {
    return translateWithDeepL({
      segments: params.segments,
      targetLanguage: params.targetLanguage,
    });
  }
  if (params.provider === "openai" || params.provider === "local_ai") {
    return translateWithOpenAICompatible({
      provider: params.provider,
      segments: params.segments,
      targetLanguage: params.targetLanguage,
      mode: params.mode || params.settings?.translationMode || "natural",
    });
  }
  const translated = await translateSubtitleSegments({
    segments: params.segments,
    targetLanguage: params.targetLanguage,
    settings: params.settings || {},
  });
  upsertTranslationMemory(
    translated.segments.map((s) => ({
      sourceText: s.originalText,
      translatedText: s.translatedText,
      sourceLang: "auto",
      targetLang: params.targetLanguage,
    }))
  );
  return translated.segments;
}

/**
 * Convert MP3 buffer to PCM WAV buffer using FFmpeg.
 */
async function convertAudioBufferToWav(
  inputBuffer: Buffer,
  ext = ".mp3"
): Promise<Buffer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tts_conv_"));
  const inFile = path.join(tmpDir, `in${ext}`);
  const outFile = path.join(tmpDir, "out.wav");
  try {
    fs.writeFileSync(inFile, inputBuffer);
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      inFile,
      "-ar",
      "24000",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      outFile,
    ]);
    return fs.readFileSync(outFile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Synthesize speech using Microsoft Edge TTS CLI (installed locally).
 */
async function synthesizeEdgeTts(params: {
  text: string;
  voice?: string;
  speed?: number;
  pitch?: string;
}): Promise<Buffer> {
  const installed = await checkCliBinary("edge-tts");
  if (!installed) {
    throw new Error("edge-tts CLI is not installed in PATH.");
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "edge_tts_"));
  const mp3Path = path.join(tmpDir, "speech.mp3");
  try {
    const ratePct = Math.round(((params.speed || 1.0) - 1.0) * 100);
    const rateArg = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
    const voice = params.voice || "km-KH-PisethNeural";
    const args = [
      "--voice",
      voice,
      `--rate=${rateArg}`,
      "--text",
      params.text,
      "--write-media",
      mp3Path,
    ];
    if (params.pitch && params.pitch !== "+0Hz") {
      args.push(`--pitch=${params.pitch}`);
    }
    await execFileAsync("edge-tts", args, { maxBuffer: 10 * 1024 * 1024 });
    const mp3Buf = fs.readFileSync(mp3Path);
    return await convertAudioBufferToWav(mp3Buf, ".mp3");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Unified Multi-Provider TTS dispatcher.
 */
export async function synthesizeWithSelectedProvider(params: {
  provider: ExternalProviderId;
  text: string;
  voiceName?: string;
  speed?: number;
  pitch?: string;
  styleInstruction?: string;
  voiceCloneConsent?: boolean;
}): Promise<Buffer> {
  const provider = params.provider || "gemini";

  if (provider === "edge_tts") {
    return synthesizeEdgeTts({
      text: params.text,
      voice: params.voiceName || getProviderSecret("edge_tts").defaultModel,
      speed: params.speed,
      pitch: params.pitch,
    });
  }

  if (provider === "openai") {
    const secret = getProviderSecret("openai");
    if (!secret.apiKey) throw new Error("OpenAI API key is not configured.");
    const base = (secret.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
    const resp = await fetch(`${base}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "tts-1",
        voice: params.voiceName || "alloy",
        input: params.text,
        speed: Math.min(4.0, Math.max(0.25, params.speed || 1.0)),
        response_format: "wav",
      }),
    });
    if (!resp.ok) {
      throw new Error(`OpenAI TTS failed (${resp.status}): ${(await resp.text()).slice(0, 180)}`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  if (provider === "elevenlabs") {
    const secret = getProviderSecret("elevenlabs");
    if (!secret.apiKey) throw new Error("ElevenLabs API key is not configured.");
    const voiceId = params.voiceName || "21m00Tcm4TlvDq8ikWAM";
    const resp = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": secret.apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: params.text,
          model_id: secret.defaultModel || "eleven_multilingual_v2",
        }),
      }
    );
    if (!resp.ok) {
      throw new Error(`ElevenLabs TTS failed (${resp.status}): ${(await resp.text()).slice(0, 180)}`);
    }
    return convertAudioBufferToWav(Buffer.from(await resp.arrayBuffer()), ".mp3");
  }

  if (provider === "google_tts") {
    const secret = getProviderSecret("google_tts");
    if (!secret.apiKey) throw new Error("Google Cloud TTS API key is not configured.");
    const voiceName = params.voiceName || secret.defaultModel || "en-US-Neural2-D";
    const langCode = voiceName.split("-").slice(0, 2).join("-") || "en-US";
    const resp = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(secret.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text: params.text },
          voice: { languageCode: langCode, name: voiceName },
          audioConfig: {
            audioEncoding: "LINEAR16",
            speakingRate: Math.min(4.0, Math.max(0.25, params.speed || 1.0)),
          },
        }),
      }
    );
    if (!resp.ok) {
      throw new Error(`Google Cloud TTS failed (${resp.status}): ${(await resp.text()).slice(0, 180)}`);
    }
    const data = (await resp.json()) as { audioContent?: string };
    if (!data.audioContent) throw new Error("Google Cloud TTS returned empty audio.");
    return Buffer.from(data.audioContent, "base64");
  }

  if (provider === "azure_speech") {
    const secret = getProviderSecret("azure_speech");
    if (!secret.apiKey) throw new Error("Azure Speech API key is not configured.");
    const region = secret.region || "eastus";
    const voiceName = params.voiceName || secret.defaultModel || "km-KH-PisethNeural";
    const langCode = voiceName.split("-").slice(0, 2).join("-") || "en-US";
    const escaped = params.text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const ssml = `<speak version='1.0' xml:lang='${langCode}'><voice xml:lang='${langCode}' name='${voiceName}'>${escaped}</voice></speak>`;
    const resp = await fetch(
      `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": secret.apiKey,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
        },
        body: ssml,
      }
    );
    if (!resp.ok) {
      throw new Error(`Azure Speech TTS failed (${resp.status}): ${(await resp.text()).slice(0, 180)}`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  // Default: existing Gemini TTS engine
  return generateSpeechWavBuffer({
    text: params.text,
    voiceName: params.voiceName || "Kore",
    style: params.styleInstruction || "Clear, natural narrator voice",
  });
}
