/**
 * What the Code section knows: projects, threads, where each thread works and
 * what is on screen. It mirrors the host and follows its events; the host
 * stays the source of truth.
 */
import type { ThreadWorkspace } from '../../../shared/code';
import { checksSettleIn } from '../../../shared/hosting';
import type { Project } from '../../../shared/projects';
import type {
  Attachment,
  DrawnIds,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../../shared/sessions';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { markLaunch } from '../../lib/launch';
import { getSetting, setSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';
import type { WorkspaceChoice } from '../composer';
import { orderedProjects, pullRequestGlyph } from './derive';

/**
 * How a thread's pull request stands, as its row in the sidebar says it: what is left to do comes
 * before what merely is.
 */
export type PullRequestGlyph =
  | 'conflicts'
  | 'failed'
  | 'changes'
  | 'ready'
  | 'open'
  | 'draft'
  | 'merged'
  | 'closed';

export interface CodeData {
  /** The first reading from the host arrived. */
  readonly ready: boolean;
  readonly projects: readonly Project[];
  /** Threads of projects and threads with no project; never an agent's. */
  readonly threads: ReadonlyMap<string, Thread>;
  readonly workspaces: ReadonlyMap<string, ThreadWorkspace>;
  readonly providers: readonly ProviderStatus[];
  readonly pullRequests: ReadonlyMap<string, PullRequestGlyph>;
  /**
   * When each thread took its place in the list: as it was first seen, then each time a turn
   * begins. A turn that ends moves nothing, so a row stays under the pointer while others work.
   * Absent for a thread: when it was last worked in.
   */
  readonly places?: ReadonlyMap<string, number>;
}

export const codeData = createStore<CodeData>({
  ready: false,
  projects: [],
  threads: new Map(),
  workspaces: new Map(),
  providers: [],
  pullRequests: new Map(),
});

export function useCodeData(): CodeData {
  return useStore(codeData);
}

/** Applies a change; one that changes nothing tells nobody (a removal's events after the row left). */
const patch = (change: Partial<CodeData>): void => {
  codeData.set((previous) => {
    for (const key of Object.keys(change) as (keyof CodeData)[]) {
      if (previous[key] !== change[key]) return { ...previous, ...change };
    }
    return previous;
  });
};

function withEntry<V>(
  map: ReadonlyMap<string, V>,
  key: string,
  value: V | undefined,
): ReadonlyMap<string, V> {
  if (value === undefined && !map.has(key)) return map;
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

/** A thread the host just made, known here before its events arrive. */
export function adopt(thread: Thread, workspace: ThreadWorkspace): void {
  const data = codeData.get();
  patch({
    threads: data.threads.has(thread.id)
      ? data.threads
      : withEntry(data.threads, thread.id, thread),
    workspaces: data.workspaces.has(thread.id)
      ? data.workspaces
      : withEntry(data.workspaces, thread.id, workspace),
  });
}

// ------------------------------------------------------------------ view

/** What the main area shows: the thread that has not started, or one thread. */
export type View =
  | { readonly kind: 'new' }
  | {
      readonly kind: 'thread';
      readonly threadId: string;
      /** The draft this thread was just made from by a Send in it: the box keeps what it holds. */
      readonly from?: string;
    }
  /** One request sent to several tools: its runs side by side (`features/code/compare`). */
  | { readonly kind: 'group'; readonly groupId: string }
  /** Every thread in progress, over all projects (`features/code/board`). */
  | { readonly kind: 'board' };

export const view = createStore<View>({ kind: 'new' });

export function useView(): View {
  return useStore(view);
}

export function activeThreadId(): string | null {
  const current = view.get();
  return current.kind === 'thread' ? current.threadId : null;
}

/**
 * Shows a thread, or the new-thread screen with `null`. Remembered for the next start. `from`:
 * the draft whose Send just made this thread, so the message box keeps what was typed since.
 */
export function setView(threadId: string | null, from?: string): void {
  const current = view.get();
  if (threadId === null) {
    if (current.kind !== 'new') view.set({ kind: 'new' });
  } else if (current.kind !== 'thread' || current.threadId !== threadId) {
    view.set(
      from === undefined ? { kind: 'thread', threadId } : { kind: 'thread', threadId, from },
    );
  }
  if (getSetting('code.lastThread') !== (threadId ?? '')) {
    void setSetting('code.lastThread', threadId ?? '');
  }
}

/**
 * The first message of a thread, from the Send that starts it until the thread's own conversation
 * is here: the screen draws it in the next frame, where it will stay, while the host makes the
 * thread. `threadId`: the thread it became, once there is one.
 */
export interface Starting {
  readonly ids: DrawnIds;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  readonly at: number;
  readonly threadId: string | null;
}

export const starting = createStore<Starting | null>(null);

// --------------------------------------------------- the thread to start

/** What the person chose for the thread that has not started. `undefined`: not chosen, use the default. */
export interface Choices {
  /** `null`: no project, the thread gets a folder of its own. */
  readonly projectId: string | null | undefined;
  readonly providerId: string | undefined;
  /** Values of the tool's controls, by control id. `undefined`: what was last used with that tool. */
  readonly controls: Readonly<Record<string, string>> | undefined;
}

export const choices = createStore<Choices>({
  projectId: undefined,
  providerId: undefined,
  controls: undefined,
});

export interface Resolved {
  readonly project: Project | null;
  /** The project is a repository: a worktree is possible. */
  readonly canWorktree: boolean;
  /**
   * The project was added a moment ago and its folder is still being read: a
   * thread started now gets what its settings say once that is known.
   */
  readonly reading: boolean;
  readonly workspace: WorkspaceChoice;
  /** The branch a new worktree starts from; null: the remote's default branch. */
  readonly baseRef: string | null;
  readonly provider: ProviderStatus | null;
}

export function resolveChoices(
  data: CodeData,
  chosen: Choices,
  lastProject: string,
  lastProvider: string,
): Resolved {
  const usable = orderedProjects(data.projects).filter((project) => project.exists);
  const project =
    chosen.projectId === null
      ? null
      : (usable.find((entry) => entry.id === chosen.projectId) ??
        usable.find((entry) => entry.id === lastProject) ??
        usable[0] ??
        null);
  const canWorktree = project?.git.isRepository === true;
  const reading = project !== null && project.git.detectedAt === 0;
  const ready = data.providers.filter((provider) => provider.state === 'ready');
  const provider =
    data.providers.find((entry) => entry.id === chosen.providerId) ??
    ready.find((entry) => entry.id === lastProvider) ??
    ready[0] ??
    data.providers[0] ??
    null;
  return {
    project,
    canWorktree,
    reading,
    workspace: canWorktree ? (project?.settings.defaultWorkspace ?? 'root') : 'root',
    baseRef: canWorktree ? (project?.settings.baseBranch ?? null) : null,
    provider,
  };
}

/** The tool controls of what is on screen, for the commands that change them from elsewhere. */
export interface ScreenControls {
  readonly controls: readonly SessionControl[];
  readonly change: (controlId: string, value: string) => void;
}

export const screenControls = createStore<ScreenControls | null>(null);

// --------------------------------------------------------------- drafts

const drafts = new Map<string, unknown>();
/** The key of the draft of the thread that has not started. */
export const NEW_DRAFT = 'new';

export function draftOf(key: string): unknown {
  return drafts.get(key);
}

export function setDraft(key: string, draft: unknown): void {
  if (draft === null || draft === undefined) {
    if (!drafts.delete(key)) return;
  } else {
    drafts.set(key, draft);
  }
  host.call('code.setDraft', { key, draft: draft ?? null }).catch((error: unknown) => {
    reportError('error', error);
  });
}

// ------------------------------------------------------------ selection

/** Threads picked with Ctrl or Shift in the sidebar, for archive and delete. */
export const selection = createStore<ReadonlySet<string>>(new Set());

export function clearSelection(): void {
  if (selection.get().size > 0) selection.set(new Set());
}

// ----------------------------------------------------------------- ahead

/**
 * Shows at once what a press makes true (a new name, a pin, an archive), before the host has
 * said so. The host's own word about the thread follows and wins.
 */
export function showThread(threadId: string, change: Partial<Thread>): void {
  const thread = codeData.get().threads.get(threadId);
  if (thread === undefined) return;
  patch({ threads: withEntry(codeData.get().threads, threadId, { ...thread, ...change }) });
}

/** The same for where a thread works. */
export function showWorkspace(threadId: string, change: Partial<ThreadWorkspace>): void {
  const workspace = codeData.get().workspaces.get(threadId);
  if (workspace === undefined) return;
  patch({
    workspaces: withEntry(codeData.get().workspaces, threadId, { ...workspace, ...change }),
  });
}

/** The same for projects: `change` gives what differs for each, or nothing. */
export function showProjects(change: (project: Project) => Partial<Project> | null): void {
  let changed = false;
  const projects = codeData.get().projects.map((project) => {
    const next = change(project);
    if (next === null) return project;
    changed = true;
    return { ...project, ...next };
  });
  if (changed) patch({ projects });
}

// --------------------------------------------------------------- leaving

/**
 * What the person removed a moment ago. It is off the screen at once; until the host has
 * answered, nothing it still says about these (a turn that ends as its thread goes, a reading
 * that lands late) puts them back.
 */
const leavingProjects = new Set<string>();
const leavingThreads = new Set<string>();

/**
 * Takes threads, and a project with them, off the screen now. What it returns is called once
 * the host has answered; with `failed`, everything is read again so what stayed comes back.
 */
export function dismiss(
  projectId: string | null,
  threadIds: readonly string[],
): (failed: boolean) => void {
  if (projectId !== null) leavingProjects.add(projectId);
  for (const id of threadIds) leavingThreads.add(id);
  const data = codeData.get();
  const threads = new Map(data.threads);
  const workspaces = new Map(data.workspaces);
  for (const id of threadIds) {
    threads.delete(id);
    workspaces.delete(id);
  }
  patch({
    projects:
      projectId === null
        ? data.projects
        : data.projects.filter((project) => project.id !== projectId),
    threads,
    workspaces,
  });
  if (threadIds.some((id) => selection.get().has(id))) {
    const next = new Set(selection.get());
    for (const id of threadIds) next.delete(id);
    selection.set(next);
  }
  return (failed) => {
    if (projectId !== null) leavingProjects.delete(projectId);
    for (const id of threadIds) leavingThreads.delete(id);
    if (failed) void load();
  };
}

// ------------------------------------------------------------- following

/** The places the threads have now, with one for every thread that has none yet. */
function placed(
  threads: ReadonlyMap<string, Thread>,
  workspaces: ReadonlyMap<string, ThreadWorkspace>,
): ReadonlyMap<string, number> {
  const known = codeData.get().places ?? new Map<string, number>();
  let next: Map<string, number> | null = null;
  for (const [id, thread] of threads) {
    if (known.has(id)) continue;
    next ??= new Map(known);
    next.set(id, workspaces.get(id)?.activeAt ?? thread.updatedAt);
  }
  return next ?? known;
}

const atWork = (thread: Thread | undefined): boolean =>
  thread?.state === 'running' || thread?.state === 'waiting';

const isCodeThread = (thread: Thread): boolean => thread.scope.kind !== 'agent';

function mergeThreads(archived: boolean, list: readonly Thread[]): void {
  const next = new Map<string, Thread>();
  // The other half (archived or not) stays as it is.
  for (const [id, thread] of codeData.get().threads) {
    if ((thread.archivedAt !== null) !== archived) next.set(id, thread);
  }
  for (const thread of list) {
    if (isCodeThread(thread) && !leavingThreads.has(thread.id)) next.set(thread.id, thread);
  }
  patch({ threads: next });
}

/** What a page that shows less leaves out of its reading (a phone: no archive, no drafts of the window's). */
export interface Reads {
  readonly archived: boolean;
  readonly drafts: boolean;
}
let reads: Reads = { archived: true, drafts: true };

let loads = 0;

/** Reads everything again. Each answer is applied as it arrives, so events that follow it win. */
async function load(): Promise<void> {
  const run = ++loads;
  const guard =
    <T>(apply: (value: T) => void) =>
    (value: T): void => {
      if (run === loads) apply(value);
    };
  const quiet = (error: unknown): void => reportError('error', error);
  await Promise.all([
    host.call('projects.list').then(
      guard((projects) => {
        patch({ projects: projects.filter((project) => !leavingProjects.has(project.id)) });
      }),
    ),
    host
      .call('sessions.threads', { scope: null, archived: false })
      .then(guard((list) => mergeThreads(false, list))),
    reads.archived &&
      host
        .call('sessions.threads', { scope: null, archived: true })
        .then(guard((list) => mergeThreads(true, list))),
    host.call('code.workspaces').then(
      guard((list) => {
        const staying = list.filter((workspace) => !leavingThreads.has(workspace.threadId));
        patch({ workspaces: new Map(staying.map((workspace) => [workspace.threadId, workspace])) });
      }),
    ),
    host.call('sessions.providers').then(guard((providers) => patch({ providers }))),
    reads.drafts &&
      host.call('code.drafts').then(
        guard((stored) => {
          drafts.clear();
          for (const [key, draft] of Object.entries(stored)) drafts.set(key, draft);
        }),
      ),
    // Pull requests are another domain's: when it is not there, rows simply have no such glyph.
    host
      .call('hosting.links', { threadId: null })
      .then(
        guard((links) => {
          const known = new Map(codeData.get().pullRequests);
          for (const link of links) {
            if (link.state === 'watching' && !known.has(link.threadId))
              known.set(link.threadId, 'open');
          }
          patch({ pullRequests: known });
        }),
      )
      .catch(() => undefined),
  ]).catch(quiet);
  if (run !== loads) return;
  if (!codeData.get().ready) {
    // The thread that was on screen comes back, if it is still there.
    const last = getSetting('code.lastThread');
    const thread = codeData.get().threads.get(last);
    if (thread !== undefined && thread.archivedAt === null)
      view.set({ kind: 'thread', threadId: last });
    patch({ ready: true });
    markLaunch('lists');
  }
  const { threads, workspaces } = codeData.get();
  patch({ places: placed(threads, workspaces) });
}

let following = false;
/** The pull requests looked at again once their checks had time to start. */
const settling = new Map<string, ReturnType<typeof setTimeout>>();

/** Starts mirroring the host. Safe to call more than once. */
export function followHost(only: Reads = reads): void {
  if (following) return;
  following = true;
  reads = only;
  host.on('projects.changed', (project) => {
    if (leavingProjects.has(project.id)) return;
    const projects = codeData.get().projects;
    const at = projects.findIndex((entry) => entry.id === project.id);
    // Said again as it already stands here (every project is, after a reorder): nothing to draw.
    if (at >= 0 && JSON.stringify(projects[at]) === JSON.stringify(project)) return;
    patch({
      projects:
        at < 0
          ? [...projects, project]
          : projects.map((entry, index) => (index === at ? project : entry)),
    });
  });
  host.on('projects.removed', ({ id }) => {
    patch({ projects: codeData.get().projects.filter((project) => project.id !== id) });
  });
  host.on('sessions.threadChanged', (thread) => {
    if (!isCodeThread(thread) || leavingThreads.has(thread.id)) return;
    const data = codeData.get();
    const threads = withEntry(data.threads, thread.id, thread);
    const begins = atWork(thread) && !atWork(data.threads.get(thread.id));
    const places = placed(threads, data.workspaces);
    patch({ threads, places: begins ? withEntry(places, thread.id, Date.now()) : places });
  });
  host.on('sessions.threadRemoved', ({ id }) => {
    patch({
      threads: withEntry(codeData.get().threads, id, undefined),
      places: withEntry(codeData.get().places ?? new Map(), id, undefined),
      pullRequests: withEntry(codeData.get().pullRequests, id, undefined),
    });
    if (selection.get().has(id)) {
      const next = new Set(selection.get());
      next.delete(id);
      selection.set(next);
    }
    if (activeThreadId() === id) setView(null);
  });
  host.on('sessions.providersChanged', (providers) => patch({ providers }));
  host.on('code.workspaceChanged', (workspace) => {
    if (leavingThreads.has(workspace.threadId)) return;
    patch({ workspaces: withEntry(codeData.get().workspaces, workspace.threadId, workspace) });
  });
  host.on('code.workspaceRemoved', ({ threadId }) => {
    patch({ workspaces: withEntry(codeData.get().workspaces, threadId, undefined) });
    drafts.delete(threadId);
  });
  host.on('hosting.pullRequestChanged', ({ threadId, pullRequest }) => {
    const show = (): void => {
      patch({
        pullRequests: withEntry(
          codeData.get().pullRequests,
          threadId,
          pullRequestGlyph(pullRequest),
        ),
      });
    };
    show();
    // Pushed a moment ago: whether it has checks at all is known only once they had time to start.
    clearTimeout(settling.get(threadId));
    settling.delete(threadId);
    const wait = checksSettleIn(pullRequest, Date.now());
    if (wait > 0) {
      settling.set(
        threadId,
        setTimeout(() => {
          settling.delete(threadId);
          if (codeData.get().threads.has(threadId)) show();
        }, wait + 50),
      );
    }
  });
  host.onStatus((status) => {
    if (status === 'connected') void load();
  });
  if (host.status === 'connected') void load();
}

// ---------------------------------------------------------- sidebar state

export interface SidebarUi {
  /** The search field is open in place of the two top rows. */
  readonly searching: boolean;
  /** What is being renamed in place: `thread:<id>` or `project:<id>`. */
  readonly renaming: string | null;
}

export const sidebarUi = createStore<SidebarUi>({ searching: false, renaming: null });

export function startSearch(): void {
  sidebarUi.set((current) => ({ ...current, searching: true }));
}

export function stopSearch(): void {
  sidebarUi.set((current) => (current.searching ? { ...current, searching: false } : current));
}

export function setRenaming(target: string | null): void {
  sidebarUi.set((current) =>
    current.renaming === target ? current : { ...current, renaming: target },
  );
}
