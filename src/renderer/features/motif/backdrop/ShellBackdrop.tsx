import { useEffect } from 'react';
import { useSetting } from '../../../lib/settings';
import { useStore } from '../../../lib/store';
import { Backdrop } from './Backdrop';
import { useBackdropLook } from './settings';
import { stageNote, veils } from './shared';

/**
 * The background behind the whole shell, in the translucent window: the base
 * that the sidebar and everything that floats are frosted over. Full on an
 * empty thread (which tells it where to stay clear) and behind a conversation,
 * where it draws the column's veil itself; quieter behind anything else. While it is there the
 * root carries `data-backdrop` (`glow` or `picture`), which shows the veils.
 * Mount it first in the shell, which isolates its stacking.
 */
export function ShellBackdrop() {
  const material = useSetting('appearance.material');
  const look = useBackdropLook();
  const note = useStore(stageNote);
  const veil = useStore(veils).at(-1);
  const shown = material === 'translucent' && look.on;
  const kind = look.kind === 'picture' && look.picture !== '' ? 'picture' : 'glow';

  useEffect(() => {
    if (!shown) return;
    const root = document.documentElement;
    root.dataset.backdrop = kind;
    return () => {
      delete root.dataset.backdrop;
    };
  }, [shown, kind]);

  if (!shown) return null;
  return (
    <Backdrop
      {...look}
      quiet={note === undefined && veil === undefined}
      {...(veil === undefined ? {} : { veil })}
      calm={note?.calm ?? false}
      {...(note === undefined ? {} : { clearZones: note.zones })}
    />
  );
}
