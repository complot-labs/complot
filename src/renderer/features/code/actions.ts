/**
 * What the person can do in the Code section, apart from writing in a thread:
 * open, start, rename, pin, archive and delete threads; add, order and remove
 * projects. Each action talks to the host and says so when it fails.
 */

import type { StartedThread } from '../../../shared/code';
import type { Project } from '../../../shared/projects';
import { RpcError } from '../../../shared/rpc/errors';
import type { Attachment, EarlierSession, Thread } from '../../../shared/sessions';
import { bridge } from '../../lib/bridge';
import { caretIsElsewhere } from '../../lib/caret';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting, setSetting } from '../../lib/settings';
import { copyText } from '../../ui/CopyButton';
import { toast } from '../../ui/Toast';
import { shell } from '../shell';
import { withoutModes } from './controls';
import { titleOf } from './derive';
import { askRemoval, type Lost, type RemovalAsk } from './sidebar/RemovalQuestion';
import {
  activeThreadId,
  adopt,
  choices,
  clearSelection,
  codeData,
  dismiss,
  NEW_DRAFT,
  resolveChoices,
  type Starting,
  setView,
  showProjects,
  showThread,
  showWorkspace,
  starting,
} from './state';
import { codeStrings } from './strings';
import { showView } from './views';
import { messageTarget } from './workbench';

const words = () => currentStrings(codeStrings);

/** What went wrong, in the interface's words when it knows the failure. */
export function explain(error: unknown): string {
  const s = words();
  if (error instanceof RpcError) {
    if (error.code === 'projects.invalid_folder') return s.notAFolder;
    if (error.code === 'projects.exists') return s.projectExists;
    if (error.code === 'code.not_ready') return s.stopBeforeUndo;
    if (error.code === 'git.folder_busy') return s.folderAtWork;
    // No answer came: that is a sentence of its own already.
    if (error.code === 'timeout' || error.code === 'disconnected') return error.message;
  }
  return s.couldNot(error instanceof Error ? error.message : String(error));
}

export function report(error: unknown): void {
  toast({ text: explain(error), tone: 'error' });
}

/** Runs something and reports its failure; resolves to undefined then. */
async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    report(error);
    return undefined;
  }
}

/**
 * Shows at once what a press makes true, then asks the host. When the host refuses, what was
 * shown is taken back and the reason is said. True: it is done.
 */
async function ahead(
  show: () => void,
  undo: () => void,
  work: () => Promise<unknown>,
): Promise<boolean> {
  show();
  try {
    await work();
    return true;
  } catch (error) {
    undo();
    report(error);
    return false;
  }
}

// --------------------------------------------------------------- opening

/** Puts the caret in the message box of whatever is on screen. */
export function focusComposer(): void {
  requestAnimationFrame(() => messageTarget(activeThreadId() ?? NEW_DRAFT)?.focus());
}

/**
 * The same as a courtesy after opening something: a field the person went to in
 * the meantime (the search they opened right after) keeps the caret.
 */
function offerComposer(): void {
  requestAnimationFrame(() => {
    if (caretIsElsewhere(null)) return;
    messageTarget(activeThreadId() ?? NEW_DRAFT)?.focus();
  });
}

/** Shows a thread, in Chat, whichever view of Code was on screen. */
export function openThread(threadId: string): void {
  showView('chat');
  clearSelection();
  setView(threadId);
  shell.closeSidebarSheet();
  offerComposer();
}

/** The new-thread screen. With a project (or `null` for none) it also chooses where the thread starts. */
export function openNew(projectId?: string | null): void {
  showView('chat');
  if (projectId !== undefined) {
    choices.set((current) => ({ ...current, projectId }));
    if (projectId !== null) void setSetting('code.lastProject', projectId);
  }
  clearSelection();
  setView(null);
  shell.closeSidebarSheet();
  offerComposer();
}

// -------------------------------------------------------------- starting

