/**
 * Seams: the places where features that are not this one plug in. Each is a
 * named slot with nothing behind it until its owner registers.
 *
 *   - the taskbar badge: `agentSeams.onNeedsYouCount` hands the number of
 *     agents waiting for the person to whoever shows it (main draws a badge);
 *   - notifications: `agentSeams.onNeedsPerson` says when an agent starts
 *     waiting for the person while the window is not focused, for the
 *     notifications feature to show; a clicked notification calls
 *     `agentSeams.openAgent`;
 *   - dictation: `agentSeams.registerDictation` fills the microphone slot of
 *     the conversation's composer.
 */
import type { ReactNode } from 'react';
import { createStore, useStore } from '../../lib/store';
import { shell } from '../shell';
import type { Verb } from './model';
import { verbOf } from './model';
import { agentsStore, chooseThread, needsYouCount, selectAgent } from './store';

export interface NeedsPerson {
  readonly agentId: string;
  readonly name: string;
  /** What the person is asked to do. */
  readonly verb: Verb;
  /** The conversation it is about. */
  readonly threadId: string | null;
}

export interface DictationTarget {
  readonly agentId: string;
  /** Writes into the composer at the caret, as if typed. */
  readonly insertText: (text: string) => void;
}

/** Draws the microphone in the composer; while it records it may return the lane that replaces Send. */
export type DictationSeam = (target: DictationTarget) => ReactNode;

const dictation = createStore<DictationSeam | null>(null);
const needsPerson = new Set<(event: NeedsPerson) => void>();

let watching = false;

/** Starts telling the listeners when an agent begins to wait for the person. */
function watch(): void {
  if (watching) return;
  watching = true;
  let before = agentsStore.get().statuses;
  agentsStore.subscribe(() => {
    const state = agentsStore.get();
    if (state.statuses === before) return;
    const was = before;
    before = state.statuses;
    if (document.hasFocus() || needsPerson.size === 0) return;
    for (const agent of state.agents) {
      const status = state.statuses[agent.id];
      const verb = verbOf(status);
      if (verb === null || status === undefined) continue;
      if (verbOf(was[agent.id]) === verb && was[agent.id]?.threadId === status.threadId) continue;
      const event = { agentId: agent.id, name: agent.name, verb, threadId: status.threadId };
      for (const listener of [...needsPerson]) listener(event);
    }
  });
}

export const agentSeams = {
  /** The taskbar badge: called now and on every change with how many agents wait for the person. */
  onNeedsYouCount(listener: (count: number) => void): () => void {
    let last = needsYouCount(agentsStore.get());
    listener(last);
    return agentsStore.subscribe(() => {
      const next = needsYouCount(agentsStore.get());
      if (next === last) return;
      last = next;
      listener(next);
    });
  },

  /** Notifications: an agent started waiting for the person and the window is not focused. */
  onNeedsPerson(listener: (event: NeedsPerson) => void): () => void {
    needsPerson.add(listener);
    watch();
    return () => needsPerson.delete(listener);
  },

  /** Shows an agent's conversation: where a clicked notification lands. */
  openAgent(agentId: string, threadId: string | null = null): void {
    shell.showSection('agents');
    selectAgent(agentId);
    if (threadId !== null) chooseThread(agentId, threadId);
  },

  /** Dictation: fills the microphone slot of the composer. Returns the undo. */
  registerDictation(seam: DictationSeam): () => void {
    dictation.set(() => seam);
    return () => {
      if (dictation.get() === seam) dictation.set(null);
    };
  },
};

export function useDictation(): DictationSeam | null {
  return useStore(dictation);
}
