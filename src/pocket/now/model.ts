/**
 * What the first screen holds: what waits for the person, then what works, then what is done and
 * was not seen. Pure, so its order is tested.
 */
import type { AgentsState } from '../../renderer/features/agents/store';
import { activityOf, attentionOf } from '../../renderer/features/code/derive';
import type { CodeData } from '../../renderer/features/code/state';
import type { DeskData } from '../../renderer/features/desk/state';
import type { Agent, AttentionItem } from '../../shared/agents';
import type { DeskTerminal } from '../../shared/desk';
import type { Item, Thread } from '../../shared/sessions';

export type Entry =
  | { readonly kind: 'thread'; readonly key: string; readonly thread: Thread; readonly at: number }
  | {
      readonly kind: 'terminal';
      readonly key: string;
      readonly terminal: DeskTerminal;
      readonly at: number;
    }
  | {
      readonly kind: 'agent';
      readonly key: string;
      readonly agent: Agent;
      /** What it waits for; null in the other lists. */
      readonly item: AttentionItem | null;
      readonly at: number;
    };

export interface NowLists {
  readonly needs: readonly Entry[];
  readonly working: readonly Entry[];
  readonly done: readonly Entry[];
}

/**
 * When each thing began to wait, as it was first seen here. Its place comes from that and never
 * moves: what arrives lands under the rest, not under the finger that is about to press.
 */
export type Since = Map<string, number>;

export function nowLists(
  code: CodeData,
  desk: DeskData,
  agents: AgentsState,
  attention: readonly AttentionItem[],
  since: Since,
): NowLists {
  const needs: Entry[] = [];
  const working: Entry[] = [];
  const done: Entry[] = [];
  const waits = (entry: Entry): void => {
    const at = since.get(entry.key) ?? entry.at;
    since.set(entry.key, at);
    needs.push({ ...entry, at });
  };
  for (const thread of code.threads.values()) {
    if (thread.archivedAt !== null) continue;
    const workspace = code.workspaces.get(thread.id);
    const at = activityOf(thread, workspace);
    const entry: Entry = { kind: 'thread', key: `thread ${thread.id}`, thread, at };
    const state = attentionOf(thread, workspace);
    if (state === 'needs') waits({ ...entry, at: thread.lapsed?.at ?? thread.updatedAt });
    else if (state === 'working') working.push(entry);
    else if (thread.unread) done.push(entry);
  }
  for (const terminal of desk.terminals.values()) {
    const at = terminal.activeAt;
    const entry: Entry = { kind: 'terminal', key: `terminal ${terminal.id}`, terminal, at };
    if (terminal.state === 'needs') waits(entry);
    // A plain shell that runs a server all day is no work of anybody's.
    else if (terminal.state === 'working' && terminal.tool !== null) working.push(entry);
    else if (terminal.unread && terminal.tool !== null) done.push(entry);
  }
  const byId = new Map(agents.agents.map((agent) => [agent.id, agent]));
  for (const item of attention) {
    const agent = byId.get(item.agentId);
    if (agent !== undefined) {
      waits({ kind: 'agent', key: `agent ${item.key}`, agent, item, at: item.since });
    }
  }
  for (const agent of agents.agents) {
    const status = agents.statuses[agent.id];
    const threads = agents.conversations[agent.id] ?? [];
    const at = threads.reduce((last, { thread }) => Math.max(last, thread.updatedAt), 0);
    const entry: Entry = { kind: 'agent', key: `agent ${agent.id}`, agent, item: null, at };
    if (status?.state === 'working') working.push(entry);
    else if (status?.state === 'doneUnread') done.push(entry);
  }
  const waiting = new Set(needs.map((entry) => entry.key));
  for (const key of [...since.keys()]) if (!waiting.has(key)) since.delete(key);
  const latest = (a: Entry, b: Entry): number => b.at - a.at;
  return {
    needs: needs.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key)),
    working: working.sort(latest),
    done: done.sort(latest),
  };
}

/** The step under way in a conversation, as its last item says it; null: nothing to say yet. */
export function stepNow(items: readonly Item[]): Item | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index] as Item;
    if (item.kind === 'turnEnd' || item.kind === 'user') return null;
    if (item.kind === 'tool' && item.tool.status === 'running') return item;
    if (item.kind === 'text' || item.kind === 'reasoning') return item;
  }
  return null;
}
