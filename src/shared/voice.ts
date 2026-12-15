/**
 * Voice dictation: speaking instead of typing, into any composer.
 *
 * Three channels meet here:
 *  - renderer ↔ host, the `voice` RPC domain ({@link VoiceDomain}): whether
 *    the one model is here, and fetching it;
 *  - renderer ↔ speech process, a MessagePort main hands over
 *    ({@link ToSpeech}, {@link FromSpeech}): audio in, text out. Audio never
 *    passes through main or the host.
 *
 * Payloads are plain JSON (audio travels as transferred ArrayBuffers);
 * optional values are `null`; times are epoch ms.
 */

import { choice, flag, type SettingSpec } from './setting';
import { isBinding } from './shortcuts';

// -------------------------------------------------------------------- models

/**
 * The one model dictation uses; the person never picks one. Parakeet Ultra has
 * the lowest measured error of every local model in Spanish (3.1 %) and
 * English (4.3 %), finds the language by itself across 25 languages, and
 * decodes 30 s of speech in 2.3 s on a 2020 laptop processor, so the words
 * being said can be decoded again every second. Must match `src/voice/catalog.json`.
 */
export const VOICE_MODEL = 'parakeet-ultra';
export const LOCAL_MODEL_IDS = [VOICE_MODEL] as const;
export type LocalModelId = (typeof LOCAL_MODEL_IDS)[number];

/** The speech engine's version: a measurement taken with another version is measured again. */
export const ENGINE_VERSION = '0.5.2';

export function isLocalModel(id: string): id is LocalModelId {
  return (LOCAL_MODEL_IDS as readonly string[]).includes(id);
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
  microphone: microphone(),
  micReady: choice(MIC_READY, 'focused'),
  echoCancellation: flag(false),
  /** A short sound when the microphone starts listening and another when it stops. */
  sounds: flag(true),
  gpu: choice(GPU_MODES, 'auto'),
  keepLoaded: choice(KEEP_LOADED, '15'),
};

/** Minutes a model stays loaded after use; `null` = always; 0 = unload at once. */
export function keepLoadedMinutes(value: KeepLoaded): number | null {
  if (value === 'always') return null;
  if (value === 'never') return 0;
  return Number(value);
}

// --------------------------------------------------------------- RPC domain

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

/** The one model as the host sees it. */
export interface VoiceState {
  readonly model: {
    readonly id: LocalModelId;
    readonly name: string;
    readonly bytes: number;
    readonly install: InstallState;
    /** This PC's speed is missing or stale (another engine or processor): measure it. */
    readonly needsMeasure: boolean;
  };
  /** The graphics processor stopped the engine before; it runs on the processor since. */
  readonly gpuFailure: { readonly at: number; readonly reason: string } | null;
  /** Where the speech engine ran last: `null` before its first use. */
  readonly engine: { readonly backend: 'cpu' | 'gpu'; readonly device: string } | null;
}

export interface DownloadProgress {
  readonly modelId: LocalModelId;
  readonly install: InstallState;
}

export interface VoiceDomain {
  methods: {
    /** The model's install state and where the engine ran. */
    state: { params: undefined; result: VoiceState };
    /**
     * What dictation needs before its first take: the model's install state,
     * starting its download when it is not here. Progress arrives as `progress` events.
     */
    prepare: { params: undefined; result: InstallState };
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

export type TakeEngine = { readonly kind: 'local'; readonly modelId: LocalModelId };

export type SpeechErrorCode =
  | 'model_missing'
  | 'no_language'
  | 'language_unsupported'
  | 'engine_failed'
  | 'invalid';

/** renderer → speech process. */
export type ToSpeech =
  | {
      readonly type: 'start';
      readonly take: string;
      readonly engine: TakeEngine;
      /** A hint for a model that cannot find the language itself: the app's language. */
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
