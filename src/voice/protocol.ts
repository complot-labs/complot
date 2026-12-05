import type { OsRequest, OsResult } from '../shared/host-control';
import {
  isCloudModel,
  isLocalModel,
  KEEP_LOADED,
  type KeepLoaded,
  type ToSpeech,
} from '../shared/voice';

/**
 * Messages on the speech process's parent port (main ↔ speech process), and
 * the check every renderer message passes before the speech process acts on
 * it. Audio and text never use the parent port.
 */

export type MainToSpeech =
  /** A port to one window arrives in `event.ports`. */
  | { readonly type: 'connect' }
  /** Exit as soon as no take is running (a setting that needs a restart changed). */
  | { readonly type: 'drain' }
  | { readonly type: 'shutdown' }
  | OsResult;

export type SpeechToMain =
  /** Sent before the first compute on a device: a crash after it is that device's. */
  | { readonly type: 'device'; readonly backend: 'cpu' | 'gpu'; readonly device: string }
  /** Decrypting a cloud key: only `decrypt` is answered for this process. */
  | OsRequest;

/** Environment variables main sets for the speech process. */
export const SPEECH_ENV = {
  /** `1`: never touch the graphics processor. */
  cpuOnly: 'COMPLOT_VOICE_CPU_ONLY',
  /** Test hook (never in a packaged build): the origin of a local fake cloud service. */
  cloudOrigin: 'COMPLOT_TEST_VOICE_CLOUD_URL',
} as const;

const TAKE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LANGUAGE = /^[a-z]{2,3}$/;
/** 2 s of audio per message at most; a frame is normally 50 ms. */
const MAX_AUDIO_BYTES = 64_000;

function takeId(value: unknown): string | null {
  return typeof value === 'string' && TAKE_ID.test(value) ? value : null;
}

function keepLoaded(value: unknown): KeepLoaded | null {
  return typeof value === 'string' && (KEEP_LOADED as readonly string[]).includes(value)
    ? (value as KeepLoaded)
    : null;
}

function audioBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value.byteLength <= MAX_AUDIO_BYTES ? value : null;
  if (ArrayBuffer.isView(value) && value.byteLength <= MAX_AUDIO_BYTES) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  }
  return null;
}

/** A renderer message, checked; `null` when it is not one we accept. */
export function parseToSpeech(raw: unknown): ToSpeech | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case 'start': {
      const take = takeId(m.take);
      const engine = m.engine as Record<string, unknown> | null;
      const keep = keepLoaded(m.keepLoaded);
      if (take === null || keep === null || typeof engine !== 'object' || engine === null) {
        return null;
      }
      const modelId = engine.modelId;
      const languages = m.languages;
      if (!Array.isArray(languages) || languages.length > 24) return null;
      if (!languages.every((code) => typeof code === 'string' && LANGUAGE.test(code))) return null;
      const spoken = languages as string[];
      if (engine.kind === 'local' && typeof modelId === 'string' && isLocalModel(modelId)) {
        return {
          type: 'start',
          take,
          engine: { kind: 'local', modelId },
          languages: spoken,
          keepLoaded: keep,
        };
      }
      if (engine.kind === 'cloud' && typeof modelId === 'string' && isCloudModel(modelId)) {
        return {
          type: 'start',
          take,
          engine: { kind: 'cloud', modelId },
          languages: spoken,
          keepLoaded: keep,
        };
      }
      return null;
    }
    case 'audio': {
      const take = takeId(m.take);
      const pcm = audioBuffer(m.pcm);
      if (take === null || pcm === null || pcm.byteLength % 2 !== 0) return null;
      return { type: 'audio', take, pcm };
    }
    case 'stop':
    case 'cancel': {
      const take = takeId(m.take);
      return take === null ? null : { type: m.type, take };
    }
    case 'bench': {
      const id = takeId(m.id);
      const keep = keepLoaded(m.keepLoaded);
      if (id === null || keep === null) return null;
      if (typeof m.modelId !== 'string' || !isLocalModel(m.modelId)) return null;
      return { type: 'bench', id, modelId: m.modelId, keepLoaded: keep };
    }
    case 'release':
      return { type: 'release' };
    default:
      return null;
  }
}
