/**
 * Voice dictation: speaking instead of typing, into any composer.
 *
 * Three channels meet here:
 *  - renderer ↔ host, the `voice` RPC domain ({@link VoiceDomain}): the model
 *    catalog with honest indicators, downloads, cloud keys;
 *  - renderer ↔ speech process, a MessagePort main hands over
 *    ({@link ToSpeech}, {@link FromSpeech}): audio in, text out. Audio never
 *    passes through main or the host;
 *  - the indicators ({@link rateAccuracy}, {@link speedBars},
 *    {@link recommendModel}): computed from measured figures, never written
 *    by hand.
 *
 * Payloads are plain JSON (audio travels as transferred ArrayBuffers);
 * optional values are `null`; times are epoch ms.
 */

import { choice, flag, type SettingSpec } from './setting';
import { isBinding } from './shortcuts';

// -------------------------------------------------------------------- models

/** Local models, in the order the list shows them. Must match `src/voice/catalog.json`. */
export const LOCAL_MODEL_IDS = [
  'parakeet-ultra',
  'canary-1b-v2',
  'nemotron-3.5-streaming',
  'parakeet-unified-en',
  'whisper-large-v3-turbo',
  'canary-180m-flash',
] as const;
export type LocalModelId = (typeof LOCAL_MODEL_IDS)[number];

/** Cloud models used with the person's own key. Must match `src/voice/catalog.json`. */
export const CLOUD_MODEL_IDS = [
  'groq-whisper-large-v3-turbo',
  'groq-whisper-large-v3',
  'openai-gpt-transcribe',
] as const;
export type CloudModelId = (typeof CLOUD_MODEL_IDS)[number];

export type VoiceModelId = LocalModelId | CloudModelId;

export const CLOUD_PROVIDERS = ['groq', 'openai'] as const;
export type CloudProvider = (typeof CLOUD_PROVIDERS)[number];

/** The speech engine's version: a measurement taken with another version is measured again. */
export const ENGINE_VERSION = '0.5.2';

export function isLocalModel(id: string): id is LocalModelId {
  return (LOCAL_MODEL_IDS as readonly string[]).includes(id);
}

export function isCloudModel(id: string): id is CloudModelId {
  return (CLOUD_MODEL_IDS as readonly string[]).includes(id);
}

// ------------------------------------------------------------------ settings

/** `auto`: a hold of at least {@link HOLD_MS} is push-to-talk, a tap toggles. */
export const DICTATION_MODES = ['auto', 'hold', 'toggle'] as const;
export type DictationMode = (typeof DICTATION_MODES)[number];
export const HOLD_MS = 300;

/** Mouse buttons that dictate while the app is focused. */
export const MOUSE_BUTTONS = ['none', 'mouse4', 'mouse5', 'middle'] as const;
export type MouseButton = (typeof MOUSE_BUTTONS)[number];

/** When the microphone stays open, so the first word is never lost. */
export const MIC_READY = ['focused', 'always', 'dictating'] as const;
export type MicReady = (typeof MIC_READY)[number];

/** How long a model stays loaded after its last use, in minutes, or always or never. */
export const KEEP_LOADED = ['5', '15', '60', 'always', 'never'] as const;
export type KeepLoaded = (typeof KEEP_LOADED)[number];

export const GPU_MODES = ['auto', 'off'] as const;
export type GpuMode = (typeof GPU_MODES)[number];

/** The keys of the system-wide toggle until the person chooses others, as bindings are written. */
export const GLOBAL_TOGGLE_ACCELERATOR = 'Ctrl+Alt+Space';

/** Keys whose name in a binding differs from the system's name for them. */
const SYSTEM_KEY_NAMES: Readonly<Record<string, string>> = {
  space: 'Space',
  tab: 'Tab',
  enter: 'Return',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  escape: 'Escape',
  '+': 'Plus',
};
const PUNCTUATION = new Set([',', '.', '/', ';', "'", '[', ']', '\\', '-', '=', '`']);

