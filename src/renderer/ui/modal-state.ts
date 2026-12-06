import { useEffect } from 'react';

/** What is open now: any dialog of the kit, and whether one of them dims the app behind it. */
export interface ModalState {
  readonly open: boolean;
  readonly veiled: boolean;
}

let open = 0;
let veils = 0;
let told: ModalState = { open: false, veiled: false };
const listeners = new Set<(state: ModalState) => void>();

/** True while any dialog of the kit is open; global shortcuts stand down. */
export function isModalOpen(): boolean {
  return open > 0;
}

/**
 * Tells when the first dialog opens and when the last one closes, and the same for the scrim.
 * One dialog that closes as another opens (a confirmation after a form) is one stretch: the
 * change is told once the commit that made it has settled.
 */
export function onModalChange(listener: (state: ModalState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function settle(): void {
  queueMicrotask(() => {
    const now: ModalState = { open: open > 0, veiled: veils > 0 };
    if (now.open === told.open && now.veiled === told.veiled) return;
    told = now;
    for (const listener of [...listeners]) listener(now);
  });
}

/**
 * Counts a dialog as open for as long as `active` is true. `veil` says it lays the scrim over
 * the app (every dialog does; the palette, which dims nothing, does not).
 */
export function useModalFlag(active: boolean, veil = true): void {
  useEffect(() => {
    if (!active) return;
    open++;
    if (veil) veils++;
    settle();
    return () => {
      open--;
      if (veil) veils--;
      settle();
    };
  }, [active, veil]);
}
