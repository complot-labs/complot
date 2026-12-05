/**
 * The audio thread's part of capture: mono 16 kHz, 16-bit frames of 50 ms,
 * each with its loudness, posted to the window. Nothing else happens here.
 */

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const TARGET_RATE = 16_000;
/** 50 ms at 16 kHz. */
const FRAME = 800;
/**
 * Clipping is a flat top: several samples in a row stuck at the converter's
 * limit. A limiter (the browser's gain control has one) only comes close to
 * full scale, so a high peak alone is not counted.
 */
const CLIP_LEVEL = 0.98;
const CLIP_FLAT = 1 / 4096;
const CLIP_RUN = 3;

class CaptureProcessor extends AudioWorkletProcessor {
  readonly #frame = new Float32Array(FRAME);
  #filled = 0;
  /** Input samples per output sample (1 when the context already runs at 16 kHz). */
  readonly #step = sampleRate / TARGET_RATE;
  /** Where the next output sample falls in the input, relative to the current block. */
  #position = 0;
  #last = 0;
  /** Consecutive samples at the limit, carried across frames. */
  #run = 0;
  #previous = 0;

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (channel === undefined) return true;
    if (this.#step === 1) {
      for (let i = 0; i < channel.length; i++) this.#push(channel[i] ?? 0);
      return true;
    }
    // Linear interpolation down to 16 kHz.
    while (this.#position < channel.length) {
      const index = Math.floor(this.#position);
      const fraction = this.#position - index;
      const a = index === 0 ? this.#last : (channel[index - 1] ?? 0);
      const b = channel[index] ?? 0;
      this.#push(a + (b - a) * fraction);
      this.#position += this.#step;
    }
    this.#position -= channel.length;
    this.#last = channel[channel.length - 1] ?? 0;
    return true;
  }

  #push(sample: number): void {
    this.#frame[this.#filled++] = sample;
    if (this.#filled < FRAME) return;
    this.#filled = 0;
    const pcm = new Int16Array(FRAME);
    let sum = 0;
    let clipped = 0;
    for (let i = 0; i < FRAME; i++) {
      const value = Math.max(-1, Math.min(1, this.#frame[i] ?? 0));
      pcm[i] = value < 0 ? value * 32768 : value * 32767;
      sum += value * value;
      const flat = Math.abs(value) >= CLIP_LEVEL && Math.abs(value - this.#previous) <= CLIP_FLAT;
      this.#run = flat ? this.#run + 1 : 0;
      if (this.#run === CLIP_RUN) clipped++;
      this.#previous = value;
    }
    this.port.postMessage({ pcm: pcm.buffer, rms: Math.sqrt(sum / FRAME), clipped }, [pcm.buffer]);
  }
}

registerProcessor('complot-capture', CaptureProcessor);