export interface FirstMessage {
  readonly text: string;
  readonly attachments: readonly Attachment[];
}

/**
 * Starts the thread that the new-thread screen describes. In the background
 * the screen stays where it is, ready for the next one.
 */
export async function startThread(
  message: FirstMessage,
  controls: Readonly<Record<string, string>>,
  background: boolean,
): Promise<void> {
  const data = codeData.get();
  const chosen = choices.get();
  const resolved = resolveChoices(
    data,
    chosen,
    getSetting('code.lastProject'),
    getSetting('code.lastProvider'),
  );
  if (resolved.provider === null || resolved.provider.state !== 'ready') {
    throw new Error(words().noTool);
  }
  // The message is in a conversation in the next frame; the host makes the thread meanwhile.
  const own: Starting = {
    ids: { itemId: crypto.randomUUID(), turnId: crypto.randomUUID() },
    text: message.text,
    attachments: message.attachments,
    at: Date.now(),
    threadId: null,
  };
  if (!background) starting.set(own);
  let started: StartedThread;
  try {
    started = await host.call('code.startThread', {
      projectId: resolved.project?.id ?? null,
      // Still being read: the host decides once the folder is known.
      workspace: resolved.reading ? 'default' : resolved.workspace,
      baseRef: resolved.baseRef,
      providerId: resolved.provider.id,
      controls,
      firstMessage: message.text,
      attachments: message.attachments,
      drawn: own.ids,
    });
  } catch (error) {
    // No thread: the new thread's screen comes back, and the box puts the message in it again.
    starting.set((now) => (now === own ? null : now));
    throw error;
  }
  void setSetting('code.lastProvider', resolved.provider.id);
  rememberControls(resolved.provider.id, controls);
  leaveModes(resolved.provider.id);
  if (resolved.project !== null) void setSetting('code.lastProject', resolved.project.id);
  adopt(started.thread, started.workspace);
  if (background) return;
  // The new thread takes the place of the draft it was written in: keys typed since stay.
  setView(started.thread.id, NEW_DRAFT);
  starting.set({ ...own, threadId: started.thread.id });
}

/** A mode that was on belongs to the thread just started: the next draft begins without it. */
export function leaveModes(providerId: string): void {
  choices.set((now) =>
    now.controls === undefined ? now : { ...now, controls: withoutModes(providerId, now.controls) },
  );
}

/**
 * What was chosen in a tool's controls becomes what the next new thread starts with. A mode of a
 * control does not: it stays with its thread, and the level chosen before it stays remembered.
 */
export function rememberControls(
  providerId: string,
  controls: Readonly<Record<string, string>>,
): void {
  const all = getSetting('code.lastControls');
  const before = all[providerId] ?? {};
  const next = { ...before, ...withoutModes(providerId, controls) };
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  void setSetting('code.lastControls', { ...all, [providerId]: next });
}

/**
 * A thread that continues one of the tool's own earlier sessions in a project, opened at once:
 * its first message goes to that session through the tool's own resume. False when it failed
 * (said in a toast).
 */
export async function continueSession(
  projectId: string,
  providerId: string,
  session: EarlierSession,
): Promise<boolean> {
  const started = await attempt(() =>
    host.call('code.startThread', {
      projectId,
      workspace: 'root',
      baseRef: null,
      providerId,
      controls: getSetting('code.lastControls')[providerId] ?? {},
      firstMessage: '',
      attachments: [],
      resume: { sessionId: session.id, title: session.title },
    }),
  );
  if (started === undefined) return false;
  adopt(started.thread, started.workspace);
  openThread(started.thread.id);
  return true;
}

/** A new thread that continues from this one, opened at once. */
export async function forkThread(threadId: string): Promise<void> {
  const forked = await attempt(() => host.call('code.forkThread', { threadId }));
  if (forked === undefined) return;
  adopt(forked.thread, forked.workspace);
  openThread(forked.thread.id);
}

