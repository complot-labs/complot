import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { HistoryAction } from '../../../../shared/browser';
import type { HistoryEntry } from '../../../../shared/dock';
import type { PreviewOffers } from '../../../../shared/preview';
import { RpcError } from '../../../../shared/rpc/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { GroupLabel } from '../../../ui/GroupLabel';
import type { IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import {
  Menu,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
} from '../../../ui/Menu';
import { List, Row } from '../../../ui/Row';
import { toast } from '../../../ui/Toast';
import { BrowserView } from '../../browser/BrowserView';
import { views } from '../../browser/views';
import { startServer } from '../../code/preview/start';
import { previewOf, setClosed } from '../../code/preview/store';
import { previewStrings } from '../../code/preview/strings';
import { isDesk, messageTarget } from '../../code/workbench';
import { currentLayout, openTab } from '../actions';
import { useIntent } from '../hooks';
import type { DockTabProps } from '../kinds';
import { FindBar } from '../parts/FindBar';
import type { Intent } from '../store';
import { dockStrings } from '../strings';
import { AddressField } from './AddressField';
import {
  DEVICES,
  type Destination,
  type Device,
  destinationOf,
  deviceBox,
  memoryOf,
  pageName,
  readState,
  sameAddress,
  shownAddress,
} from './address';
import { CaptureLayer } from './CaptureLayer';
import { type Area, captureName, type Size } from './capture';
import { LookReason, SidePointer } from './Looking';
import { forgetPage, putPage, usePage } from './pages';
import { cropToPng } from './picture';
import { requestUrl } from './route';
import { browserTabStrings } from './strings';
import { useCoverWhenOverlapped, useNarrowerThan } from './useCoverWhenOverlapped';
import './browser-tab.css';

/** Below this the tool row keeps only what a browser cannot do without; the rest moves into More. */
const NARROW_BELOW = 420;
/** Pages visited lately, listed on an empty tab. */
const RECENT = 3;
/** How long "Add screenshot" waits for the picture of the page before it gives up. */
const STILL_WAIT_MS = 4000;

const DEVICE_ICONS: Readonly<Record<Device, IconName>> = {
  desktop: 'monitor',
  tablet: 'tablet',
  phone: 'smartphone',
};

const NO_OFFERS: PreviewOffers = { running: [], start: null };

/** A request is acted on once, however often its tab comes back to the front. */
const answered = new WeakSet<object>();

/**
 * One browser tab of the side panel: a page of the person's own browser
 * profile under an address bar.
 *
 * Nothing loads by itself. A tab that came back from storage (or whose page
 * went away with the app) shows what it remembers and one action; the page
 * opens when the person asks: a press on the tab, Enter in the address field,
 * a link another part of the app sends here. The page itself is a native view
 * placed where its box is, so whatever of the app lies over it swaps it for a
 * still image first.
 */
export default function BrowserTab({ tab, context, request, remember }: DockTabProps) {
  const s = useStrings(browserTabStrings);
  const d = useStrings(dockStrings);
  const p = useStrings(previewStrings);
  const engineId = useSetting('dock.searchEngine');
  const state = readState(tab.state);
  const page = usePage(state.tabId);
  const threadId = context.threadId;

  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const loadButton = useRef<HTMLButtonElement>(null);

  /** The address being opened, until its page exists. */
  const [opening, setOpening] = useState<string | null>(null);
  const openingNow = useRef(false);
  /** Why this tab came to the front (`store.ts`); acted on once its page is known. */
  const [intent, setIntent] = useState<Intent | null>(null);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [findText, setFindText] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [storing, setStoring] = useState(false);
  const [recent, setRecent] = useState<readonly HistoryEntry[] | null>(null);
  const [offers, setOffers] = useState<PreviewOffers>(NO_OFFERS);
  const [room, setRoom] = useState(0);
  const narrow = useNarrowerThan(root, NARROW_BELOW);

  const tabId = state.tabId;
  const checking = tabId !== null && page === undefined;
  const live = tabId !== null && page != null ? page : null;
  const url =
    live !== null && live.url !== '' && live.url !== 'about:blank'
      ? live.url
      : (opening ?? state.url ?? '');
  const name = pageName(live !== null ? live.title : state.title, url, s.newPage);
  const mode: 'page' | 'wait' | 'rest' | 'new' =
    live !== null
      ? 'page'
      : checking || opening !== null
        ? 'wait'
        : state.url !== null
          ? 'rest'
          : 'new';

  const overlapped = useCoverWhenOverlapped(box, live !== null);
  const covered = overlapped || listOpen || deviceOpen || moreOpen || capturing;

  const fail = (error: unknown): void => {
    const bad = error instanceof RpcError && error.code === 'browser.bad_address';
    toast({ text: bad ? s.badAddress : s.openFailed, tone: 'error' });
  };

  /**
   * Goes to an address: in the page this tab holds, or in a page opened for it now. `asked`: the
   * person asked for it (its address, its tab, a link they pressed), so the page may take the
   * keyboard as it loads; a page shown by itself never takes it.
   */
  const go = (target: string, asked = true): void => {
    const ask = (pageId: string): void => {
      if (asked) views.send({ type: 'asked', tabId: pageId });
    };
    if (live !== null) {
      const pageId = live.id;
      void host
        .call('browser.navigate', { tabId: pageId, url: target })
        .then(() => ask(pageId))
        .catch(fail);
      return;
    }
    if (openingNow.current) return;
    openingNow.current = true;
    setOpening(target);
    void host
      .call('browser.open', { profile: 'person', url: target })
      .then((opened) => {
        // The tab was closed while its page opened: the page goes with it.
        if (currentLayout(context)?.tabs.some((item) => item.id === tab.id) !== true) {
          void host.call('browser.close', { tabId: opened.id }).catch(() => undefined);
          return;
        }
        putPage(opened);
        remember({ tabId: opened.id, url: target });
        ask(opened.id);
      })
      .catch(fail)
      .finally(() => {
        openingNow.current = false;
        setOpening(null);
      });
  };
  const goTo = (destination: Destination): void => go(destination.url);

  const history = (action: HistoryAction): void => {
    if (live === null) return;
    const pageId = live.id;
    void host
      .call('browser.go', { tabId: pageId, action })
      // The person's own back, forward or reload: the page loads as one they asked for.
      .then(() => {
        if (action !== 'stop') views.send({ type: 'asked', tabId: pageId });
      })
      .catch(() => undefined);
  };
  const zoom = (level: 'in' | 'out' | 'reset'): void => {
    if (live === null) return;
    void host.call('browser.zoom', { tabId: live.id, level }).catch(() => undefined);
  };

  // The engine tab this one remembered is gone (the app restarted, or something closed it).
  useEffect(() => {
    if (tabId === null || page !== null) return;
    forgetPage(tabId);
    remember({ tabId: undefined });
  }, [tabId, page, remember]);

  // The tab remembers where its page is and what it is called, so it can say so without it.
  const liveUrl = live?.url ?? null;
  const liveTitle = live?.title ?? '';
  const liveLoading = live?.loading === true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the page is worth a look
  useEffect(() => {
    if (liveUrl === null) return;
    const patch = memoryOf(state, { url: liveUrl, title: liveTitle, loading: liveLoading });
    if (patch !== null) remember(patch);
  }, [liveUrl, liveTitle, liveLoading]);

  // A link sent here by another part of the app: once, when the tab knows whether it has a page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `request` and `checking` are the signals
  useEffect(() => {
    if (request === null || request.kind !== 'browser' || checking || answered.has(request)) return;
    answered.add(request);
    const destination = destinationOf(requestUrl(request) ?? '', engineId);
    if (destination === null) return;
    if (live !== null && sameAddress(live.url, destination.url)) return;
    go(destination.url);
  }, [request, checking]);

  useIntent(threadId, tab.id, setIntent);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `intent` and `mode` are the signals
  useEffect(() => {
    if (intent === null || mode === 'wait') return;
    setIntent(null);
    if (mode === 'page') {
      // The keys of a browser work from the tab itself; a page takes them when it is pressed.
      if (intent === 'focus' && isDesk(context)) root.current?.focus();
      return;
    }
    if (mode === 'rest') {
      // Asked for: the page loads. Shown by itself: it loads, and the keyboard stays where it is.
      // Reached by the keyboard: its one action takes the focus.
      if (intent === 'focus') loadButton.current?.focus();
      else if (state.url !== null) go(state.url, intent === 'ask');
    } else if (intent !== 'show') address.current?.focus();
  }, [intent, mode]);

  // An empty tab lists what the thread's project serves now, or what starts it, and the pages
  // visited lately.
  useEffect(() => {
    if (mode !== 'new') return;
    let current = true;
    void host
      .call('preview.offers', { threadId })
      .then((next) => {
        if (current) setOffers(next);
      })
      .catch(() => undefined);
    void host
      .call('dock.history', { query: '', limit: RECENT })
      .catch(() => [])
      .then((entries) => {
        if (current) setRecent(entries);
      });
    return () => {
      current = false;
    };
  }, [mode, threadId]);

  /** The project's own script, in a terminal tab; this tab waits for its page and shows it. */
  const startProject = async (start: NonNullable<PreviewOffers['start']>): Promise<void> => {
    try {
      const session = await startServer(context, tab.id, start);
      if (previewOf(threadId)?.closed === true) setClosed(threadId, false);
      const { root, name: project, script, command } = start;
      remember({
        preview: true,
        previewStart: { root, name: project, script, command },
        previewSession: session,
      });
    } catch {
      toast({ text: p.startFailed, tone: 'error' });
    }
  };

  // A page that opens another (a link in a new tab) gets a tab of its own, right after this one.
  useEffect(() => {
    if (tabId === null) return;
    return host.on('browser.tabChanged', (opened) => {
      if (opened.profile !== 'person' || opened.openedBy !== 'page' || opened.openerId === null) {
        return;
      }
      const tabs = currentLayout(context)?.tabs.filter((item) => item.kind === 'browser') ?? [];
      if (tabs.some((item) => item.state.tabId === opened.id)) return;
      const opener = tabs.find((item) => item.state.tabId === opened.openerId);
      if (opener === undefined) return;
      putPage(opened);
      openTab(context, 'browser', { tabId: opened.id, url: opened.url }, { after: opener.id });
    });
  }, [tabId, context]);

  // The picture of the page while it is covered: what a screenshot is cut from.
  const still = useRef<string | null>(null);
  const stillWaiters = useRef<((dataUrl: string) => void)[]>([]);
  useEffect(() => {
    if (tabId === null) return;
    still.current = null;
    return views.onStill(tabId, (message) => {
      still.current = message.dataUrl;
      if (message.dataUrl === null) return;
      for (const resolve of stillWaiters.current.splice(0)) resolve(message.dataUrl);
    });
  }, [tabId]);
  const takeStill = (): Promise<string> => {
    if (still.current !== null) return Promise.resolve(still.current);
    return new Promise((resolve) => {
      const waiter = (dataUrl: string): void => {
        clearTimeout(timer);
        resolve(dataUrl);
      };
      const timer = setTimeout(() => {
        stillWaiters.current = stillWaiters.current.filter((item) => item !== waiter);
        resolve('');
      }, STILL_WAIT_MS);
      stillWaiters.current.push(waiter);
    });
  };

  const takePicture = async (area: Area | null, size: Size): Promise<void> => {
    if (storing) return;
    setStoring(true);
    let failure = s.captureNoImage;
    try {
      const dataUrl = await takeStill();
      if (dataUrl === '') throw new Error('no picture of the page');
      const png = await cropToPng(dataUrl, area, size);
      failure = s.captureNotStored;
      const stored = await host.call('dock.storeCapture', {
        dataUrl: png,
        name: captureName(name),
      });
      failure = s.captureNoMessage;
      const target = messageTarget(threadId);
      if (target === null) throw new Error('no message on screen');
      target.add({ kind: 'image', path: stored.path, name: stored.name });
      toast(isDesk(context) ? d.addedToTerminal : s.added);
    } catch {
      toast({ text: failure, tone: 'error' });
    } finally {
      setStoring(false);
      setCapturing(false);
    }
  };

  // Find in page.
  const findOn = useRef(false);
  findOn.current = finding && live !== null;
  const search = (text: string, forward: boolean, next: boolean): void => {
    if (live === null) return;
    if (text === '') void host.call('browser.stopFind', { tabId: live.id }).catch(() => undefined);
    else {
      void host
        .call('browser.find', { tabId: live.id, text, forward, next })
        .catch(() => undefined);
    }
  };
  const openFind = (): void => {
    if (live === null) return;
    if (finding) {
      findInput.current?.focus();
      findInput.current?.select();
    } else setFinding(true);
  };
  const closeFind = (): void => {
    setFinding(false);
    setFindText('');
    if (live !== null) {
      void host.call('browser.stopFind', { tabId: live.id }).catch(() => undefined);
    }
    root.current?.focus();
  };
  // The marks of a search do not outlive the tab's body.
  useEffect(() => {
    if (tabId === null) return;
    return () => {
      if (findOn.current) void host.call('browser.stopFind', { tabId }).catch(() => undefined);
    };
  }, [tabId]);
  const found = live?.find != null && live.find.text === findText ? live.find : null;

  // The room the page has, measured only while a device width asks for it (its tooltip says what fits).
  const device = state.device;
  useLayoutEffect(() => {
    const element = stage.current;
    if (element === null || device === 'desktop' || mode !== 'page') return;
    const resize = new ResizeObserver((entries) => {
      setRoom(Math.floor(entries[0]?.contentRect.width ?? 0));
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, [device, mode]);

  const deviceNames: Readonly<Record<Device, string>> = {
    desktop: s.desktop,
    tablet: s.tablet,
    phone: s.phone,
  };
  const fit = deviceBox(device, room);
  const deviceTip =
    fit.width === null || fit.wanted === null
      ? s.deviceWidth
      : fit.clamped
        ? s.deviceClamped(deviceNames[device], fit.width, fit.wanted)
        : s.deviceFits(deviceNames[device], fit.wanted);
  const deviceChoices = (
    <MenuRadioGroup<Device> value={device} onValueChange={(next) => remember({ device: next })}>
      {DEVICES.map((item) => (
        <MenuRadioItem key={item} value={item} icon={DEVICE_ICONS[item]}>
          {deviceNames[item]}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
  const canCapture = live !== null && messageTarget(threadId) !== null;
  const addScreenshot = isDesk(context) ? s.addScreenshotToTerminal : s.addScreenshot;

  // The keys of a browser, while the focus is in this tab (a page keeps the keys typed into it).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (capturing || event.metaKey) return;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey && !event.altKey && !event.shiftKey;
    const alt = event.altKey && !event.ctrlKey && !event.shiftKey;
    let handled = true;
    if (ctrl && key === 'l') {
      address.current?.focus();
      address.current?.select();
    } else if (live === null) handled = false;
    else if (ctrl && key === 'f') openFind();
    else if ((ctrl && key === 'r') || (key === 'f5' && !event.ctrlKey && !event.altKey)) {
      history('reload');
    } else if (alt && key === 'arrowleft') history('back');
    else if (alt && key === 'arrowright') history('forward');
    else if (event.ctrlKey && !event.altKey && (key === '=' || key === '+')) zoom('in');
    else if (ctrl && key === '-') zoom('out');
    else if (ctrl && key === '0') zoom('reset');
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the controls inside pass through here
    <div ref={root} className="db-root" tabIndex={-1} onKeyDown={onKeyDown}>
      <div ref={bar} className="dock-bar db-bar">
        <IconButton
          label={s.back}
          icon="arrow-left"
          keys="Alt+ArrowLeft"
          tooltipSide="top"
          disabled={live === null || !live.canGoBack}
          onClick={() => history('back')}
        />
        <IconButton
          label={s.forward}
          icon="arrow-right"
          keys="Alt+ArrowRight"
          tooltipSide="top"
          disabled={live === null || !live.canGoForward}
          onClick={() => history('forward')}
        />
        {live?.loading === true ? (
          <IconButton label={s.stop} icon="x" tooltipSide="top" onClick={() => history('stop')} />
        ) : (
          <IconButton
            label={s.reload}
            icon="rotate-cw"
            keys="Ctrl+R"
            tooltipSide="top"
            disabled={live === null}
            onClick={() => history('reload')}
          />
        )}
        <AddressField
          url={url}
          engineId={engineId}
          anchor={bar}
          inputRef={address}
          onGo={goTo}
          onListChange={setListOpen}
        />
        {live !== null && !narrow && (
          <Menu
            align="end"
            onOpenChange={setDeviceOpen}
            trigger={<IconButton label={deviceTip} icon={DEVICE_ICONS[device]} tooltipSide="top" />}
          >
            {deviceChoices}
          </Menu>
        )}
        {canCapture && !narrow && (
          <IconButton
            label={addScreenshot}
            icon="camera"
            tooltipSide="top"
            pressed={capturing}
            onClick={() => setCapturing((on) => !on)}
          />
        )}
        {live !== null && (
          <Menu
            align="end"
            finalFocus={findInput}
            onOpenChange={setMoreOpen}
            trigger={<IconButton label={d.more} icon="ellipsis" tooltipSide="top" />}
          >
            {narrow && (
              <>
                <MenuSub icon={DEVICE_ICONS[device]} label={s.deviceWidth}>
                  {deviceChoices}
                </MenuSub>
                {canCapture && (
                  <MenuItem icon="camera" onSelect={() => setCapturing(true)}>
                    {addScreenshot}
                  </MenuItem>
                )}
                <MenuSeparator />
              </>
            )}
            <MenuItem icon="zoom-in" keys="Ctrl++" keepOpen onSelect={() => zoom('in')}>
              {s.zoomIn}
            </MenuItem>
            <MenuItem icon="zoom-out" keys="Ctrl+-" keepOpen onSelect={() => zoom('out')}>
              {s.zoomOut}
            </MenuItem>
            {/* At 100 % there is nothing to reset: the row is there only once the page is zoomed. */}
            {Math.round(live.zoom * 100) !== 100 && (
              <MenuItem icon="rotate-ccw" keys="Ctrl+0" keepOpen onSelect={() => zoom('reset')}>
                {s.resetZoom}
                <span className="db-menu-note">{s.percent(Math.round(live.zoom * 100))}</span>
              </MenuItem>
            )}
            <MenuItem icon="search" keys="Ctrl+F" onSelect={openFind}>
              {s.findInPage}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="external-link" onSelect={() => window.open(live.url, '_blank')}>
              {s.openInSystemBrowser}
            </MenuItem>
            <MenuItem
              icon="code"
              onSelect={() =>
                void host.call('browser.devtools', { tabId: live.id }).catch(() => undefined)
              }
            >
              {s.devTools}
            </MenuItem>
          </Menu>
        )}
      </div>
      <LookReason threadId={threadId} />

      {/* A page that did not load has nothing to look through. */}
      {finding && live !== null && live.error === null && (
        <FindBar
          tooltipSide="top"
          value={findText}
          inputRef={findInput}
          onChange={(text) => {
            setFindText(text);
            search(text, true, false);
          }}
          onNext={() => search(findText, true, true)}
          onPrevious={() => search(findText, false, true)}
          onClose={closeFind}
          count={found === null ? null : { active: found.active, total: found.matches }}
          notFound={found !== null && found.matches === 0}
        />
      )}

      {mode === 'page' && live !== null ? (
        <div
          ref={stage}
          className="db-stage"
          data-device={device}
          style={
            fit.wanted === null
              ? undefined
              : ({ '--db-page-w': `${fit.wanted}px` } as CSSProperties)
          }
        >
          <div ref={box} className="db-page">
            <BrowserView tabId={live.id} covered={covered} addressShown />
            <SidePointer tabId={live.id} threadId={threadId} agent={live.agent} covered={covered} />
            {capturing && (
              <CaptureLayer
                busy={storing}
                onTake={(area, size) => void takePicture(area, size)}
                onCancel={() => setCapturing(false)}
              />
            )}
          </div>
        </div>
      ) : mode === 'rest' ? (
        <EmptyState
          title={name}
          line={<span className="db-rest-address">{shownAddress(url)}</span>}
          action={
            <Button ref={loadButton} variant="outline" size={28} onClick={() => go(url)}>
              {s.loadPage}
            </Button>
          }
        />
      ) : mode === 'new' ? (
        <div className="db-start">
          {(offers.running.length > 0 || offers.start !== null) && (
            <section>
              <GroupLabel>{s.thisProject}</GroupLabel>
              <List label={s.thisProject}>
                {offers.running.map((address) => (
                  <Row
                    key={address}
                    icon="globe"
                    size={30}
                    title={shownAddress(address)}
                    onClick={() => go(address)}
                  />
                ))}
                {offers.start !== null && (
                  <Row
                    icon="play"
                    size={30}
                    title={s.startProject(offers.start.name)}
                    trailing={<span className="db-recent-address">{offers.start.command}</span>}
                    data-ship="start-project"
                    onClick={() => {
                      if (offers.start !== null) void startProject(offers.start);
                    }}
                  />
                )}
              </List>
            </section>
          )}
          {recent !== null &&
            recent.length === 0 &&
            offers.running.length === 0 &&
            offers.start === null && <p className="db-start-note">{s.noRecent}</p>}
          {recent !== null && recent.length > 0 && (
            <section>
              <GroupLabel>{s.recent}</GroupLabel>
              <List label={s.recent}>
                {recent.map((entry) => (
                  <Row
                    key={entry.url}
                    icon="globe"
                    size={30}
                    title={entry.title.trim() === '' ? shownAddress(entry.url) : entry.title}
                    trailing={
                      entry.title.trim() === '' ? undefined : (
                        <span className="db-recent-address">{shownAddress(entry.url)}</span>
                      )
                    }
                    onClick={() => go(entry.url)}
                  />
                ))}
              </List>
            </section>
          )}
        </div>
      ) : (
        <div className="db-stage" />
      )}
    </div>
  );
}
