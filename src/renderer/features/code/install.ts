import { useCallback, useEffect, useRef, useState } from 'react';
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

interface Run {
  readonly root: string;
  readonly sessionId: string;
  readonly startedAt: number;
  readonly state: 'installing' | 'failed';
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

  const look = useCallback(
    (): Promise<Dependencies | null> =>
      root === null
        ? Promise.resolve(null)
        : host.call('code.dependencies', { folder: root }).catch(() => null),
    [root],
  );

  useEffect(() => {
    if (root === null || !on) return;
    let live = true;
    void look().then((value) => {
      if (live) setRead({ root, value });
    });
    return () => {
      live = false;
    };
  }, [root, on, look]);

  const sessionId = run?.sessionId ?? null;
  const startedAt = run?.startedAt ?? 0;
  const installing = run?.state === 'installing' && run.root === root;
  useEffect(() => {
    if (!installing || sessionId === null || root === null) return;
    let live = true;
    let latest: TerminalInfo | null | undefined;
    let settling = false;
    const settle = async (): Promise<void> => {
      if (settling || latest === undefined) return;
      const said = installRun(latest, startedAt);
      // A shell that reports its commands and has one running: nothing to read yet.
      if (said?.running && said.integration && (said.busy || said.ended === null)) return;
      settling = true;
      const value = await look();
      settling = false;
      if (!live) return;
      setRead({ root, value });
      const step = afterInstall(installOutcome(said, value?.missing ?? false));
      if (step === 'wait') return;
      live = false;
      if (step === 'start') {
        setRun(null);
        next.current();
      } else {
        setRun((now) => (now === null ? now : { ...now, state: 'failed' }));
      }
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
    const timer = window.setInterval(() => void settle(), LOOK_MS);
    return () => {
      live = false;
      offChanged();
      offRemoved();
      window.clearInterval(timer);
    };
  }, [installing, sessionId, startedAt, root, look]);

  const known = read !== null && read.root === root ? read.value : undefined;
  const command = known?.command ?? null;
  const install = (): void => {
    if (root === null || command === null) return;
    const began = Date.now();
    host
      .call('terminal.create', { cwd: root, command, title: command, owner: context.threadId })
      .then((info) => {
        setRun({ root, sessionId: info.id, startedAt: began, state: 'installing' });
        // In front: an install is watched in its terminal.
        openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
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
