export type NavTab =
  | "home"
  | "projects"
  | "queue"
  | "studio"
  | "separation"
  | "mixer"
  | "providers"
  | "history"
  | "settings";

export type StudioSubTab =
  | "translate"
  | "recap"
  | "voice"
  | "subtitles"
  | "render";

export type UiLang = "km" | "en";

export type ProcessingStatus =
  | "Waiting"
  | "Extracting Audio"
  | "Transcribing"
  | "Translating"
  | "Generating Voice"
  | "Synchronizing"
  | "Rendering"
  | "Completed"
  | "Failed"
  | "Cancelled";

export interface SubtitleSegment {
  id: string;
  startSec: number;
  endSec: number;
  speaker: string;
  originalText: string;
  translatedText: string;
  uncertainSpeaker?: boolean;
}

export type RenderingProfile = "balanced_cpu" | "speed_gpu" | "high_quality_cpu";

export interface EngineSettings {
  renderingProfile: RenderingProfile;
  translatorProvider: "gemini-hq" | "gemini-fast" | "custom";
  autoSwitchModel: boolean;
  geminiModel: string;
  qualityMode: "lite" | "standard" | "high";
  whisperMode: "fast" | "accurate" | "rescue";
  whisperDiagnostics: "off" | "basic" | "detailed";
  translationMode: "direct" | "natural" | "condense" | "context" | "recap";
  targetLanguage: string;
  ttsVoiceGender: "male" | "female" | "auto" | "custom";
  speakerDiarization: boolean;
  speakingSpeed: number;
  timingSync: "auto" | "match_subtitle" | "manual";
  fixRushedLines: boolean;
  recapFlowMode: "recap_only" | "full_dialogue" | "mixed";
  audioOffsetMs: number;
  stemSeparator: "all" | "vocals" | "music" | "drums" | "bass";
  mergeSegments: boolean;
  separateMode: "cpu" | "gpu" | "cloud";
  gpuHardwareAcceleration: boolean;
}

export interface SubtitleStyle {
  fontName: string;
  fontSize: number;
  fontColor: string;
  outlineSize: number;
  shadowSize: number;
  position: "bottom" | "middle" | "top";
  alignment: "center" | "left" | "right";
}

export interface RenderOptions {
  resolution: "original" | "480p" | "720p" | "1080p" | "4k";
  aspectRatio: "original" | "16:9" | "9:16" | "1:1";
  audioMode: "replace" | "mix" | "keep_original";
  voiceVolume: number;
  musicVolume: number;
  burnSubtitles: boolean;
  codec: "h264" | "h265";
  container?: "mp4" | "mkv";
}

export type AudioTrackKind =
  | "original"
  | "dialogue"
  | "music"
  | "dubbed"
  | "narration"
  | "sfx";

export interface AudioMixTrack {
  id: string;
  name: string;
  kind: AudioTrackKind;
  file?: string;
  volume: number;
  muted: boolean;
  offsetSec: number;
  trimStartSec: number;
  trimEndSec?: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface SceneFrame {
  id: string;
  timestampSec: number;
  frameFile: string;
  caption?: string;
}

export interface ExportFileRecord {
  id: string;
  filename: string;
  format: "mp4" | "mkv" | "wav" | "mp3" | "srt" | "vtt" | "ass" | "txt" | "json";
  resolution?: string;
  sizeBytes?: number;
  createdAt: string;
}

export type ExternalProviderId =
  | "gemini"
  | "openai"
  | "deepl"
  | "whisper"
  | "elevenlabs"
  | "google_tts"
  | "azure_speech"
  | "edge_tts"
  | "local_ai";

export interface ProviderConfigPublic {
  id: ExternalProviderId;
  name: string;
  category: "llm" | "stt" | "tts" | "multi";
  configured: boolean;
  maskedKey: string;
  baseUrl?: string;
  region?: string;
  defaultModel: string;
  availableModels: string[];
  installedLocally?: boolean;
  status: "unconfigured" | "ready" | "connected" | "error";
  lastTestedAt?: string;
  lastError?: string;
}

export interface GlossaryEntry {
  id: string;
  source: string;
  target: string;
  sourceLang?: string;
  targetLang?: string;
  notes?: string;
  createdAt: string;
}

export interface TranslationMemoryEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  updatedAt: string;
}

export interface BackgroundJobRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  type:
    | "process"
    | "audio_extract"
    | "transcribe"
    | "translate"
    | "tts"
    | "separate"
    | "mix"
    | "recap"
    | "render";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;
  message: string;
  logs: string[];
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface StoryRecapData {
  title: string;
  genre: string;
  style: string;
  length: string;
  characters: Array<{ name: string; role: string; description: string }>;
  paragraphs: Array<{ id: string; heading: string; text: string }>;
  moralOrTakeaway: string;
  fullScript: string;
}

export interface ProjectRecord {
  id: string;
  folderName: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  sourceLanguage: string;
  targetLanguage: string;
  status: ProcessingStatus;
  progress: number;
  errorMessage?: string;
  videoMeta?: {
    originalFilename: string;
    fileSizeBytes: number;
    durationSec: number;
    width: number;
    height: number;
    resolutionLabel: string;
    hasAudio: boolean;
  };
  files: {
    originalVideo?: string;
    thumbnail?: string;
    extractedAudio?: string;
    khmerVoice?: string;
    subtitlesSrt?: string;
    dubbedVideo?: string;
    recapVideo?: string;
    recapScript?: string;
    vocalsStem?: string;
    instrumentalStem?: string;
    mixedAudio?: string;
  };
  speakerVoices: Record<string, string>;
  segments: SubtitleSegment[];
  recap?: StoryRecapData;
  scenes?: SceneFrame[];
  audioMixTracks?: AudioMixTrack[];
  exportHistory?: ExportFileRecord[];
  subtitleStyle: SubtitleStyle;
  renderOptions: RenderOptions;
}

export type KeyRotationMode = "round_robin" | "failover";

export interface ApiKeySlotPublic {
  slot: number;
  configured: boolean;
  maskedKey: string;
  label: string;
  enabled: boolean;
  status: "empty" | "ready" | "active" | "cooldown" | "invalid";
  cooldownUntil?: number;
  successCount: number;
  failureCount: number;
  lastUsedAt?: string;
  lastError?: string;
}

export interface KeyPoolState {
  rotationMode: KeyRotationMode;
  activeSlot: number | null;
  envFallbackConfigured: boolean;
  configuredCount: number;
  healthyCount: number;
  slots: ApiKeySlotPublic[];
}

export interface ProviderStatus {
  geminiConfigured: boolean;
  geminiKeysCount?: number;
  healthyKeysCount?: number;
  ffmpeg: boolean;
  ffprobe: boolean;
  storage: {
    projectCount: number;
    totalBytes: number;
    outputRoot: string;
  };
  ttsProviders: Array<{
    id: string;
    name: string;
    khmerSupported: boolean;
    voices: string[];
    status: string;
  }>;
}

export interface NotificationPreferences {
  browserPush: boolean;
  soundChime: boolean;
  tabTitleAlert: boolean;
}

export interface JobToast {
  id: string;
  projectId: string;
  title: string;
  status: "Completed" | "Failed";
  message: string;
  downloadFile?: string;
  createdAt: string;
}

