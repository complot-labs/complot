import { useEffect } from 'react';

let open = 0;

/** True while any dialog of the kit is open; global shortcuts stand down. */
export function isModalOpen(): boolean {
  return open > 0;
}

/** Counts a dialog as open for as long as `active` is true. */
export function useModalFlag(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    open++;
    return () => {
      open--;
    };
  }, [active]);
}
