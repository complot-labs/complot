/**
 * What the person opened or closed in a thread: work rows, groups, folded
 * notices. Rows of a long thread leave the page while they are off screen;
 * what was open has to be the same when they come back.
 */
import { useCallback, useState } from 'react';

/** Toggles kept; the oldest are forgotten first. */
const LIMIT = 4000;
const toggles = new Map<string, boolean>();

function remember(key: string, open: boolean): void {
  toggles.delete(key);
  toggles.set(key, open);
  if (toggles.size <= LIMIT) return;
  const oldest = toggles.keys().next();
  if (oldest.done !== true) toggles.delete(oldest.value);
}

/**
 * What the person chose for `key`, or `undefined` when they never touched it
 * (the caller's default applies). Without a key the choice lives and dies with
 * the component.
 */
export function useToggle(
  key: string | undefined,
): readonly [open: boolean | undefined, set: (open: boolean) => void] {
  const [open, setOpen] = useState<boolean | undefined>(() =>
    key === undefined ? undefined : toggles.get(key),
  );
  const set = useCallback(
    (next: boolean) => {
      if (key !== undefined) remember(key, next);
      setOpen(next);
    },
    [key],
  );
  return [open, set];
}

/** Forgets everything; for tests and for the gallery's "reset". */
export function resetToggles(): void {
  toggles.clear();
}

/** Opens or closes something ahead of time (a gallery specimen that should start open). */
export function presetToggle(key: string, open: boolean): void {
  remember(key, open);
}
