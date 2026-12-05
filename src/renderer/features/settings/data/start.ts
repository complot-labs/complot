/**
 * The data the pages read lives in small stores that fill in while the dialog
 * is open: each one registers a starter here, and the dialog runs them when it
 * mounts. A starter returns its own undo.
 */
type Starter = () => () => void;

const starters: Starter[] = [];

export function onSettingsOpen(starter: Starter): void {
  starters.push(starter);
}

/** Starts every store; the returned function stops them (the dialog closed). */
export function ensureSettingsData(): () => void {
  const stops = starters.map((start) => {
    try {
      return start();
    } catch {
      return () => {};
    }
  });
  return () => {
    for (const stop of stops) stop();
  };
}