/**
 * A binding (`Ctrl+Alt+Shift+F9`) as the system-wide shortcut is registered
 * (Electron's accelerator), or `null` when it cannot be one: it needs Ctrl,
 * Alt or Win (written `Meta`) with one key, or it would take that key away
 * from every other program.
 */
export function acceleratorOf(binding: string): string | null {
  if (!isBinding(binding)) return null;
  const plusKey = binding === '+' || binding.endsWith('++');
  const parts = (plusKey ? binding.slice(0, -1) : binding).split('+').filter((part) => part !== '');
  const key = plusKey ? '+' : (parts.pop() ?? '');
  const mods = new Set(parts);
  if (!mods.has('Ctrl') && !mods.has('Alt') && !mods.has('Meta')) return null;
  const lower = key.toLowerCase();
  let name: string | null = null;
  if (/^[a-z0-9]$/.test(lower)) name = lower.toUpperCase();
  else if (/^f([1-9]|1\d|2[0-4])$/.test(lower)) name = lower.toUpperCase();
  else if (SYSTEM_KEY_NAMES[lower] !== undefined) name = SYSTEM_KEY_NAMES[lower];
  else if (PUNCTUATION.has(key)) name = key;
  if (name === null) return null;
  const order: readonly [string, string][] = [
    ['Ctrl', 'Ctrl'],
    ['Alt', 'Alt'],
    ['Shift', 'Shift'],
    ['Meta', 'Super'],
  ];
  return [...order.filter(([mod]) => mods.has(mod)).map(([, system]) => system), name].join('+');
}

function globalKeys(): SettingSpec<string> {
  return {
    default: GLOBAL_TOGGLE_ACCELERATOR,
    parse: (value) =>
      typeof value === 'string' && acceleratorOf(value) !== null ? value : undefined,
  };
}

export interface MicrophoneChoice {
  readonly id: string;
  /** Devices change ids when replugged; the label finds them again. */
  readonly label: string;
}

const LANGUAGE_CODE = /^[a-z]{2,3}$/;
const MAX_LANGUAGES = 24;

function languageList(): SettingSpec<readonly string[]> {
  return {
    default: [],
    parse: (value) => {
      if (!Array.isArray(value) || value.length > MAX_LANGUAGES) return undefined;
      const out: string[] = [];
      for (const item of value) {
        if (typeof item !== 'string' || !LANGUAGE_CODE.test(item) || out.includes(item)) {
          return undefined;
        }
        out.push(item);
      }
      return out;
    },
  };
}

function microphone(): SettingSpec<MicrophoneChoice | null> {
  return {
    default: null,
    parse: (value) => {
      if (value === null) return null;
      if (typeof value !== 'object' || Array.isArray(value)) return undefined;
      const v = value as Record<string, unknown>;
      if (typeof v.id !== 'string' || v.id.length > 512) return undefined;
      if (typeof v.label !== 'string' || v.label.length > 512) return undefined;
      return { id: v.id, label: v.label };
    },
  };
}

export const voiceSettings = {
  enabled: flag(true),
  mode: choice(DICTATION_MODES, 'auto'),
  mouseButton: choice(MOUSE_BUTTONS, 'none'),
  globalShortcut: flag(false),
  /** The keys of the system-wide shortcut, as bindings are written (`Ctrl+Alt+Space`). */
  globalKeys: globalKeys(),
  /** The languages the person speaks, the main one first. Never guessed. */
  languages: languageList(),
  /** The model in use; empty until the person picks one. */
  model: choice(['', ...LOCAL_MODEL_IDS, ...CLOUD_MODEL_IDS], ''),
  microphone: microphone(),
  micReady: choice(MIC_READY, 'focused'),
  echoCancellation: flag(false),
  gpu: choice(GPU_MODES, 'auto'),
  keepLoaded: choice(KEEP_LOADED, '15'),
};

