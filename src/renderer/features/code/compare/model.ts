/**
 * What the screens of one request on several tools read, as plain functions:
 * the state of a run, the group's name, which tools may take a run, the rows
 * of a project in the sidebar, and which two runs a file is shown for.
 */
import { isBeingMade, type ThreadWorkspace } from '../../../../shared/code';
import type { CompareFile, GroupRun, RunGroup, RunResult } from '../../../../shared/code-groups';
import {
  type ProviderLimits,
  type ProviderStatus,
  type Thread,
  waitsForPerson,
} from '../../../../shared/sessions';

export type RunState =
  | 'preparing'
  | 'working'
  | 'needs'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'archived'
  | 'notStarted'
  | 'gone';

export function runState(
  run: GroupRun,
  thread: Thread | undefined,
  workspace: ThreadWorkspace | undefined,
): RunState {
  if (run.threadId === null) return 'notStarted';
  if (thread === undefined) return 'gone';
  if (thread.archivedAt !== null) return 'archived';
  if (workspace !== undefined && isBeingMade(workspace)) return 'preparing';
  if (workspace?.state === 'failed') {
    return workspace.failure?.code === 'code.cancelled' ? 'stopped' : 'failed';
  }
  if (waitsForPerson(thread)) return 'needs';
  if (thread.state === 'running') return 'working';
  if (thread.state === 'failed') return 'failed';
  return 'done';
}

/** How many lines of a run's last answer its card shows. */
export const ANSWER_LINES = 4;

/**
 * The first lines of an answer as words on a card: its Markdown marks left
 * out (emphasis, code ticks and fences, heading hashes), a list item kept as
 * one line. Null when nothing is left.
 */
export function answerLines(text: string, count = ANSWER_LINES): string | null {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^```.*$/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+/, '• ')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/`([^`]*)`/g, '$1')
      .trim();
    if (line === '') continue;
    lines.push(line);
    if (lines.length === count) break;
  }
  return lines.length === 0 ? null : lines.join('\n');
}

/** A run that is still at work: its time keeps counting. */
export const isBusy = (state: RunState): boolean =>
  state === 'preparing' || state === 'working' || state === 'needs';

/** What there is of a run to keep: nothing before its first change or its first answer. */
export function canKeep(state: RunState, result: RunResult | undefined): boolean {
  if (state === 'preparing' || state === 'archived' || state === 'gone') return false;
  return result !== undefined && (result.totals.files > 0 || result.answer !== null);
}

/** The group's name: a run's written title once it has one, else the request's first line. */
export function groupTitle(
  group: RunGroup,
  threads: ReadonlyMap<string, Thread>,
  placeholder: string,
): string {
  for (const run of group.runs) {
    const thread = run.threadId === null ? undefined : threads.get(run.threadId);
    if (
      thread !== undefined &&
      thread.titleSource !== 'placeholder' &&
      thread.title.trim() !== ''
    ) {
      return thread.title.trim();
    }
  }
  return group.title === '' ? placeholder : group.title;
}

/** The tool is at its plan's limit (a figure that says so, or a turn it refused on its limit). */
export function atLimit(
  providerId: string,
  limits: readonly ProviderLimits[] | undefined,
): boolean {
  const entry = limits?.find((candidate) => candidate.providerId === providerId);
  return entry !== undefined && (entry.state === 'reached' || entry.refusal != null);
}

/** The tools a run may be added on: ready, and not at their plan's limit. */
export function runnableTools(
  providers: readonly ProviderStatus[],
  limits: readonly ProviderLimits[] | undefined,
): ProviderStatus[] {
  return providers.filter(
    (provider) => provider.state === 'ready' && !atLimit(provider.id, limits),
  );
}

export type SidebarEntry<T extends { readonly id: string }> =
  | { readonly kind: 'thread'; readonly thread: T }
  | { readonly kind: 'group'; readonly group: RunGroup; readonly threads: readonly T[] };

/**
 * A project's threads as the sidebar lists them: the runs of a group stand
 * together under it, where its first listed run would stand; every other
 * thread keeps its place. A run whose thread is not listed (archived while
 * archived threads are hidden) is not drawn; a group with none is not either.
 */
export function sidebarEntries<T extends { readonly id: string }>(
  threads: readonly T[],
  groupOf: ReadonlyMap<string, { readonly group: RunGroup }>,
): SidebarEntry<T>[] {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const placed = new Set<string>();
  const out: SidebarEntry<T>[] = [];
  for (const thread of threads) {
    const member = groupOf.get(thread.id);
    if (member === undefined) {
      out.push({ kind: 'thread', thread });
      continue;
    }
    if (placed.has(member.group.id)) continue;
    placed.add(member.group.id);
    const runs = member.group.runs.flatMap((run) => {
      const listed = run.threadId === null ? undefined : byId.get(run.threadId);
      return listed === undefined ? [] : [listed];
    });
    out.push({ kind: 'group', group: member.group, threads: runs });
  }
  return out;
}

/**
 * The two runs a file is shown for side by side: the pair the person picked
 * while both are still runs of the group, else the first two runs that
 * touched the file, else the one that did beside the first other run. Null
 * with fewer than two runs.
 */
export function pairFor(
  runIds: readonly string[],
  file: CompareFile | null,
  picked: readonly [string, string] | null,
): readonly [string, string] | null {
  if (runIds.length < 2) return null;
  if (picked !== null && picked[0] !== picked[1] && runIds.includes(picked[0])) {
    if (runIds.includes(picked[1])) return picked;
  }
  const touched = runIds.filter((id) => file !== null && file.byRun[id] !== undefined);
  const order = [...touched, ...runIds.filter((id) => !touched.includes(id))];
  return [order[0] as string, order[1] as string];
}