// ---------------------------------------------------------------- threads

function threadTitle(thread: Thread): string {
  return titleOf(thread, codeData.get().workspaces.get(thread.id), words().newThread);
}

export async function renameThread(threadId: string, title: string): Promise<void> {
  const next = title.trim();
  if (next === '') return;
  const before = codeData.get().threads.get(threadId);
  await ahead(
    () => showThread(threadId, { title: next, titleSource: 'person' }),
    () => {
      if (before !== undefined) {
        showThread(threadId, { title: before.title, titleSource: before.titleSource });
      }
    },
    () =>
      host.call('sessions.updateThread', {
        id: threadId,
        title: next,
        controls: null,
        cwd: null,
        archived: null,
        unread: null,
      }),
  );
}

export async function setUnread(threadId: string, unread: boolean): Promise<void> {
  await ahead(
    () => showThread(threadId, { unread }),
    () => showThread(threadId, { unread: !unread }),
    () =>
      host.call('sessions.updateThread', {
        id: threadId,
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread,
      }),
  );
}

export async function pinThread(threadId: string, pinned: boolean): Promise<void> {
  await ahead(
    () => showWorkspace(threadId, { pinned }),
    () => showWorkspace(threadId, { pinned: !pinned }),
    () => host.call('code.pin', { threadId, pinned }),
  );
}

/**
 * Archives threads, or brings them back. A row that leaves the list says so, with the way back:
 * Undo returns exactly the ones that left, and the screen to the one that was on it.
 */
export async function archiveThreads(
  threadIds: readonly string[],
  archived: boolean,
): Promise<void> {
  if (threadIds.length === 0) return;
  const open = activeThreadId();
  clearSelection();
  // An archived thread leaves the list: the screen moves on with it.
  if (archived && open !== null && threadIds.includes(open) && !getSetting('code.showArchived')) {
    setView(null);
  }
  const data = codeData.get();
  const before = threadIds.flatMap((id) => {
    const thread = data.threads.get(id);
    return thread === undefined ? [] : [thread];
  });
  const now = Date.now();
  const done = await ahead(
    () => {
      for (const thread of before) {
        showThread(
          thread.id,
          archived ? { archivedAt: thread.archivedAt ?? now, unread: false } : { archivedAt: null },
        );
      }
    },
    () => {
      for (const thread of before) {
        showThread(thread.id, { archivedAt: thread.archivedAt, unread: thread.unread });
      }
    },
    () => host.call('code.archive', { threadIds: [...threadIds], archived }),
  );
  const left = before.filter((thread) => thread.archivedAt === null);
  const only = left[0];
  if (!done || !archived || only === undefined) return;
  const s = words();
  toast({
    ...(left.length === 1
      ? { about: threadTitle(only), text: s.archived }
      : { text: s.threadsArchived(left.length) }),
    action: {
      label: s.undo,
      run: () => {
        const ids = left.map((thread) => thread.id);
        const back = open !== null && ids.includes(open) && activeThreadId() === null;
        void archiveThreads(ids, false).then(() => {
          if (back) openThread(open);
        });
      },
    },
  });
}

/**
 * The worktrees the app knows these threads take with them: each thread's own, once, and not
 * one another thread still works in.
 */
function ownWorktrees(threadIds: readonly string[]): number {
  const data = codeData.get();
  const leaving = new Set(threadIds);
  const kept = new Set<string>();
  for (const workspace of data.workspaces.values()) {
    if (workspace.folder === null || leaving.has(workspace.threadId)) continue;
    const thread = data.threads.get(workspace.threadId);
    if (thread !== undefined && thread.archivedAt === null)
      kept.add(workspace.folder.toLowerCase());
  }
  const own = new Set<string>();
  for (const id of threadIds) {
    const workspace = data.workspaces.get(id);
    if (workspace === undefined || workspace.kind !== 'worktree' || workspace.folder === null) {
      continue;
    }
    const folder = workspace.folder.toLowerCase();
    if (!kept.has(folder)) own.add(folder);
  }
  return own.size;
}