/** Minutes a model stays loaded after use; `null` = always; 0 = unload at once. */
export function keepLoadedMinutes(value: KeepLoaded): number | null {
  if (value === 'always') return null;
  if (value === 'never') return 0;
  return Number(value);
}

// ---------------------------------------------------------------- languages

/** Codes a few models spell their own way, mapped to the one the app uses. */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = { jw: 'jv', no: 'nb', fil: 'tl' };

export function canonicalLanguage(code: string): string {
  return LANGUAGE_ALIASES[code] ?? code;
}

// --------------------------------------------------------------- indicators

/** Accuracy in words: the share of words a model got wrong, at most. */
export const ACCURACY_TIERS = [
  { tier: 'excellent', max: 3 },
  { tier: 'very-good', max: 6 },
  { tier: 'good', max: 10 },
  { tier: 'fair', max: 20 },
] as const;
export type AccuracyTier = (typeof ACCURACY_TIERS)[number]['tier'] | 'poor';

export function accuracyTier(percentWrong: number): AccuracyTier {
  for (const { tier, max } of ACCURACY_TIERS) if (percentWrong <= max) return tier;
  return 'poor';
}

/** How well one of the person's languages is heard. */
export interface LanguageRate {
  readonly language: string;
  /** Percent of words wrong; `null` when the model hears it but nobody measured it. */
  readonly percent: number | null;
  readonly heard: boolean;
}

/** One word for the person's languages: the worse of them decides. */
export type Accuracy =
  | {
      readonly kind: 'rated';
      readonly tier: AccuracyTier;
      readonly percent: number;
      /** The language that decided the word. */
      readonly language: string;
    }
  /** The model does not hear this language at all. */
  | { readonly kind: 'unheard'; readonly language: string }
  /** No figure for at least one language. */
  | { readonly kind: 'unmeasured'; readonly language: string | null }
  /** The person has not said which languages they speak. */
  | { readonly kind: 'no-languages' };

export interface RateSource {
  /** `null` when the model's language list is not published. */
  readonly languages: readonly string[] | null;
  readonly wordErrorRate: Readonly<Record<string, number>>;
}

export function languageRates(model: RateSource, spoken: readonly string[]): LanguageRate[] {
  return spoken.map((language) => {
    const heard = model.languages === null || model.languages.includes(language);
    const percent = model.wordErrorRate[language];
    return { language, heard, percent: heard && percent !== undefined ? percent : null };
  });
}

export function rateAccuracy(model: RateSource, spoken: readonly string[]): Accuracy {
  if (spoken.length === 0) return { kind: 'no-languages' };
  const rates = languageRates(model, spoken);
  const unheard = rates.find((rate) => !rate.heard);
  if (unheard !== undefined) return { kind: 'unheard', language: unheard.language };
  const missing = rates.find((rate) => rate.percent === null);
  if (missing !== undefined) return { kind: 'unmeasured', language: missing.language };
  let worst = rates[0];
  for (const rate of rates) {
    if (worst === undefined || (rate.percent ?? 0) > (worst.percent ?? 0)) worst = rate;
  }
  if (worst === undefined || worst.percent === null) return { kind: 'unmeasured', language: null };
  return {
    kind: 'rated',
    tier: accuracyTier(worst.percent),
    percent: worst.percent,
    language: worst.language,
  };
}

/** Seconds to transcribe 30 s of speech below which a model earns each bar. */
export const SPEED_BAR_LIMITS = [20, 7.5, 3.5, 2] as const;
export type SpeedBars = 0 | 1 | 2 | 3 | 4;

export function speedBars(secondsPer30: number): SpeedBars {
  let bars = 0;
  for (const limit of SPEED_BAR_LIMITS) if (secondsPer30 < limit) bars++;
  return bars as SpeedBars;
}

export interface RecommendCandidate extends RateSource {
  readonly id: string;
  /** The speed that applies: this PC's measurement, else the reference figure. */
  readonly secondsPer30: number;
}

