import { SPEECH_SAMPLE_RATE } from '../shared/voice';
import { encodeWav, splitAtQuiet } from './audio';
import type { CloudModel } from './catalog';
import { messageOf, SpeechError } from './engine';

/**
 * Transcription with the person's own key. The audio of one take goes to the
 * provider the person chose, when they stop, and nowhere else; long takes go
 * in pieces cut at quiet moments (every provider caps the upload size).
 * The key is used for the request and dropped; it is never logged.
 */

/** 600 s of 16-bit mono at 16 kHz is 19.2 MB: under every provider's 25 MB cap. */
export const MAX_PIECE_SECONDS = 600;
const REQUEST_TIMEOUT_MS = 120_000;

export interface CloudRequest {
  readonly model: CloudModel;
  readonly key: string;
  readonly samples: Int16Array;
  /** The person's languages, the main one first. */
  readonly languages: readonly string[];
  /** Replaces the endpoint's origin (tests talk to a local fake server). */
  readonly origin?: string | null;
  readonly signal?: AbortSignal;
  readonly fetch?: typeof fetch;
  readonly onPiece?: (textSoFar: string) => void;
}

export function endpointFor(model: CloudModel, origin: string | null | undefined): string {
  if (origin === null || origin === undefined || origin === '') return model.endpoint;
  const url = new URL(model.endpoint);
  return `${origin.replace(/\/$/, '')}${url.pathname}`;
}

/** The form a provider expects for one piece of audio. */
export function cloudForm(
  model: CloudModel,
  wav: Uint8Array,
  languages: readonly string[],
): FormData {
  const form = new FormData();
  form.append(
    'file',
    new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
    'speech.wav',
  );
  form.append('model', model.model);
  form.append('response_format', 'json');
  if (model.provider === 'openai') {
    // This model takes every language the person speaks as a hint.
    for (const language of languages) form.append('languages[]', language);
  } else {
    const main = languages[0];
    if (main !== undefined && languages.length === 1) form.append('language', main);
    form.append('temperature', '0');
  }
  return form;
}

export async function transcribeCloud(request: CloudRequest): Promise<string> {
  const doFetch = request.fetch ?? fetch;
  const endpoint = endpointFor(request.model, request.origin);
  const rate = SPEECH_SAMPLE_RATE;
  const pieces = splitAtQuiet(request.samples, MAX_PIECE_SECONDS * rate, 30 * rate, rate / 20);
  const texts: string[] = [];
  for (const [start, end] of pieces) {
    if (end - start < rate * 0.1) continue;
    const wav = encodeWav(request.samples.subarray(start, end), rate);
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal =
      request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout]);
    let response: Response;
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${request.key}` },
        body: cloudForm(request.model, wav, request.languages),
        signal,
      });
    } catch (error) {
      if (request.signal?.aborted) throw error;
      throw new SpeechError('offline', `Could not reach the service: ${messageOf(error)}`);
    }
    if (!response.ok) throw await cloudError(response, request.key);
    const body = (await response.json().catch(() => null)) as { text?: unknown } | null;
    if (body === null || typeof body.text !== 'string') {
      throw new SpeechError('cloud_failed', 'The service answered without text');
    }
    texts.push(body.text.trim());
    request.onPiece?.(texts.filter((text) => text !== '').join(' '));
  }
  return texts.filter((text) => text !== '').join(' ');
}

/** Keeps a service's error words, never anything that looks like a key. */
export function redactKey(text: string, key: string): string {
  const masked = key.length >= 4 ? text.split(key).join('***') : text;
  return masked.replace(/\b(?:sk|gsk|xai)[-_][\w*-]{6,}/g, '***');
}

async function cloudError(response: Response, key: string): Promise<SpeechError> {
  const detail = await response
    .json()
    .then((body: unknown) => {
      const error = (body as { error?: { message?: unknown } } | null)?.error;
      return typeof error?.message === 'string' ? redactKey(error.message, key).slice(0, 200) : '';
    })
    .catch(() => '');
  const suffix = detail === '' ? '' : `: ${detail}`;
  if (response.status === 401 || response.status === 403) {
    return new SpeechError('bad_key', `The service refused the key (${response.status})${suffix}`);
  }
  if (response.status === 429) {
    return new SpeechError('cloud_limit', `The service is limiting requests (429)${suffix}`);
  }
  return new SpeechError('cloud_failed', `The service answered ${response.status}${suffix}`);
}