/** What those worktrees hold, read from disk now. */
async function readLoss(threadIds: readonly string[]): Promise<Lost> {
  const previews = await host.call('code.removalPreview', { threadIds: [...threadIds] });
  let worktrees = 0;
  let files = 0;
  let unknown = 0;
  for (const preview of previews) {
    if (preview.worktree === null) continue;
    worktrees += 1;
    if (preview.worktree.uncommitted === null) unknown += 1;
    else files += preview.worktree.uncommitted;
  }
  return { worktrees, files, unknown };
}

/** The line about uncommitted files: what is lost, and what could not be read, never a zero for it. */
function lostWords(lost: Lost): string {
  const s = words();
  if (lost.unknown === 0) return s.uncommittedLost(lost.files, lost.worktrees);
  const unknown = s.uncommittedUnknown(lost.unknown);
  if (lost.files === 0) return unknown;
  return `${s.uncommittedLost(lost.files, lost.worktrees)}. ${unknown}.`;
}

/**
 * What the question about these threads starts from and waits for. Only a worktree can hold
 * files that go with a thread, so only then is the disk read and its answer waited for.
 */
function lossOf(
  threadIds: readonly string[],
): Pick<RemovalAsk, 'worktrees' | 'check' | 'lost' | 'checking'> {
  const s = words();
  const worktrees = ownWorktrees(threadIds);
  const said = {
    lost: lostWords,
    checking: s.checkingFiles,
  };
  if (worktrees === 0) return { worktrees, check: null, ...said };
  // A read that fails is said in the question itself, where it matters, and nowhere else.
  const check = readLoss(threadIds);
  return { worktrees, check, ...said };
}

/** Deletes threads after saying exactly what goes with them. */
export async function deleteThreads(threadIds: readonly string[]): Promise<void> {
  const s = words();
  const data = codeData.get();
  const threads = threadIds
    .map((id) => data.threads.get(id))
    .filter((thread) => thread !== undefined);
  if (threads.length === 0) return;
  const ids = threads.map((thread) => thread.id);
  const only = threads[0];
  const confirmed = await askRemoval({
    title:
      threads.length === 1 && only !== undefined
        ? s.deleteThreadTitle(threadTitle(only))
        : s.deleteThreadsTitle(threads.length),
    body: (worktrees) => s.deleteLost(threads.length, worktrees, 0),
    ...lossOf(ids),
    confirmLabel: s.delete,
  });
  if (!confirmed) return;
  clearSelection();
  const open = activeThreadId();
  if (open !== null && ids.includes(open)) setView(null);
  // Off the screen now; the host closes the sessions and deletes the folders behind.
  const settle = dismiss(null, ids);
  try {
    await host.call('code.remove', { threadIds: ids });
    settle(false);
  } catch (error) {
    settle(true);
    report(error);
  }
}

let toldRemovals = false;

/**
 * Says which folders a deletion left behind (something still held them), once each: when it
 * happens, and when the window starts for what happened while it was closed.
 */
export function followRemovals(): void {
  if (toldRemovals) return;
  toldRemovals = true;
  const tell = (): void => {
    host
      .call('code.removalFailures')
      .then((failures) => {
        const s = words();
        for (const { folder } of failures) {
          toast({
            text: s.folderLeft,
            about: folder.split(/[\\/]/).slice(-2).join('\\'),
            tone: 'error',
            sticky: true,
            action: { label: s.showFolder, run: () => revealFolder(folder) },
          });
        }
      })
      .catch(() => undefined);
  };
  host.on('code.removalFailed', tell);
  host.onStatus((status) => {
    if (status === 'connected') tell();
  });
  if (host.status === 'connected') tell();
}

// --------------------------------------------------------------- projects

