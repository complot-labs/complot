import { useEffect, useState } from 'react';

/**
 * A terminal costs a few frames to make (its emulator, its place on the graphics card). A page of
 * six that comes on screen draws at once with its heads and wells, and the emulators are made one
 * after the other, each in a frame of its own: no frame waits for all of them.
 */
const waiting: (() => void)[] = [];
let running = false;

/** After the next picture; a window that draws none (it is hidden) goes on by itself. */
function afterPicture(run: () => void): void {
  let done = false;
  const once = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    run();
  };
  const timer = setTimeout(once, 100);
  const frame = requestAnimationFrame(() => setTimeout(once));
}

function next(): void {
  const go = waiting.shift();
  if (go === undefined) {
    running = false;
    return;
  }
  go();
  afterPicture(next);
}

/** True from its turn on, and for good. `asked`: it is on screen and stands still. */
export function useTurn(asked: boolean, atOnce: boolean): boolean {
  const [had, setHad] = useState(asked && atOnce);
  useEffect(() => {
    if (had || !asked) return;
    const go = (): void => setHad(true);
    waiting.push(go);
    if (!running) {
      running = true;
      afterPicture(next);
    }
    return () => {
      const at = waiting.indexOf(go);
      if (at >= 0) waiting.splice(at, 1);
    };
  }, [asked, had]);
  return had;
}
