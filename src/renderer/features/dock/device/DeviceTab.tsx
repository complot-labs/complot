import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  bezelAt,
  type DeviceSpec,
  fitScale,
  frameOf,
  PHONES,
  type PhoneModel,
  phoneById,
} from '../../../../shared/device';
import type { ExpoProject } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { BrowserView } from '../../browser/BrowserView';
import { useBrowserTab } from '../../browser/views';
import { useInstallOffer } from '../../code/install';
import { codeStrings } from '../../code/strings';
import type { ThreadContext } from '../../code/workbench';
import { LookReason, SidePointer } from '../browser/Looking';
import { useCoverWhenOverlapped } from '../browser/useCoverWhenOverlapped';
import type { DockTabProps } from '../kinds';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { AndroidSource } from './AndroidSource';
import { SourceMenu, useRoom, Waits } from './parts';
import { useProject } from './projects';
import { ScanCode } from './ScanCode';
import { useExpoServer } from './server';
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
  const Source = readDeviceState(tab.state).source === 'android' ? AndroidSource : WebSource;
  return (
    <Source
      tabId={tab.id}
      raw={tab.state}
      context={context}
      project={project}
      remember={remember}
    />
  );
}

/** How soon the link is asked again while the server has not given one. */
const LINK_RETRY_MS = 3000;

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

export interface WebSourceProps {
  readonly tabId: string;
  readonly raw: Readonly<Record<string, unknown>>;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly remember: DockTabProps['remember'];
}

/** The web build of an Expo project, on the phone. */
function WebSource({ tabId, raw, context, project, remember }: WebSourceProps) {
  const s = useStrings(deviceStrings);
  const c = useStrings(codeStrings);
  const state = readDeviceState(raw);
  const shown = useWindowVisibility() !== 'hidden';
  const root = project.root;
  const { status, waiting, start, installWeb, showTerminal } = useExpoServer({
    tabId,
    state,
    context,
    project,
    remember,
    failed: s.startFailed,
  });
  const running = status?.state === 'running';
  // A copy without its packages cannot start the server: the offer stands where Start would.
  const stopped = status !== undefined && status.state === 'stopped' && !waiting;
  const offer = useInstallOffer({ root, context, on: shown && stopped, onInstalled: start });
  const page = useDevicePage(state.tabId, running && project.web, remember);
  const model = phoneById(state.model);
  const port = running ? status.port : null;
  const link = useLink(root, port, state.sessionId, shown);

  const phoneShown = running && project.web && page !== null;
  // The thread's agent turns the drawn phone as the person's own control does.
  const orientation = state.orientation;
  useEffect(
    () =>
      host.on('device.agentRotate', (event: { threadId: string; dockTabId: string }) => {
        if (event.dockTabId !== tabId || event.threadId !== context.threadId) return;
        remember({ orientation: orientation === 'portrait' ? 'landscape' : 'portrait' });
      }),
    [tabId, context.threadId, orientation, remember],
  );
  const words = status?.words ?? [];
  let body: ReactNode;
  if (status === undefined) body = <Loading label={s.device} />;
  else if (phoneShown) {
    body = (
      <Phone
        pageId={page}
        threadId={context.threadId}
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
  } else if (offer.state === 'installing') {
    body = (
      <Waits
        line={c.installingPackages}
        words={[]}
        action={offer.showTerminal === null ? null : c.showInstall}
        icon="terminal"
        onPress={offer.showTerminal}
      />
    );
  } else if (offer.missing === true) {
    body = (
      <Waits
        line={offer.state === 'failed' ? c.installFailed : c.noPackages}
        words={[]}
        action={c.installPackages}
        icon="download"
        onPress={offer.install}
      />
    );
  } else if (offer.missing === undefined) body = <Loading label={s.device} />;
  else {
    body = <Waits line={s.notRunning} words={words} action={s.start} icon="play" onPress={start} />;
  }

  return (
    <div className="dv-root">
      <div className="dock-bar">
        <span className="dock-bar-title" title={root}>
          {project.name}
        </span>
        <SourceMenu source="web" remember={remember} />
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
      <LookReason threadId={context.threadId} />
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

/**
 * The phone: the black body, the glass and, on it, the page of the device's own
 * browser, told which phone it is on before it loads anything. Shrunk to fit
 * the panel, true size when there is room.
 */
function Phone({
  pageId,
  threadId,
  url,
  model,
  orientation,
  appearance,
}: {
  readonly pageId: string;
  /** The thread whose agent's pointer is shown over the page. */
  readonly threadId: string;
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
            {ready && (
              <SidePointer
                tabId={pageId}
                threadId={threadId}
                agent={page?.agent ?? null}
                covered={covered}
              />
            )}
          </div>
        </div>
      )}
      {ready && page?.loading === true && <p className="dv-note">{s.building}</p>}
      {told !== null && !told.insets && <p className="dv-note">{s.noInsets}</p>}
    </div>
  );
}
