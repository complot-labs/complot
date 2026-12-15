import { useEffect } from 'react';
import { veils } from './shared';

/**
 * The veil behind a chat column. Lay it in the thread's stage, under the timeline: where the
 * shell draws the background (the translucent window), it dims it toward the surface behind the
 * column, the dock and the message box, eased out past the column's edges, and blurs it behind
 * the column itself; the background shows whole at the sides. Elsewhere it draws nothing.
 */
export function BackdropVeil() {
  useEffect(() => {
    veils.set(veils.get() + 1);
    return () => veils.set(veils.get() - 1);
  }, []);
  return (
    <>
      <div className="motif-veil-blur" aria-hidden="true" />
      <div className="motif-veil" aria-hidden="true" />
    </>
  );
}
