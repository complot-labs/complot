import { useEffect, useRef, useState } from 'react';
import {
  afterInstall,
  type Dependencies,
  type InstallRun,
  installOutcome,
} from '../../../shared/dependencies';
import type { TerminalInfo } from '../../../shared/terminal';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { openTab } from '../dock/actions';
import { putSession } from '../dock/terminal/sessions';
import type { ThreadContext } from './workbench';
import { panel } from './workbench';

/** How often the folder is looked at while a shell that reports nothing installs. */
const LOOK_MS = 3000;
/** A command counts as the install's when it began no earlier than this before the press was answered. */
const SLACK_MS = 2000;

export interface InstallOffer {
  /**
   * The folder lists packages and has none installed: what starts there cannot
   * work. Undefined until the folder was read.
   */
  readonly missing: boolean | undefined;
  /** The install runs in its terminal, or it ended without the packages. */
  readonly state: 'idle' | 'installing' | 'failed';
  /** Runs the project's own package manager in a terminal of the thread, then goes on. */
  install(): void;
  /** The install's terminal brought to the front; null without one. */
  readonly showTerminal: (() => void) | null;
}

/** What a terminal says of the install started in it at `startedAt`. */
export function installRun(info: TerminalInfo | null, startedAt: number): InstallRun | null {
  if (info === null) return null;
  const last = info.lastCommand;
  return {
    running: info.status === 'running',
    integration: info.integration,
    busy: info.command !== null,
    ended:
      last !== null && last.startedAt >= startedAt - SLACK_MS ? { exitCode: last.exitCode } : null,
  };
}

/** An install at work in a terminal. */
export interface StartedInstall {
  readonly root: string;
  readonly sessionId: string;
  readonly startedAt: number;
  /** The folder had none: their arrival says something, whatever the shell does not report. */
  readonly fromNothing: boolean;
}

interface Run extends StartedInstall {
  readonly state: 'installing' | 'failed';
}

/** What an install would find in a folder; null when it is no package, or could not be read. */
export function readFolder(root: string): Promise<Dependencies | null> {
  return host.call('code.dependencies', { folder: root }).catch(() => null);
}

/** Types a package manager's own install in a terminal of the thread. Whoever asks shows it. */
export async function startInstall(
  root: string,
  command: string,
  threadId: string,
  fromNothing: boolean,
): Promise<StartedInstall> {
  const startedAt = Date.now();
  const info = await host.call('terminal.create', {
    cwd: root,
    command,
    title: command,
    owner: threadId,
  });
  // Known before its tab is: one that shows a shell nobody heard of starts another in its place.
  putSession(info);
  return { root, sessionId: info.id, startedAt, fromNothing };
}

/**
 * Follows an install until it is over, and says once what to do next. `looked` hears what the
 * folder has each time it is read on the way. Returns the undo.
 */
export function followInstall(
  { root, sessionId, startedAt, fromNothing }: StartedInstall,
  over: (step: 'start' | 'offerAgain', said: InstallRun | null) => void,
  looked: (value: Dependencies | null) => void = () => undefined,
): () => void {
  let live = true;
  let latest: TerminalInfo | null | undefined;
  let settling = false;
  const settle = async (): Promise<void> => {
    if (!live || settling || latest === undefined) return;
    const said = installRun(latest, startedAt);
    if (said?.running) {
      // A shell that reports its commands and has one running: nothing to read yet. One that
      // reports nothing (or not yet) is only told by packages that were not there before.
      if (said.integration ? said.busy || said.ended === null : !fromNothing) return;
    }
    settling = true;
    const value = await readFolder(root);
    settling = false;
    if (!live) return;
    looked(value);
    const step = afterInstall(installOutcome(said, value?.missing ?? false));
    if (step === 'wait') return;
    stop();
    over(step, said);
  };
  const offChanged = host.on('terminal.changed', (info) => {
    if (info.id !== sessionId) return;
    latest = info;
    void settle();
  });
  const offRemoved = host.on('terminal.removed', ({ id }) => {
    if (id !== sessionId) return;
    latest = null;
    void settle();
  });
  const timer = setInterval(() => void settle(), LOOK_MS);
  const stop = (): void => {
    live = false;
    offChanged();
    offRemoved();
    clearInterval(timer);
  };
  return stop;
}

/**
 * A thread's copy of a project has no installed packages (git ignores them),
 * so a dev server started there fails. Nothing is installed by itself: where a
 * start needs them, one line says so and one press installs with the
 * project's own package manager, in a terminal the person sees; when that
 * ends well, `onInstalled` goes on with the start.
 */
export function useInstallOffer({
  root,
  context,
  on,
  onInstalled,
}: {
  readonly root: string | null;
  readonly context: ThreadContext;
  /** The offer is on screen: the folder is read. */
  readonly on: boolean;
  readonly onInstalled: () => void;
}): InstallOffer {
  const [read, setRead] = useState<{ root: string; value: Dependencies | null } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const next = useRef(onInstalled);
  next.current = onInstalled;

  useEffect(() => {
    if (root === null || !on) return;
    let live = true;
    void readFolder(root).then((value) => {
      if (live) setRead({ root, value });
    });
    return () => {
      live = false;
    };
  }, [root, on]);

  const sessionId = run?.sessionId ?? null;
  const installing = run?.state === 'installing' && run.root === root ? run : null;
  useEffect(() => {
    if (installing === null) return;
    return followInstall(
      installing,
      (step) => {
        if (step === 'start') {
          setRun(null);
          next.current();
        } else {
          setRun((now) => (now === null ? now : { ...now, state: 'failed' }));
        }
      },
      (value) => setRead({ root: installing.root, value }),
    );
  }, [installing]);

  const known = read !== null && read.root === root ? read.value : undefined;
  const command = known?.command ?? null;
  const install = (): void => {
    if (root === null || command === null) return;
    startInstall(root, command, context.threadId, known?.missing ?? true)
      .then((started) => {
        setRun({ ...started, state: 'installing' });
        // In front: an install is watched in its terminal.
        openTab(context, 'terminal', { sessions: [started.sessionId] }, { intent: null });
      })
      .catch((error: unknown) => {
        reportError('error', error);
        setRun(null);
      });
  };
  const state = run === null || run.root !== root ? 'idle' : run.state;
  return {
    missing: known === undefined ? undefined : (known?.missing ?? false),
    state,
    install,
    showTerminal:
      sessionId === null || state === 'idle'
        ? null
        : () => {
            panel.open({ kind: 'terminal', sessionId });
          },
  };
}
