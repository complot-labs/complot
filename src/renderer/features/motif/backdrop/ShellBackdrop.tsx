import { useEffect, useRef, useState } from 'react';
import { useSetting } from '../../../lib/settings';
import { useStore } from '../../../lib/store';
import { Backdrop } from './Backdrop';
import { useBackdropLook } from './settings';
import { type StageNote, stageNote } from './shared';

/**
 * The background behind the whole shell, in the translucent window, on the new-thread screen
 * only: the base the sidebar is frosted over while an empty thread is on screen (it tells it
 * where to stay clear). A conversation, Agents and Settings have none: when the empty thread
 * goes (the first message, another screen) the background dissolves and is released. It starts
 * under the window's strip, which stays plain (motif.css). Mount it first in the shell, which
 * isolates its stacking.
 */
export function ShellBackdrop() {
  const material = useSetting('appearance.material');
  const look = useBackdropLook();
  const note = useStore(stageNote);
  // The last note stays while the background leaves, so it dissolves from where the box was.
  const [last, setLast] = useState<StageNote | undefined>(note);
  const [mounted, setMounted] = useState(note !== undefined);
  // A new empty thread while the last one's background is still leaving starts a fresh one.
  const [generation, setGeneration] = useState(0);
  const before = useRef(note);

  useEffect(() => {
    const was = before.current;
    before.current = note;
    if (note === undefined) return;
    setLast(note);
    if (was === undefined) {
      setMounted(true);
      setGeneration((count) => count + 1);
    }
  }, [note]);

  if (material !== 'translucent' || !look.on || !mounted || last === undefined) return null;
  return (
    <Backdrop
      key={generation}
      {...look}
      calm={last.calm}
      clearZones={last.zones}
      leaving={note === undefined}
      onGone={() => setMounted(false)}
    />
  );
}
