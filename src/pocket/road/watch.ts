/**
 * What is open on the phone. The computer sends the words of a conversation, or of a terminal,
 * only while it is here: whoever draws one says so, and the few that may be followed at once go to
 * the ones that matter most.
 */
import { useEffect } from 'react';
import { POCKET_LIMITS } from '../../shared/pocket';
import { host } from '../host';
import { type Open, pick, type Rank } from './most';

const opened = new Set<Open>();
let told = '';
let timer: ReturnType<typeof setTimeout> | undefined;

function tell(): void {
  timer = undefined;
  const watch = {
    threadIds: pick(opened, 'thread', POCKET_LIMITS.watched),
    terminalIds: pick(opened, 'terminal', POCKET_LIMITS.watched),
  };
  const text = JSON.stringify(watch);
  if (text === told || host.status !== 'connected') return;
  told = text;
  host.call('pocket.watch', watch).catch(() => {
    told = '';
  });
}

const soon = (): void => {
  if (timer === undefined) timer = setTimeout(tell, 0);
};

/** Each time the way opens the computer knows nothing of the page yet. */
export function followWatch(): void {
  host.onStatus((status) => {
    if (status !== 'connected') return;
    told = '';
    tell();
  });
}

export function useOpen(kind: Open['kind'], id: string | null, rank: Rank): void {
  useEffect(() => {
    if (id === null) return;
    const open: Open = { kind, id, rank };
    opened.add(open);
    soon();
    return () => {
      opened.delete(open);
      soon();
    };
  }, [kind, id, rank]);
}
