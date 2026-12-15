import { useSetting } from '../../../lib/settings';
import { useStore } from '../../../lib/store';
import { DrawnBackdrop } from './Backdrop';
import { useBackdropLook } from './settings';
import { stageNote } from './shared';

/**
 * The background behind the whole shell, in the translucent window: the base
 * that the sidebar and everything that floats are frosted over. Full on an
 * empty thread (which tells it where to stay clear), quieter behind reading.
 * Mount it first in the shell, which isolates its stacking.
 */
export function ShellBackdrop() {
  const material = useSetting('appearance.material');
  const look = useBackdropLook();
  const note = useStore(stageNote);
  if (material !== 'translucent' || !look.on) return null;
  return (
    <DrawnBackdrop
      {...look}
      quiet={note === undefined}
      calm={note?.calm ?? false}
      {...(note === undefined ? {} : { clearZones: note.zones })}
    />
  );
}
