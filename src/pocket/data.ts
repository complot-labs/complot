/**
 * What the page follows of the computer: the window's own stores, started with only what a phone
 * shows. Nothing here keeps a copy of its own but the list of what waits in Agents.
 */

import { wireAgents } from '../renderer/features/agents/store';
import { followHost } from '../renderer/features/code/state';
import { followDesk } from '../renderer/features/desk/state';
import { setItemsPage } from '../renderer/features/thread/items';
import { createStore, useStore } from '../renderer/lib/store';
import type { AgentQuestion, AttentionItem } from '../shared/agents';
import type { ReplyDraft } from '../shared/presence';
import { host } from './host';

/** Items of a conversation read at a time: about three screens of a phone. */
const PAGE = 40;

const attention = createStore<readonly AttentionItem[]>([]);
export const useAttention = (): readonly AttentionItem[] => useStore(attention);
/** What waits in Agents was read once, or could not be. */
const asked = createStore(false);
export const useAttentionRead = (): boolean => useStore(asked);

const letters = createStore<ReadonlyMap<string, ReplyDraft>>(new Map());
/** The letters the agents prepared, by their id. */
export const useLetters = (): ReadonlyMap<string, ReplyDraft> => useStore(letters);
const LETTERS = 50;

export function putLetter(draft: ReplyDraft): void {
  letters.set((now) => new Map(now).set(draft.id, draft));
}

/** Questions that outlived the call that asked them come with the agents' own store. */
export const openQuestion = (question: AgentQuestion | undefined): question is AgentQuestion =>
  question !== undefined && (question.state === 'open' || question.state === 'waiting');

let started = false;

export function followComputer(): void {
  if (started) return;
  started = true;
  setItemsPage(PAGE);
  followHost({ archived: false, drafts: false });
  followDesk();
  wireAgents();
  const read = (): void => {
    host
      .call('agents.attention')
      .then(({ items }) => attention.set(items))
      .catch(() => undefined)
      .finally(() => asked.set(true));
    host
      .call('agents.drafts', { limit: LETTERS })
      .then((drafts) => letters.set(new Map(drafts.map((draft) => [draft.id, draft]))))
      .catch(() => undefined);
  };
  host.on('agents.attentionChanged', ({ items }) => attention.set(items));
  host.on('agents.draftChanged', putLetter);
  host.onStatus((status) => {
    if (status === 'connected') read();
  });
  if (host.status === 'connected') read();
}
