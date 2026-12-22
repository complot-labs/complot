/**
 * What the person can do to an agent, as calls to the host. A call that
 * fails says why in a toast, in the host's own words.
 */
import type { Agent, AgentPatch } from '../../../shared/agents';
import { RpcError } from '../../../shared/rpc/errors';
import type { Attachment } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { toast } from '../../ui/Toast';
import { drawMessage } from '../thread/items';
import { agentsStore, chooseThread, closeCreate, selectAgent } from './store';
import { agentsStrings } from './strings';

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * A refusal that is the agent's state and no failure: it is paused. The roster
 * and the room already say so, with Resume, so nothing more is shown.
 */
export function isPausedRefusal(error: unknown): boolean {
  return error instanceof RpcError && error.code === 'agents.paused';
}

/** Shows why a call failed; returns `undefined` so it can end a `catch`. */
export function fail(error: unknown): undefined {
  if (isPausedRefusal(error)) return undefined;
  toast({ text: messageOf(error), tone: 'error' });
  return undefined;
}

const KEEP: AgentPatch = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  providerId: null,
  controls: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
};

/** Changes some fields of an agent; the rest stay as they are. */
export function updateAgent(id: string, change: Partial<AgentPatch>): Promise<Agent | undefined> {
  return host.call('agents.update', { id, patch: { ...KEEP, ...change } }).catch(fail);
}

export function setPaused(agent: Agent, paused: boolean): Promise<Agent | undefined> {
  return host.call(paused ? 'agents.pause' : 'agents.resume', { id: agent.id }).catch(fail);
}

export async function duplicateAgent(agent: Agent): Promise<void> {
  try {
    const copy = await host.call('agents.duplicate', { id: agent.id });
    selectAgent(copy.id);
    toast(currentStrings(agentsStrings).duplicated(copy.name));
  } catch (error) {
    fail(error);
  }
}

export function reorderAgents(ids: readonly string[]): Promise<unknown> {
  return host.call('agents.reorder', { ids }).catch(fail);
}

/** Hands a file's content to the browser's own "save" so the person chooses where it goes. */
function saveFile(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportAgent(
  agent: Agent,
  include: { readonly memories: boolean; readonly routines: boolean; readonly files: boolean },
): Promise<void> {
  try {
    const file = await host.call('agents.exportAgent', { id: agent.id, ...include });
    saveFile(file.fileName, file.content);
    toast(currentStrings(agentsStrings).exported(file.fileName));
  } catch (error) {
    fail(error);
  }
}

/** Asks for an exported file and makes a new agent from it. */
export function importAgent(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file === undefined) return;
    void file
      .text()
      .then((content) => host.call('agents.importAgent', { content }))
      .then((agent) => {
        // The dialog it was asked from has nothing left to do.
        closeCreate();
        selectAgent(agent.id);
        toast(currentStrings(agentsStrings).imported(agent.name));
      })
      .catch(fail);
  });
  input.click();
}

/** Sends the person's words to an agent's conversation (`null`: its main one). */
export async function sendToAgent(
  agentId: string,
  threadId: string | null,
  text: string,
  whenBusy: 'auto' | 'queue' | 'steer' = 'auto',
  /** Pictures and files from the field: they go to the agent's tool its own way, as in Code. */
  attachments: readonly Attachment[] = [],
): Promise<void> {
  // At rest, its conversation has the message in the next frame, as a thread in Code does.
  const drawn =
    threadId !== null && atRest(agentId, threadId)
      ? drawMessage(threadId, text, attachments)
      : null;
  try {
    const { queuedId } = await host.call('agents.send', {
      agentId,
      threadId,
      text,
      whenBusy,
      attachments: [...attachments],
      ...(drawn === null ? {} : { drawn: drawn.ids }),
    });
    drawn?.settle(queuedId === null);
  } catch (error) {
    drawn?.settle(false);
    throw error;
  }
  // The first message of an agent creates its main conversation: show that one.
  if (threadId === null && agentsStore.get().chosenThread[agentId] !== undefined) {
    chooseThread(agentId, null);
  }
}

/** Whether a message to this conversation starts a turn: nothing runs in it and nothing waits. */
function atRest(agentId: string, threadId: string): boolean {
  const thread = (agentsStore.get().conversations[agentId] ?? []).find(
    (entry) => entry.thread.id === threadId,
  )?.thread;
  if (thread === undefined || thread.queued.length > 0) return false;
  return thread.state !== 'running' && thread.state !== 'waiting';
}

/** The app's first message to a new agent, which then introduces itself in its main conversation. */
export async function greetAgent(agentId: string): Promise<void> {
  await host.call('agents.greet', { agentId });
  if (agentsStore.get().chosenThread[agentId] !== undefined) chooseThread(agentId, null);
}

/** The conversation was seen: it is not unread any more. */
export function markRead(threadId: string): void {
  void host
    .call('sessions.updateThread', {
      id: threadId,
      title: null,
      controls: null,
      cwd: null,
      archived: null,
      unread: false,
    })
    .catch(() => undefined);
}
