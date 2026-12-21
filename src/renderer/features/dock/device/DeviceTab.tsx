import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  bezelAt,
  type DeviceSpec,
  fitScale,
  frameOf,
  PHONES,
  type PhoneModel,
  phoneById,
  type ServerStatus,
} from '../../../../shared/device';
import { type ExpoProject, INSTALL_WEB_COMMAND } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { toast } from '../../../ui/Toast';
import { BrowserView } from '../../browser/BrowserView';
import { useBrowserTab } from '../../browser/views';
import { panel, type ThreadContext } from '../../code/workbench';
import { openTab, showTab } from '../actions';
import { useCoverWhenOverlapped } from '../browser/useCoverWhenOverlapped';
import type { DockTabProps } from '../kinds';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { detect, useProject } from './projects';
import { ScanCode } from './ScanCode';
import { readDeviceState } from './sources';
import { deviceStrings } from './strings';
import './device-tab.css';

/**
 * The Device tab: the thread's Expo app on a drawn phone. It finds the
 * project's dev server by itself; when none answers, one press starts it in
 * a terminal tab the person sees and can stop. Only while it is in front does
 * it look at the server (and only while the window is shown); the phone's page
 * sleeps with the rest of the panel's pages when it is not seen.
 */
export default function DeviceTab({ tab, context, remember }: DockTabProps) {
  const s = useStrings(deviceStrings);
  const project = useProject(context.cwd);
  if (context.cwd === null) return <PreparingWorkspace />;
  if (project === undefined) return <Loading label={s.device} />;
  if (project === null) {
    return (
      <div className="dv-root">
        <EmptyState line={s.looksFor} />
      </div>
    );
  }
  return (
    <WebSource
      tabId={tab.id}
      raw={tab.state}
      context={context}
      project={project}
      remember={remember}
    />
  );
}

/** How often the server is asked, by what it said last: a start is followed closely. */
/** How soon the link is asked again while the server has not given one. */
const LINK_RETRY_MS = 3000;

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

/** The page of the device's own browser: opened the first time it is needed, again if it closed. */
function useDevicePage(
  tabId: string | null,
  wanted: boolean,
  remember: DockTabProps['remember'],
): string | null {
  const page = useBrowserTab(tabId ?? 'none');
  const opening = useRef(false);
  const gone = tabId === null || page === null;
  useEffect(() => {
    if (!wanted || !gone || opening.current) return;
    opening.current = true;
    host
      .call('browser.open', { profile: 'device', url: null })
      .then((opened) => remember({ tabId: opened.id }))
      .catch((error: unknown) => reportError('error', error))
      .finally(() => {
        opening.current = false;
      });
  }, [wanted, gone, remember]);
  return gone || page === undefined ? null : tabId;
}

interface WebSourceProps {
  readonly tabId: string;
  readonly raw: Readonly<Record<string, unknown>>;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly remember: DockTabProps['remember'];
}

