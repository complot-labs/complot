/**
 * Cuts a live recording into phrases at the speaker's pauses, so a batch
 * model can write text while the person keeps talking and a take can last
 * as long as they like.
 *
 * It is fed one speech probability and one loudness per detector frame
 * (32 ms at 16 kHz) and answers with spans of samples to decode. Silence
 * before speech is trimmed to a short lead-in; a span with too little speech
 * is marked so it is never decoded (some models invent words in silence);
 * a phrase that never pauses is cut at its quietest moment before it grows
 * past what one decode can take.
 */

export interface SegmenterOptions {
  readonly sampleRate: number;
  /** Samples per detector frame. */
  readonly frameSamples: number;
  /** A frame at or above this probability is speech. */
  readonly speechOn: number;
  /** Inside speech, a frame below this is silence (between the two, the state holds). */
  readonly speechOff: number;
  /** A silence this long ends a phrase. */
  readonly pauseMs: number;
  /** A span with less speech than this is not decoded. */
  readonly minSpeechMs: number;
  /** Silence kept before the first speech of a span. */
  readonly leadInMs: number;
  /** No span grows past this. */
  readonly maxSpanMs: number;
  /** A forced cut looks this far back for the quietest moment. */
  readonly searchMs: number;
  /** The width of the quiet moment it looks for. */
  readonly quietMs: number;
}

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  sampleRate: 16_000,
  frameSamples: 512,
  speechOn: 0.5,
  speechOff: 0.35,
  pauseMs: 600,
  minSpeechMs: 250,
  leadInMs: 400,
  maxSpanMs: 25_000,
  searchMs: 5_000,
  quietMs: 100,
};

export interface Span {
  /** First sample, inclusive. */
  readonly start: number;
  /** Last sample, exclusive. */
  readonly end: number;
  /** Enough speech to decode. */
  readonly speech: boolean;
}

interface Frame {
  readonly speech: boolean;
  readonly energy: number;
}

export class PauseSegmenter {
  readonly #o: SegmenterOptions;
  readonly #frameMs: number;
  /** Frames of the current span, from `#start` on. */
  #frames: Frame[] = [];
  /** Sample where the current span starts. */
  #start = 0;
  /** Frames seen since the take began. */
  #seen = 0;
  #inSpeech = false;
  #silent = 0;

  constructor(options: Partial<SegmenterOptions> = {}) {
    this.#o = { ...DEFAULT_SEGMENTER, ...options };
    this.#frameMs = (this.#o.frameSamples / this.#o.sampleRate) * 1000;
  }

  /** The first sample still needed: everything before it was cut or dropped. */
  get start(): number {
    return this.#start;
  }

  /** The phrase being heard holds enough speech to decode. */
  get speaking(): boolean {
    return this.#speechMs() >= this.#o.minSpeechMs;
  }

  /** Samples consumed so far. */
  get position(): number {
    return this.#seen * this.#o.frameSamples;
  }

  /** One frame. Returns a span when a phrase ended or had to be cut. */
  push(probability: number, energy: number): Span | null {
    const o = this.#o;
    this.#seen++;
    let speech: boolean;
    if (probability >= o.speechOn) {
      speech = true;
      this.#inSpeech = true;
      this.#silent = 0;
    } else if (probability < o.speechOff || !this.#inSpeech) {
      speech = false;
      if (this.#inSpeech) this.#silent++;
    } else {
      speech = true;
      this.#silent = 0;
    }
    this.#frames.push({ speech, energy });

    const end = this.position;
    if (!this.#hasSpeech()) {
      // Only silence so far: keep a short lead-in and let the rest go.
      const keep = Math.ceil(o.leadInMs / this.#frameMs);
      if (this.#frames.length > keep) {
        const drop = this.#frames.length - keep;
        this.#frames = this.#frames.slice(drop);
        this.#start += drop * o.frameSamples;
      }
      return null;
    }

    if (this.#inSpeech && this.#silent * this.#frameMs >= o.pauseMs) {
      // A pause: cut in its middle, so both sides keep some air.
      const keepFrames = Math.floor(this.#silent / 2);
      return this.#cut(end - keepFrames * o.frameSamples, false);
    }

    if (end - this.#start >= (o.maxSpanMs / 1000) * o.sampleRate) {
      return this.#cut(this.#quietest(end), true);
    }
    return null;
  }

  /** The end of the take: whatever is left. `null` when nothing is. */
  finish(totalSamples: number): Span | null {
    const end = Math.max(totalSamples, this.#start);
    if (end <= this.#start) return null;
    const span = { start: this.#start, end, speech: this.#speechMs() >= this.#o.minSpeechMs };
    this.#frames = [];
    this.#start = end;
    this.#inSpeech = false;
    this.#silent = 0;
    return span;
  }

  #hasSpeech(): boolean {
    return this.#frames.some((frame) => frame.speech);
  }

  #speechMs(frames: readonly Frame[] = this.#frames): number {
    let count = 0;
    for (const frame of frames) if (frame.speech) count++;
    return count * this.#frameMs;
  }

  #cut(at: number, keepState: boolean): Span {
    const o = this.#o;
    const cutFrames = Math.max(0, Math.round((at - this.#start) / o.frameSamples));
    const cutAt = this.#start + cutFrames * o.frameSamples;
    const taken = this.#frames.slice(0, cutFrames);
    const span = { start: this.#start, end: cutAt, speech: this.#speechMs(taken) >= o.minSpeechMs };
    this.#frames = this.#frames.slice(cutFrames);
    this.#start = cutAt;
    if (!keepState) {
      this.#inSpeech = false;
      this.#silent = 0;
    }
    return span;
  }

  /** The middle of the quietest window within the last `searchMs`, as a sample. */
  #quietest(end: number): number {
    const o = this.#o;
    const window = Math.max(1, Math.round(o.quietMs / this.#frameMs));
    const search = Math.min(this.#frames.length, Math.round(o.searchMs / this.#frameMs));
    const from = this.#frames.length - search;
    let best = this.#frames.length - window;
    let bestEnergy = Number.POSITIVE_INFINITY;
    for (let i = from; i + window <= this.#frames.length; i++) {
      let energy = 0;
      for (let j = i; j < i + window; j++) energy += this.#frames[j]?.energy ?? 0;
      if (energy < bestEnergy) {
        bestEnergy = energy;
        best = i;
      }
    }
    const frame = Math.max(1, best + Math.floor(window / 2));
    return Math.min(end, this.#start + frame * o.frameSamples);
  }
}
