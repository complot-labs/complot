/**
 * What the sidebar and the thread screen read out of the mirrored data:
 * order, groups, titles, search. Pure functions.
 */
import type { ThreadWorkspace } from '../../../shared/code';
import { blockedReason, checksSettleIn, type PullRequestSummary } from '../../../shared/hosting';
import { ownWords } from '../../../shared/own-words';
import type { Project } from '../../../shared/projects';

import { type Thread, waitsForPerson } from '../../../shared/sessions';

import type { CodeData, PullRequestGlyph, View } from './state';

/** Pinned first, then the order the person gave them. */
export function orderedProjects(projects: readonly Project[]): Project[] {
  return [...projects].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.createdAt - b.createdAt,
  );
}

/** `needs`: the person has to do something. `working`: a turn runs, or the worktree is being made. */
export type Attention = 'needs' | 'working' | null;

export function attentionOf(thread: Thread, workspace: ThreadWorkspace | undefined): Attention {
  if (thread.archivedAt !== null) return null;
  if (waitsForPerson(thread) || thread.state === 'failed' || workspace?.state === 'failed') {
    return 'needs';
  }
  if (thread.state === 'running' || workspace?.state === 'preparing') return 'working';
  return null;
}

/**
 * How a pull request stands: what is left to do comes before what merely is. Ready is what the
 * code host's own rules say (`blockedReason`): never while a check runs, nor in the first moments
 * after a push, when there are none yet because nobody has started them.
 */
export function pullRequestGlyph(
  pullRequest: PullRequestSummary,
  now: number = Date.now(),
): PullRequestGlyph {
  if (pullRequest.state === 'merged') return 'merged';
  if (pullRequest.state === 'closed') return 'closed';
  if (pullRequest.mergeable === false || pullRequest.mergeableState === 'dirty') return 'conflicts';
  if (pullRequest.checks.state === 'failed') return 'failed';
  if (pullRequest.reviewDecision === 'changesRequested') return 'changes';
  if (pullRequest.draft) return 'draft';
  return pullRequest.mergeableState === 'clean' &&
    blockedReason(pullRequest) === null &&
    checksSettleIn(pullRequest, now) === 0
    ? 'ready'
    : 'open';
}

/** The same on its thread's line: it is not ready while the thread holds changes it lacks. */
export function pullOnLine(
  pullRequest: PullRequestGlyph | undefined,
  workspace: ThreadWorkspace | undefined,
): PullRequestGlyph | undefined {
  return pullRequest === 'ready' && (workspace?.changes?.files ?? 0) > 0 ? 'open' : pullRequest;
}

/** When the thread was last worked in. */
export function activityOf(thread: Thread, workspace: ThreadWorkspace | undefined): number {
  return workspace?.activeAt ?? thread.updatedAt;
}

const TITLE_MAX = 80;

/** The thread's title; before it has one, the first line of the message that waits to be sent. */
export function titleOf(
  thread: Thread,
  workspace: ThreadWorkspace | undefined,
  placeholder: string,
): string {
  const title = thread.title.trim();
  if (title !== '') return title;
  // Its words, never the names of what it attaches: of pictures alone it is not named here.
  const message = workspace?.pending ?? null;
  const words = message === null ? '' : ownWords(message.text, message.attachments);
  const line = words.trim().split('\n')[0]?.trim() ?? '';
  return line === '' ? placeholder : line.slice(0, TITLE_MAX);
}

export function projectIdOf(thread: Thread, workspace: ThreadWorkspace | undefined): string | null {
  if (workspace !== undefined) return workspace.projectId;
  return thread.scope.kind === 'project' ? thread.scope.projectId : null;
}

/** The folder a thread works in; null while its worktree does not exist. */
export function folderOf(thread: Thread, workspace: ThreadWorkspace | undefined): string | null {
  return workspace === undefined ? thread.cwd : workspace.folder;
}

export interface ProjectGroup {
  readonly project: Project;
  readonly threads: readonly Thread[];
  /** Archived threads of the project that the list leaves out. */
  readonly hidden: number;
}

export interface Grouped {
  readonly groups: readonly ProjectGroup[];
  /** Threads with no project, or whose project is gone. */
  readonly loose: readonly Thread[];
  readonly needs: readonly Thread[];
  readonly working: readonly Thread[];
}

/**
 * The sidebar's lists: pinned threads first, then the ones last set to work; archived last. The
 * order is the places' (`CodeData.places`): it changes when the person sends something, never
 * because a turn ended somewhere.
 */
