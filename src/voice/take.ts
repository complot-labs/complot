import { SPEECH_SAMPLE_RATE } from '../shared/voice';
import { int16ToFloat32, rms } from './audio';
import { chooseLanguage, type LoadedModel, messageOf, SpeechError } from './engine';
import { PauseSegmenter, type Span } from './segmenter';

/**
 * One take: audio in, text out. A take starts the moment the person does;
 * its audio waits while the model loads, so nothing said early is lost.
 * Each phrase is decoded when a pause ends it; while it is still being said,
 * it is decoded again as it grows, so the words show up as they are spoken.
 */

export interface TakeEvents {
  partial(committed: string, tentative: string): void;
}

export interface TakeResult {
  readonly text: string;
  readonly audioSeconds: number;
  readonly decodeMs: number;
}

/** A growing buffer of float samples that can forget its beginning. */
class SampleBuffer {
  #data = new Float32Array(SPEECH_SAMPLE_RATE * 10);
  /** Absolute index of `#data[0]`. */
  #offset = 0;
  #length = 0;

  get end(): number {
    return this.#offset + this.#length;
  }

  push(samples: Float32Array): void {
    if (this.#length + samples.length > this.#data.length) {
      const next = new Float32Array(Math.max(this.#data.length * 2, this.#length + samples.length));
      next.set(this.#data.subarray(0, this.#length));
      this.#data = next;
    }
    this.#data.set(samples, this.#length);
    this.#length += samples.length;
  }

  /** A copy of `[start, end)` in absolute samples. */
  slice(start: number, end: number): Float32Array {
    const from = Math.max(0, start - this.#offset);
    const to = Math.max(from, Math.min(this.#length, end - this.#offset));
    return this.#data.slice(from, to);
  }

  /** Forgets everything before `start`. */
  dropBefore(start: number): void {
    const drop = Math.min(this.#length, Math.max(0, start - this.#offset));
    if (drop === 0) return;
    this.#data.copyWithin(0, drop, this.#length);
    this.#length -= drop;
    this.#offset += drop;
  }
}

/** The phrase being said is decoded again after at least this much more audio. */
export const PREVIEW_EVERY = SPEECH_SAMPLE_RATE;
/** A phrase shorter than this is not worth a preview. */
const PREVIEW_MIN = SPEECH_SAMPLE_RATE * 0.5;

export class LocalTake {
  readonly #loading: Promise<LoadedModel>;
  readonly #spoken: readonly string[];
  readonly #events: TakeEvents;
  readonly #buffer = new SampleBuffer();
  readonly #segmenter = new PauseSegmenter();
  /** Samples the detector has consumed. */
  #fed = 0;
  #received = 0;
  #pieces: string[] = [];
  #decodeMs = 0;
  #queue: Promise<void> = Promise.resolve();
  /** Where the last preview ended, and how much more audio the next one waits for. */
  #previewAt = 0;
  #previewGap = PREVIEW_EVERY;
  #cancelled = false;
  #detectorFresh = false;
  #failure: SpeechError | null = null;

  constructor(loading: Promise<LoadedModel>, spoken: readonly string[], events: TakeEvents) {
    this.#loading = loading;
    this.#spoken = spoken;
    this.#events = events;
    // Unhandled until someone awaits the queue: keep the rejection observed.
    this.#loading.catch(() => undefined);
  }

  push(pcm: Int16Array): void {
    if (this.#cancelled) return;
    this.#buffer.push(int16ToFloat32(pcm));
    this.#received += pcm.length;
    this.#schedule(() => this.#pump(false));
  }

  async finish(): Promise<TakeResult> {
    this.#schedule(() => this.#pump(true));
    await this.#queue;
    if (this.#failure !== null) throw this.#failure;
    return {
      text: joinPieces(this.#pieces),
      audioSeconds: this.#received / SPEECH_SAMPLE_RATE,
      decodeMs: Math.round(this.#decodeMs),
    };
  }

  cancel(): void {
    this.#cancelled = true;
  }

  #schedule(task: () => Promise<void>): void {
    this.#queue = this.#queue.then(async () => {
      if (this.#cancelled || this.#failure !== null) return;
      try {
        await task();
      } catch (error) {
        this.#failure =
          error instanceof SpeechError ? error : new SpeechError('engine_failed', messageOf(error));
      }
    });
  }

  async #pump(final: boolean): Promise<void> {
    const loaded = await this.#loading;
    if (this.#cancelled) return;
    const language = chooseLanguage(loaded.entry, loaded.caps, this.#spoken);
    await this.#pumpPhrases(loaded, language, final);
    if (!final) await this.#preview(loaded, language);
  }

  // -------------------------------------------------------------- phrases

  async #pumpPhrases(loaded: LoadedModel, language: string | null, final: boolean): Promise<void> {
    const spans: Span[] = [];
    const end = this.#buffer.end;
    if (end > this.#fed) {
      const audio = this.#buffer.slice(this.#fed, end);
      const probs = await this.#probabilities(loaded, audio, final);
      const frame = 512;
      for (const probability of probs) {
        const at = this.#segmenter.position;
        const energy = rms(this.#buffer.slice(at, at + frame));
        const span = this.#segmenter.push(probability, energy);
        if (span !== null) spans.push(span);
      }
      this.#fed = end;
    }
    if (final) {
      const rest = this.#segmenter.finish(this.#buffer.end);
      if (rest !== null) spans.push(rest);
    }
    for (const span of spans) {
      if (this.#cancelled) return;
      if (span.speech) await this.#decode(loaded, span, language);
      this.#buffer.dropBefore(span.end);
    }
    // Silence the segmenter let go is never decoded: forget it too.
    this.#buffer.dropBefore(this.#segmenter.start);
  }

  /** Speech probability per 512-sample frame; loudness stands in when the detector is missing. */
  async #probabilities(
    loaded: LoadedModel,
    audio: Float32Array,
    final: boolean,
  ): Promise<number[]> {
    if (loaded.vad !== null) {
      if (!this.#detectorFresh) {
        // The detector is shared by every take of this model: start it from frame 0.
        await loaded.vad.streamReset();
        this.#detectorFresh = true;
      }
      const fed = await loaded.vad.streamFeed(audio);
      const probs = [...fed.probs];
      if (final) {
        const tail = await loaded.vad.streamFlush();
        probs.push(...tail.probs);
      }
      return probs;
    }
    const probs: number[] = [];
    const start = this.#segmenter.position;
    const until = final ? this.#buffer.end : this.#fed + audio.length;
    for (let at = start; at + 512 <= until; at += 512) {
      probs.push(rms(this.#buffer.slice(at, at + 512)) > 0.02 ? 0.9 : 0.1);
    }
    return probs;
  }

  /**
   * The words of the phrase still being said: decoded again from its start,
   * so they may change until a pause ends it. A slow computer previews less
   * often, so the preview never falls behind the voice.
   */
  async #preview(loaded: LoadedModel, language: string | null): Promise<void> {
    if (this.#cancelled || !this.#segmenter.speaking) return;
    const end = this.#buffer.end;
    const start = this.#segmenter.start;
    if (end - start < PREVIEW_MIN || end - this.#previewAt < this.#previewGap) return;
    const pcm = this.#buffer.slice(start, end);
    const started = performance.now();
    const result = await loaded.session.run(pcm, language === null ? {} : { language });
    const seconds = (performance.now() - started) / 1000;
    this.#previewAt = end;
    this.#previewGap = Math.max(PREVIEW_EVERY, Math.round(seconds * 2 * SPEECH_SAMPLE_RATE));
    if (this.#cancelled) return;
    this.#events.partial(joinPieces(this.#pieces), result.text.trim());
  }

  async #decode(loaded: LoadedModel, span: Span, language: string | null): Promise<void> {
    const pcm = this.#buffer.slice(span.start, span.end);
    if (pcm.length < SPEECH_SAMPLE_RATE * 0.2) return;
    const started = performance.now();
    const result = await loaded.session.run(pcm, language === null ? {} : { language });
    this.#decodeMs += performance.now() - started;
    const text = result.text.trim();
    if (text !== '') this.#pieces.push(text);
    // The phrase is final now: its preview, if one showed, gives way to it.
    if (text !== '' || this.#previewAt > span.start) {
      this.#events.partial(joinPieces(this.#pieces), '');
    }
  }
}

export function joinPieces(pieces: readonly string[]): string {
  return pieces
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '')
    .join(' ');
}
