import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CastPicture, PhoneCasts, REST_MS } from './phone-casts';

let sent: string[];
let stills: string[];
let still: string | null;
let frame: (data: string) => void;
let followed: Map<string, number>;
let casts: PhoneCasts;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  stills = [];
  still = 'still';
  followed = new Map();
  casts = new PhoneCasts({
    follow: (id, _tabId, width, onFrame) => {
      followed.set(id, width);
      frame = (data) => onFrame(data, 1280, 800);
    },
    unfollow: (id) => followed.delete(id),
    still: async (tabId): Promise<CastPicture | null> => {
      stills.push(tabId);
      return still === null ? null : { tabId, data: still, width: 1280, height: 800 };
    },
    send: (_id, picture) => sent.push(picture.data),
    perSecond: 5,
  });
});
afterEach(() => {
  casts.stopAll();
  vi.useRealTimers();
});

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('a page on its way to a phone', () => {
  it('sends one picture at a time, and then the newest alone', async () => {
    casts.start('look', 'tab', 780);
    frame('one');
    expect(sent).toEqual([]);
    casts.ready('look');
    expect(sent).toEqual(['one']);
    frame('two');
    frame('three');
    await pass(100);
    expect(sent).toEqual(['one']);
    casts.ready('look');
    await pass(100);
    expect(sent).toEqual(['one', 'three']);
  });

  it('sends no more in a second than it may, however quick the phone is', async () => {
    casts.start('look', 'tab', 780);
    for (let at = 0; at < 50; at++) {
      frame(`frame ${at}`);
      casts.ready('look');
      await pass(20);
    }
    expect(sent.length).toBeLessThanOrEqual(6);
  });

  it('sends a good still once the page rests, and then nothing until it changes', async () => {
    casts.start('look', 'tab', 780);
    casts.ready('look');
    await pass(REST_MS);
    expect(sent).toEqual(['still']);
    casts.ready('look');
    await pass(10_000);
    expect(stills).toHaveLength(1);
    frame('moved');
    expect(sent.at(-1)).toBe('moved');
    // The same picture again, as taking a still may cause, is no change.
    frame('moved');
    casts.ready('look');
    await pass(REST_MS + 300);
    frame('moved');
    await pass(10_000);
    expect(stills).toHaveLength(2);
    expect(sent).toEqual(['still', 'moved', 'still']);
  });

  it('does nothing for a look that is over', async () => {
    casts.start('look', 'tab', 780);
    expect(casts.watches('tab')).toBe(true);
    casts.stop('look');
    expect(casts.watches('tab')).toBe(false);
    frame('late');
    casts.ready('look');
    await pass(10_000);
    expect(followed.size).toBe(0);
    expect([sent, stills]).toEqual([[], []]);
  });

  it('goes on at another width without a picture more than was asked for', async () => {
    casts.start('look', 'tab', 780);
    casts.ready('look');
    await pass(REST_MS);
    casts.start('look', 'tab', 1400);
    expect(followed.get('look')).toBe(1400);
    await pass(REST_MS);
    expect(sent).toHaveLength(1);
    casts.ready('look');
    expect(sent).toHaveLength(2);
  });
});
