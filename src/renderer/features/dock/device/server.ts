import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServerStatus } from '../../../../shared/device';
import { type ExpoProject, INSTALL_WEB_COMMAND } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useWindowVisibility } from '../../../lib/visibility';
import { toast } from '../../../ui/Toast';
import { panel, type ThreadContext } from '../../code/workbench';
import { openTab, showTab } from '../actions';
import type { DockTabProps } from '../kinds';
import { detect } from './projects';
import type { DeviceTabState } from './sources';

/** How often the server is asked, by what it said last: a start is followed closely. */
const POLL_MS: Readonly<Record<ServerStatus['state'], number>> = {
  running: 8000,
  starting: 1500,
  stopped: 4000,
};

function useServer(
  cwd: string,
  sessionId: string | null,
  active: boolean,
  afterPoll: () => void,
): readonly [ServerStatus | undefined, string | null, () => void] {
  const [answer, setAnswer] = useState<{
    readonly status: ServerStatus;
    readonly sessionId: string | null;
  } | null>(null);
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
        const next = await host.call('device.status', { cwd, sessionId });
        if (!live) return;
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

/**
 * The project's dev server, found by itself and started on a press. The terminal it starts in is
 * told where the Android SDK is, when there is one, so Expo's own tool finds the device bridge:
 * a server started for the web view can open on a device later without being started again.
 */
export function useExpoServer({
  tabId,
  state,
  context,
  project,
  remember,
  failed,
}: {
  readonly tabId: string;
  readonly state: DeviceTabState;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly remember: DockTabProps['remember'];
  readonly failed: string;
}): ExpoServer {
  const shown = useWindowVisibility() !== 'hidden';
  const root = project.root;
  // Without web support, each look at the server also looks at the folder again: an install
  // finished in the terminal is noticed without a press.
  const [status, answeredFor, refresh] = useServer(root, state.sessionId, shown, () => {
    if (!project.web) void detect(root, true);
  });
  const [pressed, setPressed] = useState<string | null>(null);
  const waiting = pressed !== null && (pressed === '' || answeredFor !== pressed);

  const inTerminal = async (
    run: (env: Readonly<Record<string, string>> | undefined) => Promise<{ readonly id: string }>,
    front: boolean,
  ) => {
    try {
      setPressed('');
      const sdk = await host.call('device.androidSdk', undefined).catch(() => null);
      const env = sdk === null ? undefined : { ANDROID_HOME: sdk.root, ANDROID_SDK_ROOT: sdk.root };
      const info = await run(env);
      setPressed(info.id);
      remember({ sessionId: info.id });
      openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
      // The device stays in front while the server starts; an install is watched in its terminal.
      if (!front) showTab(context, tabId, null);
      refresh();
    } catch (error) {
      setPressed(null);
      reportError('error', error);
      toast({ text: failed, tone: 'error' });
    }
  };
  const start = () =>
    void inTerminal((env) => {
      const plan = project.start;
      return plan.kind === 'script'
        ? host.call('terminal.runScript', {
            root,
            name: plan.name,
            owner: context.threadId,
            ...(env === undefined ? {} : { env }),
          })
        : host.call('terminal.create', {
            cwd: root,
            command: plan.command,
            title: 'Expo',
            owner: context.threadId,
            ...(env === undefined ? {} : { env }),
          });
    }, false);
  const installWeb = () =>
    void inTerminal(
      () =>
        host.call('terminal.create', {
          cwd: root,
          command: INSTALL_WEB_COMMAND,
          title: 'Expo',
          owner: context.threadId,
        }),
      true,
    );
  const sessionId = state.sessionId;
  const showTerminal =
    sessionId === null ? null : () => panel.open({ kind: 'terminal', sessionId });
  return { status, waiting, start, installWeb, showTerminal };
}
