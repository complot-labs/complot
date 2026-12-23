import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { phoneById, secondPhone } from '../../../../shared/device';
import type { ExpoProject } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { useBrowserTab } from '../../browser/views';
import { useInstallOffer } from '../../code/install';
import { codeStrings } from '../../code/strings';
import type { ThreadContext } from '../../code/workbench';
import { LookReason } from '../browser/Looking';
import type { DockTabProps } from '../kinds';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { type PhoneAt, Phones } from './Phones';
import { Waits } from './parts';
import { pickPhones, useProject, useProjectPhones } from './projects';
import { useExpoServer } from './server';
import { closePage, phonesOf, readDeviceState } from './sources';
import { deviceStrings } from './strings';
import './device-tab.css';

/**
 * The Device tab: the web build of the folder's Expo app on a drawn phone, or
 * on two of them beside each other (an iPhone, an Android phone), as the person
 * picks per project. It finds the project's dev server by itself; when none
 * answers, one press starts it in a terminal the person sees and can stop. Only
 * while it is in front does it look at the server (and only while the window is
 * shown); a phone's page sleeps with the rest of the panel's pages when it is
 * not seen.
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
  /** What the tab remembers the page under. */
  name: 'tabId' | 'secondTabId',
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
      .then((opened) => remember({ [name]: opened.id }))
      .catch((error: unknown) => reportError('error', error))
      .finally(() => {
        opening.current = false;
      });
  }, [wanted, gone, name, remember]);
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
  // The project's phones, as the person last picked them in any thread of it; the tab keeps the
  // same in its own state, so the thread's agent is told the phones that are drawn.
  const picked = useProjectPhones(context);
  const models = phonesOf(picked ?? null, state);
  const two = models.length > 1;
  const [model, secondModel] = models;
  useEffect(() => {
    if (picked == null) return;
    if (model !== state.model || (secondModel ?? null) !== state.secondModel) {
      remember({ model, secondModel });
    }
  }, [picked, model, secondModel, state.model, state.secondModel, remember]);
  // Drawn once the project's phones are known: one that changed after it showed would jump.
  const on = running && project.web && picked !== undefined;
  const page = useDevicePage(state.tabId, 'tabId', on, remember);
  // The second's own page is made the first time that phone is seen.
  const [secondSeen, setSecondSeen] = useState(false);
  const secondPage = useDevicePage(
    state.secondTabId,
    'secondTabId',
    on && two && secondSeen,
    remember,
  );
  const seen = useCallback((at: number) => {
    if (at === 1) setSecondSeen(true);
  }, []);
  // The second was taken away, here or in another thread of the project: its page goes with it.
  const left = on && !two ? state.secondTabId : null;
  useEffect(() => {
    if (left === null) return;
    closePage(left);
    remember({ secondTabId: undefined });
  }, [left, remember]);

  const phoneShown = on && page !== null;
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
  const pick = (next: readonly string[]): void => {
    remember({ model: next[0], secondModel: next[1] });
    pickPhones(context, next);
  };
  const remove = (at: number): void => {
    const staying = models[1 - at];
    if (staying === undefined) return;
    // The one that stays keeps its own page, whichever of the two it was.
    const [goes, stays] =
      at === 0 ? [state.tabId, state.secondTabId] : [state.secondTabId, state.tabId];
    if (goes !== null) closePage(goes);
    remember({ tabId: stays ?? undefined, secondTabId: undefined });
    pick([staying]);
  };
  const reload = (): void => {
    for (const id of [page, secondPage]) {
      if (id === null) continue;
      void host.call('browser.go', { tabId: id, action: 'reload' }).catch(() => undefined);
    }
  };
  const words = status?.words ?? [];
  let body: ReactNode;
  if (status === undefined) body = <Loading label={s.device} />;
  else if (phoneShown) {
    const pages = [page, secondPage];
    body = (
      <Phones
        phones={models.map(
          (id, at): PhoneAt => ({
            model: phoneById(id),
            pageId: pages[at] ?? null,
          }),
        )}
        threadId={context.threadId}
        url={status.url ?? ''}
        orientation={state.orientation}
        appearance={state.appearance}
        onModel={(at, id) => pick(models.map((one, index) => (index === at ? id : one)))}
        onRemove={remove}
        onSeen={seen}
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
            {!two && (
              <IconButton
                label={s.addPhone}
                icon="plus"
                tooltipSide="top"
                onClick={() => pick([...models, secondPhone(models[0])])}
              />
            )}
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
            <IconButton label={s.reload} icon="rotate-cw" tooltipSide="top" onClick={reload} />
          </>
        )}
      </div>
      <LookReason threadId={context.threadId} />
      {body}
    </div>
  );
}
