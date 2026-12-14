/**
 * What the Apps page and an agent's Apps card share: the words for what an
 * app does and where its sign-in stands, its mark, and its state line.
 */
import type { AppSignState, ConnectedApp } from '../../../../shared/agents';
import type { CatalogApp } from '../../../../shared/app-catalog';
import { Icon } from '../../../ui/Icon';
import { Spinner } from '../../../ui/Spinner';
import type { EntryStrings } from './entries/strings';
import { entryLine } from './listing';
import { logoOf } from './logos';
import type { AppsStrings } from './strings';

// ------------------------------------------------------------------ words

/** What a listed service, or a connected app, lets an agent do: one line. */
export function lineOf(app: ConnectedApp | CatalogApp, s: AppsStrings, w: EntryStrings): string {
  const service = 'transport' in app ? serviceOf(app) : app.id;
  const listed = service === null ? '' : entryLine(service, w);
  if (listed !== '' || !('transport' in app)) return listed;
  if (app.transport.kind === 'command') return s.lineCommand;
  if (app.transport.kind === 'site') {
    return s.lineSite(app.transport.domains[0] ?? app.transport.url);
  }
  try {
    return s.lineAddress(new URL(app.transport.url).host);
  } catch {
    return app.transport.url;
  }
}

/** Why a sign-in did not finish, in the page's language. */
export function failedWords(app: ConnectedApp, s: AppsStrings): string {
  switch (app.signIn?.reason) {
    case 'denied':
      return s.failedDenied;
    case 'timeout':
      return s.failedTimeout;
    case 'cancelled':
      return s.failedCancelled;
    case 'noSignIn':
      return s.failedNoSignIn;
    case 'unsupported':
      return s.failedUnsupported;
    case 'unreachable':
      return s.failedUnreachable;
    case 'storage':
      return s.failedStorage;
    case 'expired':
      return s.lapsed;
    default:
      return s.failedRefused;
  }
}

// ------------------------------------------------------------------ tile

/** The listed service an app connects to, if any. */
export function serviceOf(app: ConnectedApp): string | null {
  const t = app.transport;
  return t.kind === 'account' || t.kind === 'site' || t.kind === 'key' ? t.service : null;
}

/**
 * A service's logo as its maker publishes it, the variant for the theme's
 * background; a service without one gets its initial on a neutral tile. The
 * files are bundled (logos.ts): nothing is fetched to draw them.
 */
export function AppTile({
  name,
  service,
  size = 28,
}: {
  readonly name: string;
  readonly service: string | null;
  readonly size?: 20 | 28;
}) {
  const logo = logoOf(service);
  if (logo !== null) {
    return (
      <span className="ag-tile" data-size={size} data-logo="" aria-hidden="true">
        {logo.light === logo.dark ? (
          <img src={logo.light} alt="" draggable={false} />
        ) : (
          <>
            <img src={logo.light} alt="" draggable={false} data-for="light" />
            <img src={logo.dark} alt="" draggable={false} data-for="dark" />
          </>
        )}
      </span>
    );
  }
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <span className="ag-tile" data-size={size} aria-hidden="true">
      {initial}
    </span>
  );
}

// ------------------------------------------------------------------ state

/** Where an app's sign-in stands: one line, the same words and colour wherever it is shown. */
export function AppState({
  state,
  words,
}: {
  readonly state: AppSignState;
  readonly words: string;
}) {
  return (
    <span className="ag-app-state" data-state={state}>
      {state === 'signingIn' && <Spinner size={12} />}
      {(state === 'lapsed' || state === 'failed') && <Icon name="triangle-alert" size={12} />}
      {words}
    </span>
  );
}

/** Where an app signed in with its own account, or with a key, stands when it is not simply connected. */
export function accountStateWords(app: ConnectedApp, s: AppsStrings, w?: EntryStrings): string {
  const state = app.signIn?.state ?? 'failed';
  if (app.transport.kind === 'key' && w !== undefined) {
    return state === 'signingIn' ? w.keyChecking : w.keyRefusedLine;
  }
  return state === 'signingIn' ? s.signingIn : state === 'lapsed' ? s.lapsed : failedWords(app, s);
}

/** Where a site signed in to on an agent's computer stands, naming that computer. */
export function siteStateWords(app: ConnectedApp, agent: string, s: AppsStrings): string {
  switch (app.signIn?.state) {
    case 'connected':
      return s.siteSignedIn(agent);
    case 'signingIn':
      return s.siteSigningIn(agent);
    case 'lapsed':
      return app.signIn.reason === 'signedOut' ? s.siteSignedOutOn(agent) : s.siteExpiredOn(agent);
    default:
      return s.siteNotSignedIn(agent);
  }
}

/** Connected, with the tools its last test found when there was one. */
export function connectedWords(app: ConnectedApp, s: AppsStrings): string {
  const last = app.lastTest;
  return last?.ok ? s.connectedTools(last.tools.length) : s.connected;
}

export function summary(app: ConnectedApp): string {
  return app.transport.kind === 'command'
    ? [app.transport.command, ...app.transport.args].join(' ')
    : app.transport.url;
}