/** A model slower than this keeps the person waiting too long for a default. */
export const RECOMMEND_MAX_SECONDS = 7.5;
/** A model this wrong in one of the person's languages is never the default. */
export const RECOMMEND_MAX_PERCENT = 20;

/**
 * The model to suggest for these languages: among those that hear all of them
 * with measured figures and answer within {@link RECOMMEND_MAX_SECONDS}, the
 * one whose worst language is best; ties go to the faster. `null` when there
 * are no languages or no model qualifies.
 */
export function recommendModel(
  candidates: readonly RecommendCandidate[],
  spoken: readonly string[],
): string | null {
  if (spoken.length === 0) return null;
  let best: { id: string; worst: number; seconds: number } | null = null;
  for (const candidate of candidates) {
    if (candidate.secondsPer30 >= RECOMMEND_MAX_SECONDS) continue;
    const accuracy = rateAccuracy(candidate, spoken);
    if (accuracy.kind !== 'rated' || accuracy.percent > RECOMMEND_MAX_PERCENT) continue;
    const better =
      best === null ||
      accuracy.percent < best.worst ||
      (accuracy.percent === best.worst && candidate.secondsPer30 < best.seconds);
    if (better) {
      best = { id: candidate.id, worst: accuracy.percent, seconds: candidate.secondsPer30 };
    }
  }
  return best?.id ?? null;
}

// --------------------------------------------------------------- RPC domain

export interface Speed {
  readonly secondsPer30: number;
  readonly bars: SpeedBars;
  /** `this-pc`: measured here after the download. `reference`: the reference laptop. */
  readonly source: 'this-pc' | 'reference';
  readonly backend: 'cpu' | 'gpu';
  /** Resident memory of the speech engine with this model loaded, measured here. */
  readonly memoryMB: number | null;
}

export type DownloadErrorCode =
  | 'disk_full'
  | 'hash_mismatch'
  | 'http'
  | 'server_busy'
  | 'network'
  | 'io';

export type InstallState =
  | { readonly kind: 'absent' }
  | {
      readonly kind: 'downloading';
      readonly received: number;
      readonly total: number;
      /** The server asked to wait this long before the next try. */
      readonly waitSeconds: number | null;
    }
  | { readonly kind: 'verifying' }
  | { readonly kind: 'installed' }
  | {
      readonly kind: 'failed';
      readonly code: DownloadErrorCode;
      readonly message: string;
    };

export interface LocalModelView {
  readonly id: LocalModelId;
  readonly name: string;
  readonly bytes: number;
  readonly license: string;
  readonly languages: readonly string[];
  readonly streams: boolean;
  readonly detectsLanguage: boolean;
  readonly accuracy: Accuracy;
  readonly rates: readonly LanguageRate[];
  readonly speed: Speed;
  /** The reference figure, kept for the tooltip once this PC measured its own. */
  readonly referenceSecondsPer30: number;
  readonly recommended: boolean;
  readonly install: InstallState;
  readonly selected: boolean;
  /** This PC's speed is missing or stale (another engine or processor): measure it. */
  readonly needsMeasure: boolean;
}

export interface CloudModelView {
  readonly id: CloudModelId;
  readonly provider: CloudProvider;
  readonly name: string;
  readonly languages: readonly string[] | null;
  readonly accuracy: Accuracy;
  readonly rates: readonly LanguageRate[];
  /** The figures were measured with the same model run on a computer, not at the provider. */
  readonly figuresFromLocalRun: boolean;
  readonly hasKey: boolean;
  readonly selected: boolean;
}

export interface VoiceState {
  readonly local: readonly LocalModelView[];
  readonly cloud: readonly CloudModelView[];
  /** Every language some model hears, for "I speak". */
  readonly languages: readonly string[];
  readonly benchmark: { readonly testSet: string; readonly referenceCpu: string };
  /** The graphics processor stopped the engine before; it runs on the processor since. */
  readonly gpuFailure: { readonly at: number; readonly reason: string } | null;
  /** Where the speech engine ran last: `null` before its first use. */
  readonly engine: { readonly backend: 'cpu' | 'gpu'; readonly device: string } | null;
  readonly modelsFolder: string;
}

