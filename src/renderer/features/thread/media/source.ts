import { useEffect, useState } from 'react';
import { thumbWidth } from '../../../../shared/media';
import { useThread } from '../context';

/**
 * Box sizes, in CSS pixels: the row under a group of steps, an opened step, under an answer, a
 * file card, and what the person attached to a message (the composer's tile, the same before
 * and after it is sent).
 */
export const BOX = {
  strip: { width: 64, height: 48 },
  step: { width: 176, height: 120 },
  answer: { width: 152, height: 112 },
  card: { width: 72, height: 54 },
  tile: { width: 64, height: 64 },
} as const;

export type BoxSize = keyof typeof BOX;

/** The width to ask a thumbnail at, for a box covered edge to edge on this screen. */
export function thumbPixels(size: BoxSize): number {
  const box = BOX[size];
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  // A thumbnail fits a square; covering a box cuts a wide picture at its sides,
  // so its height decides: ask wide enough for a 16:9 picture to cover it.
  return thumbWidth(Math.ceil(Math.max(box.width, (box.height * 16) / 9) * ratio));
}

/**
 * A URL the page may load for a picture of the thread: a thumbnail of about
 * `width` pixels when given, the file itself otherwise. A local file goes
 * through the caller (`mediaSrc`, or the older `imageSrc`); `data:` and
 * `blob:` load as they are; a remote address never loads by itself.
 * `undefined` while the caller reads it, or when it cannot.
 */
export function useImageSrc(path: string, width: number | null = null): string | undefined {
  const { actions } = useThread();
  const [loaded, setLoaded] = useState<{ path: string; src: string | undefined } | null>(null);
  const own = /^(?:data:image\/|blob:)/i.test(path);
  const remote = /^https?:\/\//i.test(path);
  const answer =
    own || remote || path === ''
      ? undefined
      : (actions.mediaSrc?.(path, width) ?? actions.imageSrc?.(path));
  // The caller may need a moment to read the file: the chip shows until it has.
  const pending = answer instanceof Promise ? answer : null;
  useEffect(() => {
    if (pending === null) return;
    let live = true;
    const settle = (src: string | undefined): void => {
      if (live) setLoaded({ path, src });
    };
    pending.then(settle, () => settle(undefined));
    return () => {
      live = false;
    };
  }, [pending, path]);
  if (own) return path;
  if (remote || answer === undefined) return undefined;
  if (typeof answer === 'string') return answer;
  return loaded?.path === path ? loaded.src : undefined;
}
