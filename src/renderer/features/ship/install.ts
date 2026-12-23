import { endedByItself, type MissingInstall } from '../../../shared/dependencies';
import type { Project } from '../../../shared/projects';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting, setSetting } from '../../lib/settings';
import { toast } from '../../ui/Toast';
import { followInstall, readFolder, startInstall } from '../code/install';
import { codeData } from '../code/state';
import { markEnded } from '../dock/terminal/sessions';
import { folderKey, folderState, type GoOn, setInstall } from './store';
import { shipStrings } from './strings';

/**
 * A commit a hook refused because the thread's copy has none of the project's dependencies: one
 * press installs them in a terminal of the thread and goes on with the very act that was asked
 * for. It belongs to the folder and not to a screen, so it goes on while another thread is open.
 */

export interface InstallAndGoOn {
  /** Null: no thread works in the folder; `run` says where the install does. */
  readonly threadId: string | null;
  /** The folder the act was about. */
  readonly folder: string;
  readonly install: MissingInstall;
  /** Runs the install where the person sees it, and answers its session; a thread has its own way. */
  readonly run?: (root: string, command: string) => Promise<string>;
  /** Brings the install's terminal to the front. */
  readonly show: (sessionId: string) => void;
  readonly again: GoOn;
}

/** How each install under way is stopped, by folder. */
const stops = new Map<string, () => void>();

const words = () => currentStrings(shipStrings);

function endShell(sessionId: string): void {
  // The person's own word: its tab does not say that a command failed.
  markEnded(sessionId);
  host.call('terminal.kill', { id: sessionId }).catch(() => undefined);
}

export async function installAndGoOn(asked: InstallAndGoOn): Promise<void> {
  const { threadId, folder, install, run, show, again } = asked;
  const key = folderKey(folder);
  if (stops.has(key)) return;
  // Null: the person stopped it.
  const over = Promise.withResolvers<boolean | null>();
  let session: string | null = null;
  let unfollow = (): void => undefined;
  let stopped = false;
  stops.set(key, () => {
    stopped = true;
    unfollow();
    if (session !== null) endShell(session);
    over.resolve(null);
  });
  setInstall(folder, { state: 'installing', sessionId: null });
  try {
    const before = await changedPaths(folder);
    const missing = (await readFolder(install.folder))?.missing ?? true;
    if (stopped) return;
    const startedAt = Date.now();
    const { folder: root, command } = install;
    const started =
      run === undefined
        ? await startInstall(root, command, threadId ?? '', missing)
        : { root, sessionId: await run(root, command), startedAt, fromNothing: missing };
    session = started.sessionId;
    // Stopped while its terminal opened: that one is ended too.
    if (stopped) return endShell(session);
    setInstall(folder, { state: 'installing', sessionId: session });
    unfollow = followInstall(started, (step, said) => {
      over.resolve(step === 'start' && endedByItself(said));
    });
    show(session);
    const worked = await over.promise;
    if (worked === null) return;
    if (!worked) {
      setInstall(folder, { state: 'failed', sessionId: session });
      return;
    }
    stops.delete(key);
    setInstall(folder, { state: 'done', sessionId: session });
    await again(await stillOnly(folder, before));
    if (threadId !== null) offerAlways(threadId, install.command);
  } catch (error) {
    reportError('error', error);
    toast({ text: words().couldNot, tone: 'error' });
  } finally {
    stops.delete(key);
    if (folderState(folder).install?.state !== 'failed') setInstall(folder, null);
  }
}

export function stopInstall(folder: string): void {
  stops.get(folderKey(folder))?.();
}

async function changedPaths(folder: string): Promise<readonly string[] | null> {
  const status = await host.call('git.status', { folder }).catch(() => null);
  return status === null || status.truncated ? null : status.files.map((file) => file.path);
}

/**
 * What the act is about when the install changed files of its own (a lock file written again): the
 * ones that were changed before it. Null when there is nothing to tell apart.
 */
async function stillOnly(
  folder: string,
  before: readonly string[] | null,
): Promise<readonly string[] | null> {
  const now = before === null ? null : await changedPaths(folder);
  if (before === null || now === null) return null;
  const known = new Set(before);
  const only = now.filter((path) => known.has(path));
  return only.length === now.length || only.length === 0 ? null : only;
}

// ------------------------------------------------------ in every new copy

const hasSetup = (project: Project): boolean => (project.settings.setupScript ?? '').trim() !== '';

/**
 * Asked once for a project, after an install that worked: whether every new copy of it installs
 * them too. That is the project's Setup script, and one the person wrote is never touched.
 */
function offerAlways(threadId: string, command: string): void {
  const { workspaces, projects } = codeData.get();
  const workspace = workspaces.get(threadId);
  const project = projects.find((entry) => entry.id === workspace?.projectId);
  if (workspace?.kind !== 'worktree' || project === undefined || hasSetup(project)) return;
  const offered = getSetting('ship.installOffered');
  if (offered.includes(project.id)) return;
  void setSetting('ship.installOffered', [...offered, project.id]);
  toast({
    about: project.name,
    text: words().installAlways,
    action: {
      label: words().installAlwaysYes,
      run: () => void alwaysInstall(project.id, command),
    },
  });
}

async function alwaysInstall(id: string, command: string): Promise<void> {
  try {
    // Read now: one written in Settings meanwhile stays as it is.
    const project = await host.call('projects.get', { id });
    if (hasSetup(project)) return;
    await host.call('projects.updateSettings', { id, settings: { setupScript: command } });
    toast({ about: project.name, text: words().installAlwaysOn, tone: 'ok' });
  } catch (error) {
    reportError('error', error);
    toast({ text: words().couldNot, tone: 'error' });
  }
}
