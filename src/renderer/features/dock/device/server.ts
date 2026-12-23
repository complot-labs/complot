import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServerStatus } from '../../../../shared/device';
import { type ExpoProject, INSTALL_WEB_COMMAND } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useWindowVisibility } from '../../../lib/visibility';
import { toast } from '../../../ui/Toast';
import type { ThreadContext } from '../../code/workbench';
import type { DockTabProps } from '../kinds';
import { runInSight, type SeenRun, showRun } from '../run';
import { detect } from './projects';

/** How often the server is asked, by what it said last: a start is followed closely. */
const POLL_MS: Readonly<Record<ServerStatus['state'], number>> = {
  running: 8000,
  starting: 1500,
  stopped: 4000,
};

interface Said {
  readonly status: ServerStatus;
  readonly sessionId: string | null;
}

/**
 * The last word of each folder's server, for a moment: a tab that comes back on screen, or goes
 * to stand somewhere else, draws its phones from its first frame and asks again behind them.
 */
const lastSaid = new Map<string, Said & { readonly at: number }>();
const STILL_SO_MS = 10_000;

function saidOf(cwd: string, sessionId: string | null): Said | null {
  if ((awaited.get(cwd) ?? 0) > Date.now()) {
    return { status: { state: 'starting', port: null, url: null, words: [] }, sessionId };
  }
  const said = lastSaid.get(cwd);
  return said !== undefined &&
    said.status.state === 'running' &&
    said.sessionId === sessionId &&
    Date.now() - said.at < STILL_SO_MS
    ? { status: said.status, sessionId }
    : null;
}

/** One question to a folder at a time, whoever asks: several phones show one server. */
const asked = new Map<string, { readonly at: number; readonly answer: Promise<ServerStatus> }>();
const SAME_WORD_MS = 700;

function askServer(cwd: string, sessionId: string | null): Promise<ServerStatus> {
  const key = `${cwd}\n${sessionId ?? ''}`;
  const last = asked.get(key);
  if (last !== undefined && Date.now() - last.at < SAME_WORD_MS) return last.answer;
  const answer = host.call('device.status', { cwd, sessionId });
  asked.set(key, { at: Date.now(), answer });
  return answer;
}

/** Folders whose server the person has just started in a terminal: until it answers, or in vain. */
const awaited = new Map<string, number>();
const AWAITED_MS = 60_000;

/** The server of this folder is on its way, in a terminal that was opened for it. */
export function awaitServer(cwd: string): void {
  awaited.set(cwd, Date.now() + AWAITED_MS);
  asked.clear();
}

function useServer(
  cwd: string,
  sessionId: string | null,
  active: boolean,
  afterPoll: () => void,
): readonly [ServerStatus | undefined, string | null, () => void] {
  const [answer, setAnswer] = useState<Said | null>(() => saidOf(cwd, sessionId));
  const [nudge, setNudge] = useState(0);
  const after = useRef(afterPoll);
  after.current = afterPoll;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nudge` asks again at once
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer = 0;
    let lastError = '';
    const poll = async (): Promise<void> => {
      let wait = POLL_MS.stopped;
      try {
        const said = await askServer(cwd, sessionId);
        if (!live) return;
        if (said.state === 'running') awaited.delete(cwd);
        const next: ServerStatus =
          said.state === 'stopped' && (awaited.get(cwd) ?? 0) > Date.now()
            ? { ...said, state: 'starting' }
            : said;
        lastSaid.set(cwd, { status: next, sessionId, at: Date.now() });
        setAnswer((previous) =>
          previous !== null &&
          previous.sessionId === sessionId &&
          JSON.stringify(previous.status) === JSON.stringify(next)
            ? previous
            : { status: next, sessionId },
        );
        after.current();
        wait = POLL_MS[next.state];
      } catch (error) {
        if (!live) return;
        // Said once per kind of failure; the next look tries again.
        const said = String(error);
        if (said !== lastError) reportError('error', error);
        lastError = said;
      }
      timer = window.setTimeout(() => void poll(), wait);
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [cwd, sessionId, active, nudge]);
  const refresh = useCallback(() => setNudge((n) => n + 1), []);
  // Which terminal the answer is about: a press is not answered by a look from before it.
  return [answer?.status, answer?.sessionId ?? null, refresh] as const;
}

export interface ExpoServer {
  readonly status: ServerStatus | undefined;
  /** From the press until the host has looked at the terminal it started. */
  readonly waiting: boolean;
  /** Starts the project's own start command in a terminal tab the person sees. */
  start(): void;
  installWeb(): void;
  /** The terminal the tab started the server in, brought to the front; null without one. */
  readonly showTerminal: (() => void) | null;
}

/** The project's dev server, found by itself and started on a press, in a terminal the person sees. */
export function useExpoServer({
  tabId,
  sessionId,
  context,
  project,
  remember,
  failed,
}: {
  readonly tabId: string;
  /** The terminal it was started in from here. */
  readonly sessionId: string | null;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly remember: DockTabProps['remember'];
  readonly failed: string;
}): ExpoServer {
  const shown = useWindowVisibility() !== 'hidden';
  const root = project.root;
  // Without web support, each look at the server also looks at the folder again: an install
  // finished in the terminal is noticed without a press.
  const [status, answeredFor, refresh] = useServer(root, sessionId, shown, () => {
    if (!project.web) void detect(root, true);
  });
  const [pressed, setPressed] = useState<string | null>(null);
  const waiting = pressed !== null && (pressed === '' || answeredFor !== pressed);

  const inTerminal = async (what: SeenRun['what'], watched: boolean) => {
    try {
      setPressed('');
      // The device stays in front while the server starts; an install is watched in its terminal.
      const id = await runInSight(context, { root, what }, watched ? null : tabId);
      setPressed(id);
      remember({ sessionId: id });
      refresh();
    } catch (error) {
      setPressed(null);
      reportError('error', error);
      toast({ text: failed, tone: 'error' });
    }
  };
  const plan = project.start;
  const start = () =>
    void inTerminal(
      plan.kind === 'script' ? { script: plan.name } : { command: plan.command, title: 'Expo' },
      false,
    );
  const installWeb = () => void inTerminal({ command: INSTALL_WEB_COMMAND, title: 'Expo' }, true);
  const showTerminal = sessionId === null ? null : () => showRun(context, sessionId);
  return { status, waiting, start, installWeb, showTerminal };
}
