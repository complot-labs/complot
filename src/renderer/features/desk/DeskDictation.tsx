import { useRef } from 'react';
import { useWhileVisible } from '../shell';
import { RecorderStrip } from '../voice/RecorderStrip';
import { useDictation } from '../voice/useDictation';
import { terminalWithKeys } from './actions';
import { programOf } from './programs';

/**
 * Dictation into the terminal with the keys: what is said lands at its prompt, as a paste, and is
 * never sent. While it listens, the strip every message box has stands over the terminals.
 */
export function DeskDictation() {
  /** The terminal a take began in: its words go there, wherever the keys went meanwhile. */
  const begun = useRef<string | null>(null);
  const dictation = useDictation({
    onText: (text) => {
      const program = programOf(begun.current ?? '') ?? programOf(terminalWithKeys()?.id ?? '');
      program?.view.paste(text);
      program?.view.focus();
    },
  });
  if (dictation.phase === 'idle') begun.current = null;
  else begun.current ??= terminalWithKeys()?.id ?? null;
  const { claim } = dictation;
  useWhileVisible('terminals', claim, [claim]);
  if (!dictation.active) return null;
  return (
    <div className="desk-dictation ui-glass" data-weight="thick">
      <RecorderStrip dictation={dictation} />
    </div>
  );
}
