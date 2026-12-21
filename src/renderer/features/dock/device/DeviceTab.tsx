import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  bezelAt,
  DEFAULT_PHONE,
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
import { Menu, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../../ui/Menu';
import { BrowserView } from '../../browser/BrowserView';
import { useBrowserTab } from '../../browser/views';
import { useInstallOffer } from '../../code/install';
import { codeStrings } from '../../code/strings';
import type { ThreadContext } from '../../code/workbench';
import { LookReason, SidePointer } from '../browser/Looking';
import { useCoverWhenOverlapped } from '../browser/useCoverWhenOverlapped';
import type { DockTabProps } from '../kinds';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { useRoom, Waits } from './parts';
import { pickPhone, useProject, useProjectPhone } from './projects';
import { useExpoServer } from './server';
import { readDeviceState } from './sources';
import { deviceStrings } from './strings';
import './device-tab.css';

/**
 * The Device tab: the web build of the thread's Expo app on a drawn phone, an
 * iPhone or an Android phone, as the person picks per project. It finds the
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
  // The project's phone, as the person last picked it in any thread of it; the tab keeps the
  // same in its own state, so the thread's agent is told the phone that is drawn.
  const projectPhone = useProjectPhone(context);
  const model = phoneById(projectPhone ?? state.model ?? DEFAULT_PHONE);
  useEffect(() => {
    if (projectPhone != null && projectPhone !== state.model) remember({ model: projectPhone });
  }, [projectPhone, state.model, remember]);

  // Drawn once the project's phone is known: a phone that changed after it showed would jump.
  const phoneShown = running && project.web && page !== null && projectPhone !== undefined;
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
        key={page}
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
        {phoneShown && (
          <>
            <Menu
              align="end"
              trigger={<IconButton label={model.name} icon="smartphone" tooltipSide="top" />}
            >
              <MenuRadioGroup<string>
                value={model.id}
                onValueChange={(id) => {
                  remember({ model: id });
                  pickPhone(context, id);
                }}
              >
                {/* The iPhones, then the Android phones: one line between the two. */}
                {PHONES.map((phone, index) => (
                  <Fragment key={phone.id}>
                    {index > 0 && PHONES[index - 1]?.platform !== phone.platform && (
                      <MenuSeparator />
                    )}
                    <MenuRadioItem value={phone.id} icon="smartphone">
                      {phone.name}
                    </MenuRadioItem>
                  </Fragment>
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
      </div>
      <LookReason threadId={context.threadId} />
      {body}
    </div>
  );
}

/** How long the room keeps its size before the page is first told it (an opening panel). */
const SETTLE_MS = 160;

/** The phone, its turn and its appearance: what the page lays out for, apart from its size. */
const shapeOf = (spec: DeviceSpec): string =>
  `${spec.model}|${spec.orientation}|${spec.appearance}`;
const specKey = (spec: DeviceSpec): string => `${shapeOf(spec)}|${spec.scale}`;

/** The page shows the server's web build (any path of it). */
function onApp(pageUrl: string, url: string): boolean {
  return url !== '' && pageUrl.startsWith(url.replace(/\/$/, ''));
}

/**
 * The phone: the black body, the glass and, on it, the page of the device's own
 * browser, told which phone it is on before it loads anything. Shrunk to fit
 * the panel, true size when there is room.
 *
 * The page comes on the glass once, when it was told the phone as it is drawn
 * and has loaded the app: until then the glass stays unlit, in its place, so
 * the first thing seen is the settled one. A note under the phone has a line
 * of its own, there with or without words, so it never moves the phone.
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
  const box = useRef<HTMLDivElement>(null);
  const room = useRoom(box);
  const covered = useCoverWhenOverlapped(box, true);
  const page = useBrowserTab(pageId);
  const wanted: DeviceSpec | null =
    room === null
      ? null
      : {
          model: model.id,
          orientation,
          appearance,
          scale: fitScale(model, orientation, room.width, room.height),
        };
  const wantedKey = wanted === null ? null : specKey(wanted);
  const [told, setTold] = useState<{ spec: DeviceSpec; insets: boolean } | null>(null);
  const toldKey = told === null ? null : specKey(told.spec);
  // A page that did not take what it was told is told again, twice at most.
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(wanted);
  latest.current = wanted;
  // One word to the page at a time; what changed meanwhile goes when it answered.
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Tell the page. The first word waits until the room keeps its size (an opening panel is told
  // once, at its end); after it, every change goes at once, the newest when the page answered.
  const first = told === null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wantedKey` stands for `latest`
  useEffect(() => {
    const spec = latest.current;
    if (spec === null || wantedKey === toldKey || busy.current) return;
    const send = (): void => {
      busy.current = true;
      host
        .call('device.show', { tabId: pageId, spec })
        .then((result) => {
          busy.current = false;
          if (mounted.current) setTold({ spec, insets: result.insets });
        })
        .catch((error: unknown) => {
          busy.current = false;
          reportError('error', error);
          if (attempt >= 2) return;
          window.setTimeout(() => {
            if (mounted.current) setAttempt((n) => n + 1);
          }, 1500);
        });
    };
    if (!first) {
      send();
      return;
    }
    const timer = window.setTimeout(send, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [pageId, wantedKey, toldKey, attempt]);

  // Once told, the page loads the server's web build (again only when it shows another address).
  const pageUrl = page?.url ?? null;
  useEffect(() => {
    if (first || pageUrl === null || url === '' || onApp(pageUrl, url)) return;
    void host.call('browser.navigate', { tabId: pageId, url }).catch((error: unknown) => {
      reportError('error', error);
    });
  }, [first, pageUrl, url, pageId]);

  // The page comes on the glass once, when it has the app (or says why it has not) and was told
  // the phone as it is drawn now; from then on it stays, through its own loads.
  const [lit, setLit] = useState(false);
  const loaded =
    page != null &&
    !page.loading &&
    (page.crashed || page.error !== null || (pageUrl !== null && onApp(pageUrl, url)));
  useEffect(() => {
    if (!lit && loaded && toldKey !== null && toldKey === wantedKey) setLit(true);
  }, [lit, loaded, toldKey, wantedKey]);

  // The phone follows the room as it changes size. Another phone or a turn is drawn when the page
  // has it: until then the glass keeps the phone the page lays out for.
  const drawn =
    lit && told !== null && wanted !== null && shapeOf(told.spec) !== shapeOf(wanted)
      ? told.spec
      : wanted;
  if (drawn === null) {
    return (
      <div className="dv-stage">
        <div ref={box} className="dv-room" />
        <p className="dv-note" />
      </div>
    );
  }
  const shape = phoneById(drawn.model);
  const frame = frameOf(shape, drawn.orientation);
  const bezel = bezelAt(shape, drawn.scale);
  const radius = frame.radius * drawn.scale;
  // Building: only while the glass waits for the app's first load.
  const note =
    !lit && told !== null && page?.loading === true
      ? s.building
      : told !== null && !told.insets
        ? s.noInsets
        : '';
  return (
    <div className="dv-stage">
      <div ref={box} className="dv-room">
        <div className="dv-phone" style={{ padding: bezel, borderRadius: radius + bezel }}>
          <div
            className="dv-screen"
            style={{
              width: Math.round(frame.width * drawn.scale),
              height: Math.round(frame.height * drawn.scale),
              borderRadius: radius,
            }}
          >
            {lit && <BrowserView tabId={pageId} covered={covered} radius={Math.round(radius)} />}
            {lit && (
              <SidePointer
                tabId={pageId}
                threadId={threadId}
                agent={page?.agent ?? null}
                covered={covered}
              />
            )}
          </div>
        </div>
      </div>
      <p className="dv-note">{note}</p>
    </div>
  );
}