/** The web build of an Expo project, on the phone. */
function WebSource({ tabId, raw, context, project, remember }: WebSourceProps) {
  const s = useStrings(deviceStrings);
  const state = readDeviceState(raw);
  const shown = useWindowVisibility() !== 'hidden';
  const root = project.root;
  // Without web support, each look at the server also looks at the folder again: an install
  // finished in the terminal is noticed without a press.
  const [status, answeredFor, refresh] = useServer(root, state.sessionId, shown, () => {
    if (!project.web) void detect(root, true);
  });
  // From the press until the host has looked at the terminal it started, the start is under way.
  const [pressed, setPressed] = useState<string | null>(null);
  const waiting = pressed !== null && (pressed === '' || answeredFor !== pressed);
  const running = status?.state === 'running';
  const page = useDevicePage(state.tabId, running && project.web, remember);
  const model = phoneById(state.model);
  const port = running ? status.port : null;
  const link = useLink(root, port, state.sessionId, shown);

  const inTerminal = async (run: () => Promise<{ readonly id: string }>, front: boolean) => {
    try {
      setPressed('');
      const info = await run();
      setPressed(info.id);
      remember({ sessionId: info.id });
      openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
      // The phone stays in front while the server starts; an install is watched in its terminal.
      if (!front) showTab(context, tabId, null);
      refresh();
    } catch (error) {
      setPressed(null);
      reportError('error', error);
      toast({ text: s.startFailed, tone: 'error' });
    }
  };
  const start = () =>
    inTerminal(() => {
      const plan = project.start;
      return plan.kind === 'script'
        ? host.call('terminal.runScript', { root, name: plan.name, owner: context.threadId })
        : host.call('terminal.create', {
            cwd: root,
            command: plan.command,
            title: 'Expo',
            owner: context.threadId,
          });
    }, false);
  const installWeb = () =>
    inTerminal(
      () =>
        host.call('terminal.create', {
          cwd: root,
          command: INSTALL_WEB_COMMAND,
          title: 'Expo',
          owner: context.threadId,
        }),
      true,
    );
  const showTerminal =
    state.sessionId === null
      ? null
      : () => panel.open({ kind: 'terminal', sessionId: state.sessionId });

  const phoneShown = running && project.web && page !== null;
  const words = status?.words ?? [];
  let body: ReactNode;
  if (status === undefined) body = <Loading label={s.device} />;
  else if (phoneShown) {
    body = (
      <Phone
        pageId={page}
        url={status.url ?? ''}
        model={model}
        orientation={state.orientation}
        appearance={state.appearance}
      />
    );
  } else if (running && !project.web) {
    body = (
      <Waits line={s.noWeb} words={[]} action={s.installWeb} icon="download" onPress={installWeb} />
    );
  } else if (running) body = <Loading label={s.device} />;
  else if (status.state === 'starting' || waiting) {
    body = (
      <Waits
        line={s.starting}
        words={waiting ? [] : words}
        action={showTerminal === null ? null : s.showTerminal}
        icon="terminal"
        onPress={showTerminal}
      />
    );
  } else {
    body = <Waits line={s.notRunning} words={words} action={s.start} icon="play" onPress={start} />;
  }

  return (
    <div className="dv-root">
      <div className="dock-bar">
        <span className="dock-bar-title" title={root}>
          {project.name}
        </span>
        {phoneShown && (
          <>
            <Menu
              align="end"
              trigger={<IconButton label={model.name} icon="smartphone" tooltipSide="top" />}
            >
              <MenuRadioGroup<string>
                value={model.id}
                onValueChange={(id) => remember({ model: id })}
              >
                {PHONES.map((phone) => (
                  <MenuRadioItem key={phone.id} value={phone.id} icon="smartphone">
                    {phone.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </Menu>
            <IconButton
              label={s.rotate}
              icon="rotate-ccw"
              tooltipSide="top"
              onClick={() =>
                remember({
                  orientation: state.orientation === 'portrait' ? 'landscape' : 'portrait',
                })
              }
            />
            <IconButton
              label={state.appearance === 'light' ? s.darkAppearance : s.lightAppearance}
              icon={state.appearance === 'light' ? 'moon' : 'sun'}
              tooltipSide="top"
              onClick={() =>
                remember({ appearance: state.appearance === 'light' ? 'dark' : 'light' })
              }
            />
            <IconButton
              label={s.reload}
              icon="rotate-cw"
              tooltipSide="top"
              onClick={() =>
                void host
                  .call('browser.go', { tabId: page, action: 'reload' })
                  .catch(() => undefined)
              }
            />
          </>
        )}
        {link !== null && (
          <Popover
            align="end"
            title={s.onYourPhone}
            hideTitle
            trigger={<IconButton label={s.onYourPhone} icon="qr-code" tooltipSide="top" />}
          >
            <ScanCode link={link} line={s.scanWith} />
          </Popover>
        )}
      </div>
      {body}
    </div>
  );
}

/**
 * The link Expo's phone app opens for the server on a port. Asked again until one comes: the
 * server prints it a moment after it answers, and its manifest takes seconds to build.
 */
function useLink(
  cwd: string,
  port: number | null,
  sessionId: string | null,
  active: boolean,
): string | null {
  const [link, setLink] = useState<{ readonly key: string; readonly value: string } | null>(null);
  const key = `${cwd}|${port}|${sessionId}`;
  const found = link !== null && link.key === key;
  useEffect(() => {
    if (port === null || found || !active) return;
    let live = true;
    let timer = 0;
    const ask = (): void => {
      host
        .call('device.link', { cwd, port, sessionId })
        .then((value) => {
          if (!live) return;
          if (value !== null) setLink({ key, value });
          else timer = window.setTimeout(ask, LINK_RETRY_MS);
        })
        .catch(() => {
          if (live) timer = window.setTimeout(ask, LINK_RETRY_MS);
        });
    };
    ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [cwd, port, sessionId, key, found, active]);
  return found ? link.value : null;
}

/** A state without a phone: one line, the server's own words when it said something, one action. */
function Waits({
  line,
  words,
  action,
  icon,
  onPress,
}: {
  readonly line: string;
  readonly words: readonly string[];
  readonly action: string | null;
  readonly icon: 'play' | 'terminal' | 'download';
  readonly onPress: (() => unknown) | null;
}) {
  return (
    <EmptyState
      line={line}
      action={
        <div className="dv-state">
          {words.length > 0 && <pre className="dv-words">{words.join('\n')}</pre>}
          {action !== null && onPress !== null && (
            <Button variant="outline" icon={icon} onClick={onPress}>
              {action}
            </Button>
          )}
        </div>
      }
    />
  );
}

/** Measures the box the phone may take (its content box). */
function useRoom(box: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined) return;
      const width = Math.floor(rect.width);
      const height = Math.floor(rect.height);
      setRoom((previous) =>
        previous !== null && previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [box]);
  return room;
}

/**
 * The phone: the black body, the glass and, on it, the page of the device's own
 * browser, told which phone it is on before it loads anything. Shrunk to fit
 * the panel, true size when there is room.
 */
function Phone({
  pageId,
  url,
  model,
  orientation,
  appearance,
}: {
  readonly pageId: string;
  readonly url: string;
  readonly model: PhoneModel;
  readonly orientation: DeviceSpec['orientation'];
  readonly appearance: DeviceSpec['appearance'];
}) {
  const s = useStrings(deviceStrings);
  const stage = useRef<HTMLDivElement>(null);
  const room = useRoom(stage);
  const covered = useCoverWhenOverlapped(stage, true);
  const page = useBrowserTab(pageId);
  const frame = frameOf(model, orientation);
  const scale = room === null ? null : fitScale(model, orientation, room.width, room.height);
  const [told, setTold] = useState<{ key: string; insets: boolean } | null>(null);
  const toldKey = useRef<string | null>(null);
  // A page that did not take what it was told is told again, twice at most.
  const [attempt, setAttempt] = useState(0);
  const key = `${pageId}|${model.id}|${orientation}|${appearance}`;

  // Tell the page; a change of scale alone (the panel resized) waits for the panel to settle.
  useEffect(() => {
    if (scale === null) return;
    const spec: DeviceSpec = { model: model.id, orientation, appearance, scale };
    let live = true;
    let retry = 0;
    const timer = window.setTimeout(
      () => {
        host
          .call('device.show', { tabId: pageId, spec })
          .then((result) => {
            if (!live) return;
            toldKey.current = key;
            setTold({ key, insets: result.insets });
          })
          .catch((error: unknown) => {
            reportError('error', error);
            if (live && attempt < 2)
              retry = window.setTimeout(() => setAttempt((n) => n + 1), 1500);
          });
      },
      toldKey.current === key ? 160 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.clearTimeout(retry);
    };
  }, [pageId, model.id, orientation, appearance, scale, key, attempt]);

  // Once told, the page loads the server's web build (again only when it shows another address).
  const ready = told !== null;
  const pageUrl = page?.url ?? null;
  useEffect(() => {
    if (!ready || pageUrl === null || url === '') return;
    if (pageUrl.startsWith(url.replace(/\/$/, ''))) return;
    void host.call('browser.navigate', { tabId: pageId, url }).catch((error: unknown) => {
      reportError('error', error);
    });
  }, [ready, pageUrl, url, pageId]);

  const bezel = scale === null ? 0 : bezelAt(model, scale);
  const radius = scale === null ? 0 : frame.radius * scale;
  return (
    <div ref={stage} className="dv-stage">
      {scale !== null && (
        <div className="dv-phone" style={{ padding: bezel, borderRadius: radius + bezel }}>
          <div
            className="dv-screen"
            style={{
              width: Math.round(frame.width * scale),
              height: Math.round(frame.height * scale),
              borderRadius: radius,
            }}
          >
            {ready && <BrowserView tabId={pageId} covered={covered} radius={Math.round(radius)} />}
          </div>
        </div>
      )}
      {ready && page?.loading === true && <p className="dv-note">{s.building}</p>}
      {told !== null && !told.insets && <p className="dv-note">{s.noInsets}</p>}
    </div>
  );
}
