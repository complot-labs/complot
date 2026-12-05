import { describe, expect, it } from 'vitest';
import { PauseSegmenter, type Span } from './segmenter';

const FRAME = 512;
/** Frames per second at 16 kHz. */
const FPS = 16_000 / FRAME;

/** Feeds `seconds` of speech (p = 0.9) or silence (p = 0.05). */
function feed(seg: PauseSegmenter, seconds: number, speech: boolean, out: Span[], energy?: number) {
  const frames = Math.round(seconds * FPS);
  for (let i = 0; i < frames; i++) {
    const span = seg.push(speech ? 0.9 : 0.05, energy ?? (speech ? 0.2 : 0.001));
    if (span !== null) out.push(span);
  }
}

describe('cutting a take at pauses', () => {
  it('ends a phrase at a pause and keeps the next one apart', () => {
    const seg = new PauseSegmenter();
    const spans: Span[] = [];
    feed(seg, 1, false, spans);
    feed(seg, 2, true, spans);
    feed(seg, 1, false, spans);
    feed(seg, 1.5, true, spans);
    const rest = seg.finish(seg.position);
    if (rest !== null) spans.push(rest);

    const spoken = spans.filter((span) => span.speech);
    expect(spoken).toHaveLength(2);
    const [first, second] = spoken;
    // Leading silence is trimmed to a short lead-in (0.4 s).
    expect(first?.start).toBeGreaterThan(16_000 * 0.5);
    expect(first?.start).toBeLessThan(16_000 * 0.7);
    // The cut falls inside the pause, not inside a word.
    expect(first?.end).toBeGreaterThan(16_000 * 3);
    expect(first?.end).toBeLessThan(16_000 * 4);
    // The silence between phrases is dropped, save the next phrase's lead-in.
    expect(second?.start).toBeGreaterThanOrEqual(first?.end ?? 0);
    expect(second?.start).toBeGreaterThan(16_000 * 3.5);
    expect(second?.start).toBeLessThan(16_000 * 4);
    expect(second?.end).toBe(seg.position);
  });

  it('never decodes a span with too little speech', () => {
    const seg = new PauseSegmenter();
    const spans: Span[] = [];
    feed(seg, 0.1, true, spans);
    feed(seg, 1, false, spans);
    const rest = seg.finish(seg.position);
    if (rest !== null) spans.push(rest);
    expect(spans.every((span) => !span.speech)).toBe(true);
  });

  it('cuts a phrase that never pauses at its quietest moment', () => {
    const seg = new PauseSegmenter();
    const spans: Span[] = [];
    // 22 s loud, 0.2 s of quieter speech, then loud again: past the 25 s limit.
    feed(seg, 22, true, spans, 0.3);
    feed(seg, 0.2, true, spans, 0.01);
    feed(seg, 6, true, spans, 0.3);
    expect(spans).toHaveLength(1);
    const cut = spans[0];
    expect(cut?.speech).toBe(true);
    const seconds = (cut?.end ?? 0) / 16_000;
    expect(seconds).toBeGreaterThan(21.9);
    expect(seconds).toBeLessThan(22.3);
  });

  it('keeps every phrase, in order, without overlap', () => {
    const seg = new PauseSegmenter();
    const spans: Span[] = [];
    for (let i = 0; i < 5; i++) {
      feed(seg, 1.2, true, spans);
      feed(seg, 0.8, false, spans);
    }
    const rest = seg.finish(seg.position);
    if (rest !== null) spans.push(rest);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i]?.start).toBeGreaterThanOrEqual(spans[i - 1]?.end ?? 0);
    }
    expect(spans.at(-1)?.end).toBe(seg.position);
    expect(spans.filter((span) => span.speech)).toHaveLength(5);
  });
});
