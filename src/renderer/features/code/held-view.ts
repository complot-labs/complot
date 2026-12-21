/**
 * The view the thread screen draws. A thread whose conversation the app holds is drawn at
 * once, whole. One it must still read is not drawn empty over the picture on screen: the
 * screen keeps what it shows until the conversation is here, so the thread arrives with its
 * conversation in one frame, or for `HOLD_MS` at most, when the reading is slow.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useThreadItems } from '../thread/items';
import { useView, type View } from './state';

/** The longest the picture on screen stays while a thread's conversation is read. */
export const HOLD_MS = 250;

/**
 * What to draw: `wanted` when it can be drawn whole (it is no thread, its conversation is here,
 * it was just made by a Send and draws its message already, or `waited` says the hold ran out),
 * else what is drawn now (`drawn`; `null` when nothing is yet).
 */
export function shownView(
  wanted: View,
  drawn: View | null,
  loaded: boolean,
  waited: boolean,
): View | null {
  if (wanted.kind !== 'thread' || wanted.from !== undefined || loaded || waited) return wanted;
  return drawn;
}

/** The view to draw now (see `shownView`); `null` while there is nothing to draw yet. */
export function useShownView(): View | null {
  const wanted = useView();
  const reading = wanted.kind === 'thread' && wanted.from === undefined ? wanted.threadId : null;
  // Asked here, so the reading starts with the wish, not with the screen.
  const { loaded } = useThreadItems(reading);
  const [waited, setWaited] = useState<View | null>(null);
  const drawn = useRef<View | null>(null);
  const shown = shownView(wanted, drawn.current, loaded, waited === wanted);
  const holding = shown !== wanted;
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setWaited(wanted), HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding, wanted]);
  useLayoutEffect(() => {
    drawn.current = shown;
  }, [shown]);
  return shown;
}