export interface DownloadProgress {
  readonly modelId: LocalModelId;
  readonly install: InstallState;
}

export interface VoiceDomain {
  methods: {
    /** The catalog with install state and indicators for the person's languages. */
    state: { params: undefined; result: VoiceState };
    /** Starts (or resumes) a model's download; progress arrives as `progress` events. */
    download: { params: { readonly modelId: LocalModelId }; result: void };
    cancelDownload: { params: { readonly modelId: LocalModelId }; result: void };
    /** Deletes a model's files and says how much space came back. */
    remove: { params: { readonly modelId: LocalModelId }; result: { readonly freedBytes: number } };
    /** Stores a cloud key in the OS-protected store; `null` forgets it. */
    setKey: {
      params: { readonly provider: CloudProvider; readonly key: string | null };
      result: void;
    };
    /** Forgets that the graphics processor failed, so the next start tries it again. */
    retryGpu: { params: undefined; result: void };
  };
  events: {
    /** Something in {@link VoiceState} changed: read it again. */
    changed: { readonly reason: string };
    progress: DownloadProgress;
  };
}

// ------------------------------------------------------------ speech port

/** Audio crosses the port as 16-bit mono PCM at this rate. */
export const SPEECH_SAMPLE_RATE = 16_000;

export type TakeEngine =
  | { readonly kind: 'local'; readonly modelId: LocalModelId }
  | { readonly kind: 'cloud'; readonly modelId: CloudModelId };

export type SpeechErrorCode =
  | 'model_missing'
  | 'no_language'
  | 'language_unsupported'
  | 'no_key'
  | 'bad_key'
  | 'cloud_limit'
  | 'cloud_failed'
  | 'offline'
  | 'engine_failed'
  | 'invalid';

/** renderer → speech process. */
export type ToSpeech =
  | {
      readonly type: 'start';
      readonly take: string;
      readonly engine: TakeEngine;
      /** The person's languages, the main one first. */
      readonly languages: readonly string[];
      readonly keepLoaded: KeepLoaded;
    }
  /** Int16 mono PCM at {@link SPEECH_SAMPLE_RATE}, transferred. */
  | { readonly type: 'audio'; readonly take: string; readonly pcm: ArrayBuffer }
  | { readonly type: 'stop'; readonly take: string }
  | { readonly type: 'cancel'; readonly take: string }
  /** Measures this PC's speed with the bundled clip. */
  | {
      readonly type: 'bench';
      readonly id: string;
      readonly modelId: LocalModelId;
      readonly keepLoaded: KeepLoaded;
    }
  /** Unload now, unless a take is running. */
  | { readonly type: 'release' };

/** speech process → renderer. */
export type FromSpeech =
  | { readonly type: 'loading'; readonly modelId: LocalModelId }
  | {
      readonly type: 'loaded';
      readonly modelId: LocalModelId;
      readonly backend: 'cpu' | 'gpu';
      readonly device: string;
      readonly ms: number;
    }
  /** Text so far: `committed` will not change, `tentative` may. */
  | {
      readonly type: 'partial';
      readonly take: string;
      readonly committed: string;
      readonly tentative: string;
    }
  | {
      readonly type: 'final';
      readonly take: string;
      readonly text: string;
      readonly audioSeconds: number;
      readonly decodeMs: number;
    }
  | {
      readonly type: 'failed';
      readonly take: string | null;
      readonly code: SpeechErrorCode;
      /** For the log and the tooltip; the interface words come from the code. */
      readonly message: string;
    }
  | {
      readonly type: 'bench';
      readonly id: string;
      readonly modelId: LocalModelId;
      readonly secondsPer30: number | null;
      readonly error: string | null;
    };

/** Why the speech process went away (main → renderer over the bridge). */
export interface SpeechDown {
  /** It stopped without being asked: a native crash or a hang. */
  readonly crashed: boolean;
}
