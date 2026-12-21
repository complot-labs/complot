import { useCallback, useEffect, useRef, useState } from 'react';
import type { AndroidBuildInfo } from '../../../../shared/android-build';
import type { ExpoProject } from '../../../../shared/expo';
import { bridge } from '../../../lib/bridge';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { toast } from '../../../ui/Toast';
import type { ThreadContext } from '../../code/workbench';
import { openTab, showTab } from '../actions';
import type { DockTabProps } from '../kinds';
import type { DeviceTabState } from './sources';

/** How often the build is looked at: closely while it runs. */
const BUILD_MS = 6000;
const BUILDING_MS = 2000;

export interface AndroidBuild {
  readonly info: AndroidBuildInfo | undefined;
  /** From the press until the host has looked at the terminal the build was started in. */
  readonly waiting: boolean;
  /** Runs the project's own Android build in a terminal the person sees. */
  build(): void;
  /** Picks the Java home for the build, remembered when the folder is one. */
  pickJava(): Promise<void>;
  /** Opens the project's own build on the device, connected to the project's server. */
  open(serial: string, port: number): Promise<void>;
}

/**
 * The project's own Android build, for a project that does not run in Expo Go: whether it needs
 * one, whether it is on the device, and its build, run on a press by the project's own tool in a
 * terminal handed the SDK's place and a Java home, for that terminal only.
 */
export function useAndroidBuild({
  tabId,
  state,
  context,
  project,
  serial,
  active,
  remember,
  words,
}: {
  readonly tabId: string;
  readonly state: DeviceTabState;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly serial: string | null;
  readonly active: boolean;
  readonly remember: DockTabProps['remember'];
  readonly words: {
    readonly buildFailed: string;
    readonly notJava: string;
    readonly openFailed: string;
  };
}): AndroidBuild {
  const root = project.root;
  const { sessionId, buildId } = state;
  const [answer, setAnswer] = useState<{
    readonly info: AndroidBuildInfo;
    readonly buildId: string | null;
  } | null>(null);
  const [nudge, setNudge] = useState(0);
  // The build's terminal before the press: waiting until an answer is about another one.
  const [pressedFrom, setPressedFrom] = useState<string | null | undefined>(undefined);
  const busy = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nudge` asks again at once
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer = 0;
    let lastError = '';
    const look = async (): Promise<void> => {
      let wait = BUILD_MS;
      try {
        const next = await host.call('device.androidBuild', {
          cwd: root,
          sessionId,
          buildId,
          serial,
        });
        if (!live) return;
        setAnswer((previous) =>
          previous !== null &&
          previous.buildId === buildId &&
          JSON.stringify(previous.info) === JSON.stringify(next)
            ? previous
            : { info: next, buildId },
        );
        if (next.building) wait = BUILDING_MS;
      } catch (error) {
        if (!live) return;
        const said = String(error);
        if (said !== lastError) reportError('error', error);
        lastError = said;
      }
      timer = window.setTimeout(() => void look(), wait);
    };
    void look();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [root, sessionId, buildId, serial, active, nudge]);
  const again = useCallback(() => setNudge((n) => n + 1), []);
  const info = answer?.info;
  const waiting = pressedFrom !== undefined && (answer === null || answer.buildId === pressedFrom);

  const build = () => {
    if (busy.current || info === undefined || info.java === null) return;
    busy.current = true;
    setPressedFrom(buildId);
    void (async () => {
      try {
        const sdk = await host.call('device.androidSdk', undefined);
        const env: Record<string, string> = { JAVA_HOME: info.java as string };
        if (sdk !== null) {
          env.ANDROID_HOME = sdk.root;
          env.ANDROID_SDK_ROOT = sdk.root;
        }
        const plan = info.build;
        const started =
          plan.kind === 'script'
            ? await host.call('terminal.runScript', {
                root,
                name: plan.name,
                owner: context.threadId,
                env,
              })
            : await host.call('terminal.create', {
                cwd: root,
                command: plan.command,
                title: 'Android build',
                owner: context.threadId,
                env,
              });
        remember({ buildId: started.id });
        openTab(context, 'terminal', { sessions: [started.id] }, { intent: null });
        // The device stays in front and says it is building; the tool's words are in its tab.
        showTab(context, tabId, null);
        again();
      } catch (error) {
        setPressedFrom(undefined);
        reportError('error', error);
        toast({ text: words.buildFailed, tone: 'error' });
      } finally {
        busy.current = false;
      }
    })();
  };

  const pickJava = async () => {
    try {
      const path = await bridge.files.pickFolder();
      if (path === null) return;
      if (await host.call('device.androidPickJava', { path })) again();
      else toast({ text: words.notJava, tone: 'error' });
    } catch (error) {
      reportError('error', error);
    }
  };

  const open = async (on: string, port: number) => {
    try {
      await host.call('device.androidOpenBuild', { serial: on, cwd: root, port });
    } catch (error) {
      reportError('error', error);
      toast({ text: words.openFailed, tone: 'error' });
      again();
    }
  };

  return { info, waiting, build, pickJava, open };
}
