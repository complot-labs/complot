import type { ReactNode } from 'react';
import type { ExpoProject } from '../../../../shared/expo';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { useInstallOffer } from '../../code/install';
import { codeStrings } from '../../code/strings';
import type { ThreadContext } from '../../code/workbench';
import type { DockTabProps } from '../kinds';
import { Loading } from '../parts/Waiting';
import { Waits } from './parts';
import { useExpoServer } from './server';
import { deviceStrings } from './strings';

export interface ExpoApp {
  /** The page of its web build, while its server answers; else null. */
  readonly url: string | null;
  /** What to say while it does not, with the one thing to do about it; null while it does. */
  readonly waits: ReactNode;
  /** The server has been asked: until then `waits` is only a wait. */
  readonly known: boolean;
}

/** The Expo app of a folder as the phones need it: its page, or why there is none and what helps. */
export function useExpoApp({
  tabId,
  sessionId,
  context,
  project,
  remember,
}: {
  readonly tabId: string;
  /** The terminal the server was started in from here. */
  readonly sessionId: string | null;
  readonly context: ThreadContext;
  readonly project: ExpoProject;
  readonly remember: DockTabProps['remember'];
}): ExpoApp {
  const s = useStrings(deviceStrings);
  const c = useStrings(codeStrings);
  const shown = useWindowVisibility() !== 'hidden';
  const { status, waiting, start, installWeb, showTerminal } = useExpoServer({
    tabId,
    sessionId,
    context,
    project,
    remember,
    failed: s.startFailed,
  });
  const running = status?.state === 'running';
  // A copy without its packages cannot start the server: the offer stands where Start would.
  const stopped = status !== undefined && status.state === 'stopped' && !waiting;
  const offer = useInstallOffer({
    root: project.root,
    context,
    on: shown && stopped,
    onInstalled: start,
  });
  if (running && project.web) return { url: status.url ?? '', waits: null, known: true };

  const words = status?.words ?? [];
  let waits: ReactNode;
  if (status === undefined) waits = <Loading label={s.device} />;
  else if (running) {
    waits = (
      <Waits line={s.noWeb} words={[]} action={s.installWeb} icon="download" onPress={installWeb} />
    );
  } else if (status.state === 'starting' || waiting) {
    waits = (
      <Waits
        line={s.starting}
        words={waiting ? [] : words}
        action={showTerminal === null ? null : s.showTerminal}
        icon="terminal"
        onPress={showTerminal}
      />
    );
  } else if (offer.state === 'installing') {
    waits = (
      <Waits
        line={c.installingPackages}
        words={[]}
        action={offer.showTerminal === null ? null : c.showInstall}
        icon="terminal"
        onPress={offer.showTerminal}
      />
    );
  } else if (offer.missing === true) {
    waits = (
      <Waits
        line={offer.state === 'failed' ? c.installFailed : c.noPackages}
        words={[]}
        action={c.installPackages}
        icon="download"
        onPress={offer.install}
      />
    );
  } else if (offer.missing === undefined) waits = <Loading label={s.device} />;
  else {
    waits = (
      <Waits line={s.notRunning} words={words} action={s.start} icon="play" onPress={start} />
    );
  }
  return { url: null, waits, known: status !== undefined };
}
