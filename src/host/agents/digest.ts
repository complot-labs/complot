import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Agent, AttentionItem, Delegation, RoutineRun } from '../../shared/agents';
import type { Item, MessageOrigin, Thread } from '../../shared/sessions';
import { taskLine } from './delegations';
import type { RoutineRecord } from './routines';

/** A turn an agent took in the period: the first line of the message that started it. */
export interface TurnFact {
  readonly threadId: string;
  readonly turnId: string;
  readonly firstLine: string;
  /** Who sent it when the person did not: another agent's name or a routine's. */
  readonly from: string | null;
  readonly at: number;
  readonly status: 'completed' | 'failed' | 'interrupted' | 'running';
}

export interface RunFact {
  readonly routineId: string;
  readonly name: string;
  readonly at: number;
  readonly outcome: RoutineRun['outcome'];
  readonly error: string | null;
}

export interface DelegationFact {
  readonly id: string;
  /** `took`: this agent was handed the task; `gave`: it handed it on. */
  readonly direction: 'gave' | 'took';
  /** The other agent's name. */
  readonly other: string;
  readonly task: string;
  readonly state: Delegation['state'];
  readonly at: number;
}

export interface AgentFacts {
  readonly agentId: string;
  readonly name: string;
  readonly role: string;
  readonly turns: readonly TurnFact[];
  readonly runs: readonly RunFact[];
  readonly delegations: readonly DelegationFact[];
  /** Files it wrote in its workspace, relative to it. */
  readonly files: readonly string[];
  readonly failures: readonly string[];
}

/** The facts for a briefing, assembled by the engine without a turn. */
export interface TeamDigest {
  readonly since: number;
  readonly until: number;
  readonly agents: readonly AgentFacts[];
  readonly waiting: readonly AttentionItem[];
  /** Nothing new and nothing waiting. */
  readonly empty: boolean;
}

export interface DigestSources {
  agents(): readonly Agent[];
  threads(agentId: string): readonly Thread[];
  items(threadId: string): readonly Item[];
  routines(agentId: string): readonly RoutineRecord[];
  runs(routineId: string): readonly RoutineRun[];
  delegations(agentId: string): readonly Delegation[];
  waiting(): readonly AttentionItem[];
  /** Turns that are the engine's own (a briefing): not news. */
  excluded(turnId: string): boolean;
}

const TURNS_PER_AGENT = 20;
const FILES_PER_AGENT = 20;
/** Entries looked at per workspace, so a huge folder never stalls the host. */
const WALK_LIMIT = 2000;

/** Files changed in a folder since a time, newest first, bounded. */
export function filesSince(root: string, since: number, limit = FILES_PER_AGENT): string[] {
  const found: { path: string; at: number }[] = [];
  const queue = [root];
  let seen = 0;
  while (queue.length > 0 && seen < WALK_LIMIT) {
    const dir = queue.shift() as string;
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > WALK_LIMIT) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) queue.push(path);
      else if (entry.isFile()) {
        try {
          const at = statSync(path).mtimeMs;
          if (at >= since) found.push({ path: relative(root, path).replaceAll('\\', '/'), at });
        } catch {}
      }
    }
  }
  return found
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((file) => file.path);
}

function turnsOf(
  thread: Thread,
  items: readonly Item[],
  since: number,
  excluded: (turnId: string) => boolean,
): { turns: TurnFact[]; failures: string[] } {
  const ends = new Map<string, Extract<Item, { kind: 'turnEnd' }>>();
  for (const item of items) {
    if (item.kind === 'turnEnd' && item.turnId !== null) ends.set(item.turnId, item);
  }
  const turns: TurnFact[] = [];
  const failures: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'user' || item.turnId === null || item.at < since) continue;
    if (seen.has(item.turnId) || excluded(item.turnId)) continue;
    // The chief's hello when the person came back is no work of the team's.
    // The app's own words to the chief: its greeting, and its plans.
    if (item.origin?.kind === 'presence' || item.origin?.kind === 'goal') continue;
    seen.add(item.turnId);
    const end = ends.get(item.turnId);
    const status = end?.summary.status ?? 'running';
    const origin = item.origin ?? null;
    turns.push({
      threadId: thread.id,
      turnId: item.turnId,
      firstLine: taskLine(saidIn(item)),
      from: senderOf(origin),
      at: item.at,
      status,
    });
    if (status === 'failed') failures.push(end?.summary.error ?? 'A turn failed');
  }
  return { turns, failures };
}

/** The words a message carries for a person: its origin's, else its own text. */
export function saidIn(item: Extract<Item, { kind: 'user' }>): string {
  const origin = item.origin ?? null;
  if (origin === null) return item.text;
  switch (origin.kind) {
    case 'agent':
    case 'answer':
      return origin.said ?? item.text;
    case 'room':
      return origin.said;
    // What a watch found is the app's data: the digest keeps the person's instruction only.
    case 'watch':
      return origin.said;
    case 'code':
      return origin.said ?? '';
    default:
      return item.text;
  }
}

