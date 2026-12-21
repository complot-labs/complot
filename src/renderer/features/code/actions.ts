/**
 * What the person can do in the Code section, apart from writing in a thread:
 * open, start, rename, pin, archive and delete threads; add, order and remove
 * projects. Each action talks to the host and says so when it fails.
 */
import type { Project } from '../../../shared/projects';
import { RpcError } from '../../../shared/rpc/errors';
import type { Attachment, EarlierSession, Thread } from '../../../shared/sessions';
import { bridge } from '../../lib/bridge';
import { caretIsElsewhere } from '../../lib/caret';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting, setSetting } from '../../lib/settings';
import { confirm } from '../../ui/ConfirmDialog';
import { copyText } from '../../ui/CopyButton';
import { toast } from '../../ui/Toast';
import { shell } from '../shell';
import { withoutModes } from './controls';
import { titleOf } from './derive';
import {
  activeThreadId,
  adopt,
  choices,
  clearSelection,
  codeData,
  NEW_DRAFT,
  resolveChoices,
  setView,
} from './state';
import { codeStrings } from './strings';
import { messageTarget } from './workbench';

const words = () => currentStrings(codeStrings);

/** What went wrong, in the interface's words when it knows the failure. */
export function explain(error: unknown): string {
  const s = words();
  if (error instanceof RpcError) {
    if (error.code === 'projects.invalid_folder') return s.notAFolder;
    if (error.code === 'projects.exists') return s.projectExists;
    if (error.code === 'code.not_ready') return s.stopBeforeUndo;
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

export function openThread(threadId: string): void {
  clearSelection();
  setView(threadId);
  shell.closeSidebarSheet();
  offerComposer();
}

/** The new-thread screen. With a project (or `null` for none) it also chooses where the thread starts. */
export function openNew(projectId?: string | null): void {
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
  const started = await host.call('code.startThread', {
    projectId: resolved.project?.id ?? null,
    // Still being read: the host decides once the folder is known.
    workspace: resolved.reading ? 'default' : resolved.workspace,
    baseRef: resolved.baseRef,
    providerId: resolved.provider.id,
    controls,
    firstMessage: message.text,
    attachments: message.attachments,
  });
  void setSetting('code.lastProvider', resolved.provider.id);
  rememberControls(resolved.provider.id, controls);
  leaveModes(resolved.provider.id);
  if (resolved.project !== null) void setSetting('code.lastProject', resolved.project.id);
  adopt(started.thread, started.workspace);
  // The new thread takes the place of the draft it was written in: keys typed since stay.
  if (!background) setView(started.thread.id, NEW_DRAFT);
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
  await attempt(() =>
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
  await attempt(() =>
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
  await attempt(() => host.call('code.pin', { threadId, pinned }));
}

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
  await attempt(() => host.call('code.archive', { threadIds: [...threadIds], archived }));
}

/** Deletes threads after saying exactly what goes with them. */
export async function deleteThreads(threadIds: readonly string[]): Promise<void> {
  const s = words();
  const data = codeData.get();
  const threads = threadIds
    .map((id) => data.threads.get(id))
    .filter((thread) => thread !== undefined);
  if (threads.length === 0) return;
  const previews = await attempt(() =>
    host.call('code.removalPreview', { threadIds: threads.map((thread) => thread.id) }),
  );
  if (previews === undefined) return;
  const worktrees = previews.filter((preview) => preview.worktree !== null);
  const files = worktrees.reduce((sum, preview) => sum + (preview.worktree?.uncommitted ?? 0), 0);
  const only = threads[0];
  const confirmed = await confirm({
    title:
      threads.length === 1 && only !== undefined
        ? s.deleteThreadTitle(threadTitle(only))
        : s.deleteThreadsTitle(threads.length),
    body: s.deleteLost(threads.length, worktrees.length, files),
    confirmLabel: s.delete,
    danger: true,
  });
  if (!confirmed) return;
  clearSelection();
  const open = activeThreadId();
  if (open !== null && threads.some((thread) => thread.id === open)) setView(null);
  await attempt(() => host.call('code.remove', { threadIds: threads.map((thread) => thread.id) }));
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
  await attempt(() => host.call('projects.rename', { id, name: next }));
}

export async function pinProject(id: string, pinned: boolean): Promise<void> {
  await attempt(() => host.call('projects.pin', { id, pinned }));
}

export async function reorderProjects(ids: readonly string[]): Promise<void> {
  await attempt(() => host.call('projects.reorder', { ids: [...ids] }));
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
  let body = s.removeProjectKeeps;
  if (threadIds.length > 0) {
    const previews = await attempt(() => host.call('code.removalPreview', { threadIds }));
    if (previews === undefined) return;
    const worktrees = previews.filter((preview) => preview.worktree !== null);
    const files = worktrees.reduce((sum, preview) => sum + (preview.worktree?.uncommitted ?? 0), 0);
    body = s.removeProjectLost(threadIds.length, worktrees.length, files);
  }
  const confirmed = await confirm({
    title: s.removeProjectTitle(project.name),
    body,
    confirmLabel: s.remove,
    danger: true,
  });
  if (!confirmed) return;
  const open = activeThreadId();
  if (open !== null && threadIds.includes(open)) setView(null);
  if (threadIds.length > 0) await attempt(() => host.call('code.remove', { threadIds }));
  await attempt(() => host.call('projects.remove', { id: project.id }));
  if (choices.get().projectId === project.id) {
    choices.set((current) => ({ ...current, projectId: undefined }));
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
