/**
 * Trying a turn again that failed or was stopped, the same from its room and from the list of
 * what waits: the person's own message is sent as it was, a routine runs again, a task the chief
 * handed out is given to the same agent again, and a hello is asked for again.
 */
import type { Attachment, Item } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { greetAgent, sendToAgent } from './actions';
import { retryOf } from './model';
import { routineRetryOf } from './reading/fold';
import { teamStore } from './team';

export type Again = { readonly turnId: string } & (
  | { readonly kind: 'say'; readonly text: string; readonly attachments: readonly Attachment[] }
  | { readonly kind: 'routine'; readonly routineId: string }
  | { readonly kind: 'task'; readonly id: string }
  | { readonly kind: 'greeting' }
);

/**
 * How the last turn of a conversation is tried again; `null` when it went well, or when it is
 * not the person's to try (a plan tries its own tasks again; an answer has nothing to repeat).
 */
export function againOf(items: readonly Item[], ofPlan: (taskId: string) => boolean): Again | null {
  const said = retryOf(items);
  if (said !== null) return { kind: 'say', ...said };
  const routine = routineRetryOf(items);
  if (routine !== null) return { kind: 'routine', ...routine };
  const end = items.findLast((item) => item.kind === 'turnEnd' || item.kind === 'user');
  if (end?.kind !== 'turnEnd' || end.summary.status === 'completed' || end.turnId === null) {
    return null;
  }
  const { turnId } = end;
  const started = items.find((item) => item.kind === 'user' && item.turnId === turnId);
  const origin = started?.kind === 'user' ? (started.origin ?? null) : null;
  if (origin?.kind === 'greeting') return { kind: 'greeting', turnId };
  const about = origin?.kind === 'agent' ? (origin.about ?? null) : null;
  if (about?.kind !== 'delegation' || about.direction !== 'task' || ofPlan(about.id)) return null;
  return { kind: 'task', turnId, id: about.id };
}

const ofPlan = (taskId: string): boolean => teamStore.get().delegations[taskId]?.plan === true;

/** What the room offers under a turn that did not end well. */
export const roomAgain = (items: readonly Item[]): Again | null => againOf(items, ofPlan);

export async function tryAgain(agentId: string, threadId: string | null, again: Again) {
  switch (again.kind) {
    case 'say':
      return sendToAgent(agentId, threadId, again.text, 'auto', again.attachments);
    case 'routine':
      await host.call('agents.runRoutine', { id: again.routineId });
      return;
    case 'task':
      await host.call('agents.taskAgain', { id: again.id, to: null });
      return;
    case 'greeting':
      return greetAgent(agentId);
  }
}

/** Tries an agent's last turn again from outside its room; `false`: there is nothing to try. */
export async function tryAgainFrom(agentId: string, threadId: string): Promise<boolean> {
  const page = await host.call('sessions.items', { threadId, beforeSeq: null, limit: 200 });
  const again = roomAgain(page.items);
  if (again === null) return false;
  await tryAgain(agentId, threadId, again);
  return true;
}