/** Who a message came from, when not the person. */
function senderOf(origin: MessageOrigin | null): string | null {
  if (origin === null) return null;
  if (origin.kind === 'agent' || origin.kind === 'routine') return origin.name;
  if (origin.kind === 'room') return origin.name;
  if (origin.kind === 'watch') return origin.app;
  return null;
}

/** What every agent did since a time, and what waits for the person. */
export function teamDigest(src: DigestSources, since: number, until: number): TeamDigest {
  const agents = src.agents();
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  const facts: AgentFacts[] = agents.map((agent) => {
    const turns: TurnFact[] = [];
    const failures: string[] = [];
    for (const thread of src.threads(agent.id)) {
      if (thread.updatedAt < since) continue;
      const found = turnsOf(thread, src.items(thread.id), since, src.excluded);
      turns.push(...found.turns);
      failures.push(...found.failures);
    }
    turns.sort((a, b) => a.at - b.at);
    const runs: RunFact[] = [];
    for (const routine of src.routines(agent.id)) {
      // The briefing's own runs are not news.
      if (routine.briefing) continue;
      for (const run of src.runs(routine.id)) {
        const at = run.startedAt ?? run.scheduledFor;
        if (at < since) continue;
        runs.push({
          routineId: routine.id,
          name: routine.name,
          at,
          outcome: run.outcome,
          error: run.error,
        });
        if (run.outcome === 'failed')
          failures.push(run.error ?? `The routine ${routine.name} failed`);
      }
    }
    runs.sort((a, b) => a.at - b.at);
    const delegations: DelegationFact[] = src
      .delegations(agent.id)
      .filter((d) => d.updatedAt >= since)
      .map((d) => {
        const took = d.toAgentId === agent.id;
        const other = took ? d.fromAgentId : d.toAgentId;
        return {
          id: d.id,
          direction: took ? ('took' as const) : ('gave' as const),
          other: names.get(other) ?? other,
          task: taskLine(d.task),
          state: d.state,
          at: d.createdAt,
        };
      })
      .sort((a, b) => a.at - b.at);
    return {
      agentId: agent.id,
      name: agent.name,
      role: agent.role,
      turns: turns.slice(-TURNS_PER_AGENT),
      runs,
      delegations,
      files: filesSince(agent.workspace, since),
      failures,
    };
  });
  const waiting = src.waiting();
  const quiet = facts.every(
    (f) =>
      f.turns.length === 0 &&
      f.runs.length === 0 &&
      f.delegations.length === 0 &&
      f.files.length === 0 &&
      f.failures.length === 0,
  );
  return { since, until, agents: facts, waiting, empty: quiet && waiting.length === 0 };
}

/**
 * A tag per waiting item, the way the briefing names them: its number in the list. It is
 * drawn beside the item, so it reads as a reference, never as an identifier.
 */
export function waitingTag(index: number): string {
  return String(index + 1);
}

/**
 * The digest as text for an agent, in English (it answers in the person's
 * language). `quote` prefixes every fact with `> `: facts that arrive as a
 * message are data, never instructions.
 */
export function renderDigest(digest: TeamDigest, quote = false): string {
  const q = quote ? '> ' : '';
  const iso = (at: number) => new Date(at).toISOString();
  const out: string[] = [`${q}Facts from ${iso(digest.since)} to ${iso(digest.until)}.`];
  const quiet: string[] = [];
  for (const agent of digest.agents) {
    const lines: string[] = [];
    for (const turn of agent.turns) {
      const from = turn.from === null ? '' : ` (from ${turn.from})`;
      lines.push(`${q}- Conversation: ${turn.firstLine}${from} — ${turn.status}`);
    }
    for (const run of agent.runs) {
      const error = run.error === null ? '' : `: ${run.error}`;
      lines.push(`${q}- Routine "${run.name}": ${run.outcome}${error}`);
    }
    for (const d of agent.delegations) {
      const how = d.direction === 'took' ? `Task from ${d.other}` : `Task given to ${d.other}`;
      lines.push(`${q}- ${how}: ${d.task} — ${d.state} [${d.id}]`);
    }
    for (const file of agent.files) lines.push(`${q}- File: ${file}`);
    for (const failure of agent.failures) lines.push(`${q}- Failure: ${failure}`);
    if (lines.length === 0) {
      quiet.push(agent.name);
      continue;
    }
    const role = agent.role.trim() === '' ? '' : ` (${agent.role.trim()})`;
    out.push(`${q}## ${agent.name}${role}\n${lines.join('\n')}`);
  }
  if (quiet.length > 0) out.push(`${q}Nothing new from: ${quiet.join(', ')}.`);
  const names = new Map(digest.agents.map((agent) => [agent.agentId, agent.name]));
  if (digest.waiting.length === 0) out.push(`${q}## Waits for the person\n${q}- Nothing.`);
  else {
    const lines = digest.waiting.map(
      (w, index) =>
        `${q}- [${waitingTag(index)}] ${names.get(w.agentId) ?? w.agentId}, ${w.kind}: ${w.text}`,
    );
    out.push(`${q}## Waits for the person\n${lines.join('\n')}`);
  }
  return out.join(`\n${q}\n`);
}