export function groupThreads(data: CodeData, showArchived: boolean): Grouped {
  const byProject = new Map<string, Thread[]>();
  const hidden = new Map<string, number>();
  const loose: Thread[] = [];
  const needs: Thread[] = [];
  const working: Thread[] = [];
  const known = new Set(data.projects.map((project) => project.id));
  const rank = (thread: Thread): number => {
    return data.places?.get(thread.id) ?? activityOf(thread, data.workspaces.get(thread.id));
  };
  const order = (a: Thread, b: Thread): number => {
    const archived = Number(a.archivedAt !== null) - Number(b.archivedAt !== null);
    if (archived !== 0) return archived;
    const pinned =
      Number(data.workspaces.get(b.id)?.pinned === true) -
      Number(data.workspaces.get(a.id)?.pinned === true);
    return pinned !== 0 ? pinned : rank(b) - rank(a);
  };
  for (const thread of data.threads.values()) {
    const workspace = data.workspaces.get(thread.id);
    const attention = attentionOf(thread, workspace);
    if (attention === 'needs') needs.push(thread);
    else if (attention === 'working') working.push(thread);
    const projectId = projectIdOf(thread, workspace);
    if (thread.archivedAt !== null && !showArchived) {
      if (projectId !== null) hidden.set(projectId, (hidden.get(projectId) ?? 0) + 1);
      continue;
    }
    if (projectId === null || !known.has(projectId)) {
      loose.push(thread);
      continue;
    }
    const list = byProject.get(projectId);
    if (list === undefined) byProject.set(projectId, [thread]);
    else list.push(thread);
  }
  const recent = (a: Thread, b: Thread): number => rank(b) - rank(a);
  return {
    groups: orderedProjects(data.projects).map((project) => ({
      project,
      threads: (byProject.get(project.id) ?? []).sort(order),
      hidden: hidden.get(project.id) ?? 0,
    })),
    loose: loose.sort(order),
    needs: needs.sort(recent),
    working: working.sort(recent),
  };
}

/** Thread ids in the order the sidebar lists them, folded projects left out. */
export function listedThreads(grouped: Grouped, collapsed: readonly string[]): string[] {
  const ids: string[] = [];
  for (const group of grouped.groups) {
    if (collapsed.includes(group.project.id)) continue;
    for (const thread of group.threads) ids.push(thread.id);
  }
  for (const thread of grouped.loose) ids.push(thread.id);
  return ids;
}

/** The thread `step` places after (or before) the current one; wraps around. */
export function neighbor(
  ids: readonly string[],
  current: string | null,
  step: 1 | -1,
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return (step === 1 ? ids[0] : ids.at(-1)) ?? null;
  return ids[(at + step + ids.length) % ids.length] ?? null;
}

/** Every id between two rows of the list, both included. */
export function rangeBetween(ids: readonly string[], from: string, to: string): string[] {
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export type SearchHit =
  | { readonly kind: 'project'; readonly project: Project }
  | { readonly kind: 'thread'; readonly thread: Thread; readonly project: Project | null };

const HITS = 50;

/**
 * Projects by name, threads by title, what they last said, branch and project.
 * Every word of the query has to be there. Titles before the rest, then the
 * most recently worked in.
 */
export function search(data: CodeData, query: string, placeholder: string): SearchHit[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return [];
  const has = (text: string): boolean => words.every((word) => text.includes(word));
  const projects = new Map(data.projects.map((project) => [project.id, project]));
  const hits: SearchHit[] = [];
  for (const project of orderedProjects(data.projects)) {
    if (has(project.name.toLowerCase())) hits.push({ kind: 'project', project });
  }
  const threads: { thread: Thread; project: Project | null; inTitle: boolean; at: number }[] = [];
  for (const thread of data.threads.values()) {
    const workspace = data.workspaces.get(thread.id);
    const project = projects.get(projectIdOf(thread, workspace) ?? '') ?? null;
    const title = titleOf(thread, workspace, placeholder).toLowerCase();
    const rest = `${thread.preview ?? ''} ${workspace?.branch ?? ''} ${project?.name ?? ''}`;
    const inTitle = has(title);
    if (!inTitle && !has(`${title} ${rest.toLowerCase()}`)) continue;
    threads.push({ thread, project, inTitle, at: activityOf(thread, workspace) });
  }
  threads.sort(
    (a, b) =>
      Number(a.thread.archivedAt !== null) - Number(b.thread.archivedAt !== null) ||
      Number(b.inTitle) - Number(a.inTitle) ||
      b.at - a.at,
  );
  for (const { thread, project } of threads) hits.push({ kind: 'thread', thread, project });
  return hits.slice(0, HITS);
}

/**
 * The tool of what the section shows: the open thread's, or the one chosen in the composer of
 * the thread not yet started (`chosenForNew`, as `resolveChoices` settles it).
 */
export function toolOnScreen(
  data: CodeData,
  view: View,
  chosenForNew: string | null,
): string | null {
  if (view.kind === 'thread') {
    const thread = data.threads.get(view.threadId);
    if (thread !== undefined) return thread.providerId;
  }
  return chosenForNew;
}