/** Adds a folder as a project and makes it where the next thread starts. */
export async function addProjectAt(path: string): Promise<Project | undefined> {
  try {
    const project = await host.call('projects.add', { path, name: null });
    choices.set((current) => ({ ...current, projectId: project.id }));
    void setSetting('code.lastProject', project.id);
    return project;
  } catch (error) {
    // A folder that is already a project is simply chosen.
    if (error instanceof RpcError && error.code === 'projects.exists') {
      const id = (error.data as { id?: unknown } | undefined)?.id;
      if (typeof id === 'string') {
        choices.set((current) => ({ ...current, projectId: id }));
        return codeData.get().projects.find((project) => project.id === id);
      }
    }
    report(error);
    return undefined;
  }
}

/** The system's folder dialog, then the project. */
export async function addProject(): Promise<Project | undefined> {
  const path = await bridge.files.pickFolder();
  if (path === null) return undefined;
  const project = await addProjectAt(path);
  if (project !== undefined) openNew(project.id);
  return project;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const next = name.trim();
  if (next === '') return;
  const before = codeData.get().projects.find((project) => project.id === id);
  await ahead(
    () => showProjects((project) => (project.id === id ? { name: next } : null)),
    () => {
      if (before !== undefined) {
        showProjects((project) => (project.id === id ? { name: before.name } : null));
      }
    },
    () => host.call('projects.rename', { id, name: next }),
  );
}

export async function pinProject(id: string, pinned: boolean): Promise<void> {
  await ahead(
    () => showProjects((project) => (project.id === id ? { pinned } : null)),
    () => showProjects((project) => (project.id === id ? { pinned: !pinned } : null)),
    () => host.call('projects.pin', { id, pinned }),
  );
}

export async function reorderProjects(ids: readonly string[]): Promise<void> {
  const before = new Map(codeData.get().projects.map((project) => [project.id, project.order]));
  const place = new Map(ids.map((id, index) => [id, index]));
  await ahead(
    () =>
      showProjects((project) => {
        const order = place.get(project.id);
        return order === undefined || order === project.order ? null : { order };
      }),
    () =>
      showProjects((project) => {
        const order = before.get(project.id);
        return order === undefined ? null : { order };
      }),
    () => host.call('projects.reorder', { ids: [...ids] }),
  );
}

/** Forgets a project and deletes its threads, after saying what goes with them. The folder stays. */
export async function removeProject(project: Project): Promise<void> {
  const s = words();
  const data = codeData.get();
  const threadIds = [...data.threads.values()]
    .filter((thread) => {
      const workspace = data.workspaces.get(thread.id);
      const projectId =
        workspace?.projectId ?? (thread.scope.kind === 'project' ? thread.scope.projectId : null);
      return projectId === project.id;
    })
    .map((thread) => thread.id);
  const confirmed = await askRemoval({
    title: s.removeProjectTitle(project.name),
    body: (worktrees) =>
      threadIds.length === 0
        ? s.removeProjectKeeps
        : s.removeProjectLost(threadIds.length, worktrees, 0),
    ...lossOf(threadIds),
    confirmLabel: s.remove,
  });
  if (!confirmed) return;
  const open = activeThreadId();
  if (open !== null && threadIds.includes(open)) setView(null);
  if (choices.get().projectId === project.id) {
    choices.set((current) => ({ ...current, projectId: undefined }));
  }
  // The project and its threads leave the list now; the host does the rest behind.
  const settle = dismiss(project.id, threadIds);
  try {
    await host.call('code.removeProject', { projectId: project.id });
    settle(false);
  } catch (error) {
    settle(true);
    report(error);
  }
}

// ---------------------------------------------------------------- folders

export function revealFolder(path: string): void {
  void attempt(() => host.call('files.reveal', { path }));
}

export function openInEditor(path: string): void {
  void attempt(() => host.call('files.open', { path }));
}

export function copyBranch(branch: string): void {
  void copyText(branch).then((copied) => {
    if (copied) toast(words().copied);
  });
}
