/**
 * The sub-agents of a thread, read from its items.
 *
 * A sub-agent is a call of the `agent` category: each driver gives that
 * category only to a call that starts one (a call that waits for agents or
 * writes to them is something else). What the sub-agent does hangs under that
 * call through `parentItemId`, where the tool reports it; a tool that reports
 * none of its sub-agent's work still says what it was asked and what it gave.
 */
import type { Item, ToolCall } from '../../../shared/sessions';
import { actionName, repeatsAction } from '../../../shared/wording';
import type { ToolItem, WorkNode } from './model';

export type SubagentState = 'running' | 'done' | 'failed' | 'stopped';

export interface Subagent {
  /** The item id of the call that started it. */
  readonly id: string;
  readonly turnId: string | null;
  /** Its own name or description, as the tool gave it. */
  readonly name: string;
  /** Its type in the tool's own word (`Explore`, `general`), when the tool says. */
  readonly kind: string | null;
  /** What it was asked, as sent; `null` when the tool did not say, or said only its name. */
  readonly prompt: string | null;
  readonly state: SubagentState;
  /** What it is doing right now: its latest step, in one line. */
  readonly now: string | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** What it gave back, once it ended. */
  readonly result: string | null;
}

const KIND_KEYS = ['subagent_type', 'agent_type', 'persona', 'agent'] as const;
const PROMPT_KEYS = ['prompt', 'task', 'message', 'instructions', 'objective'] as const;

function fieldsOf(input: string): Readonly<Record<string, unknown>> | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function firstText(
  fields: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = fields[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

/** What it was asked and its type, from the call's input as the tool sent it. */
function askedOf(tool: ToolCall): { readonly kind: string | null; readonly prompt: string | null } {
  if (tool.detail?.type !== 'generic') return { kind: null, prompt: null };
  const { input } = tool.detail;
  const fields = fieldsOf(input);
  if (fields === null) {
    // Plain words (a prompt sent as it is), unless they are only the row's own title again.
    const text = input.trim();
    return { kind: null, prompt: text === '' || text === tool.title.trim() ? null : text };
  }
  const prompt = firstText(fields, PROMPT_KEYS);
  return {
    kind: firstText(fields, KIND_KEYS),
    prompt: prompt === null || prompt === tool.title.trim() ? null : prompt,
  };
}

function isAgent(item: Item): item is ToolItem {
  return item.kind === 'tool' && item.tool.category === 'agent';
}

/** The calls under each call, in the order they arrived. */
function childrenOf(items: readonly Item[]): Map<string, ToolItem[]> {
  const ids = new Set<string>();
  for (const item of items) if (item.kind === 'tool') ids.add(item.id);
  const map = new Map<string, ToolItem[]>();
  for (const item of items) {
    if (item.kind !== 'tool') continue;
    const parent = item.tool.parentItemId;
    if (parent === null || parent === item.id || !ids.has(parent)) continue;
    const list = map.get(parent);
    if (list === undefined) map.set(parent, [item]);
    else list.push(item);
  }
  return map;
}

/** Every call under `id`, deepest included, in the order they arrived. */
function descendants(id: string, children: ReadonlyMap<string, ToolItem[]>): ToolItem[] {
  const out: ToolItem[] = [];
  const walk = (parent: string, depth: number): void => {
    if (depth > 8) return;
    for (const child of children.get(parent) ?? []) {
      out.push(child);
      walk(child.id, depth + 1);
    }
  };
  walk(id, 0);
  return out.sort((a, b) => a.seq - b.seq);
}

function stepLine(tool: ToolCall): string {
  const name = actionName(tool.name);
  const title = tool.title.replace(/\s+/g, ' ').trim();
  return title === '' || repeatsAction(tool.name, title) ? name : `${name} ${title}`;
}

/** The turns that have ended, and how. */
function endedTurns(items: readonly Item[]): Map<string, 'interrupted' | 'ended'> {
  const ended = new Map<string, 'interrupted' | 'ended'>();
  for (const item of items) {
    if (item.kind !== 'turnEnd' || item.turnId === null) continue;
    ended.set(item.turnId, item.summary.status === 'interrupted' ? 'interrupted' : 'ended');
  }
  return ended;
}

/** Whether the thread's own calls started any sub-agent. */
export function hasSubagents(items: readonly Item[]): boolean {
  return items.some((item) => isAgent(item) && item.tool.parentItemId === null);
}

/** The sub-agents started by the thread's own calls (not by a sub-agent), in order. */
export function subagentsOf(items: readonly Item[]): Subagent[] {
  const children = childrenOf(items);
  const ended = endedTurns(items);
  const out: Subagent[] = [];
  for (const item of items) {
    if (!isAgent(item) || item.tool.parentItemId !== null) continue;
    const { tool } = item;
    const turn = item.turnId === null ? undefined : ended.get(item.turnId);
    const state: SubagentState =
      tool.status === 'running'
        ? turn === undefined
          ? 'running'
          : 'stopped'
        : tool.status === 'done'
          ? 'done'
          : turn === 'interrupted'
            ? 'stopped'
            : 'failed';
    const work = descendants(item.id, children);
    const current =
      state === 'running'
        ? ([...work].reverse().find((step) => step.tool.status === 'running') ?? work.at(-1))
        : undefined;
    const output = tool.detail?.type === 'generic' ? tool.detail.output : null;
    out.push({
      id: item.id,
      turnId: item.turnId,
      name: tool.title.trim() === '' ? actionName(tool.name) : tool.title.trim(),
      ...askedOf(tool),
      state,
      now: current === undefined ? null : stepLine(current.tool),
      startedAt: tool.startedAt,
      endedAt: tool.endedAt,
      result: state === 'running' || output === null || output.trim() === '' ? null : output.trim(),
    });
  }
  return out;
}

/** The turn under way: the last turn, while the thread runs and it has not ended. */
export function liveTurnOf(items: readonly Item[], running: boolean): string | null {
  if (!running) return null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined || item.turnId === null) continue;
    return item.kind === 'turnEnd' ? null : item.turnId;
  }
  return null;
}

export interface TurnSubagents {
  /** The sub-agents of the turn under way, finished ones too. */
  readonly list: readonly Subagent[];
  /** How many of them are at work. */
  readonly working: number;
}

const NONE: TurnSubagents = { list: [], working: 0 };

/** The sub-agents of the turn under way, and how many are at work. */
export function turnSubagents(items: readonly Item[], running: boolean): TurnSubagents {
  const turn = liveTurnOf(items, running);
  if (turn === null) return NONE;
  const list = subagentsOf(items).filter((agent) => agent.turnId === turn);
  if (list.length === 0) return NONE;
  return { list, working: list.filter((agent) => agent.state === 'running').length };
}

/** One sub-agent by the id of the call that started it. */
export function subagentById(items: readonly Item[], id: string): Subagent | null {
  return subagentsOf(items).find((agent) => agent.id === id) ?? null;
}

/** What a sub-agent did, as the rows the timeline draws: its calls, each with its own under it. */
export function subagentWork(items: readonly Item[], id: string): WorkNode[] {
  const children = childrenOf(items);
  const nodeOf = (item: ToolItem, depth: number): WorkNode => ({
    item,
    children:
      depth < 8 ? (children.get(item.id) ?? []).map((child) => nodeOf(child, depth + 1)) : [],
  });
  return (children.get(id) ?? []).map((child) => nodeOf(child, 0));
}
