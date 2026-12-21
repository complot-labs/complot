/**
 * What the Apps page and an agent's Apps card share: the words for what an
 * app does and where its sign-in stands, its mark, and its state line.
 */
import type { CSSProperties, ReactNode } from 'react';
import type { AppSignState, ConnectedApp, ConnectorOrigin } from '../../../../shared/agents';
import { type CatalogApp, OWN_APP_PORT } from '../../../../shared/app-catalog';
import { Icon } from '../../../ui/Icon';
import { Spinner } from '../../../ui/Spinner';
import type { EntryStrings } from './entries/strings';
import { entryLine, isFeed, mailAddressOf, storeAddressOf, tileText } from './listing';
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
  // Found in the public registry: who runs it.
  const from = fromOf(app);
  if (from !== null)
    return from.service ? w.foundOwn(from.publisher) : w.foundOther(from.publisher);
  // A server the person added: what it is, never its address.
  const last = app.lastTest;
  return last?.ok ? s.lineAddedTools(last.tools.length) : s.lineAdded;
}

/** Where a connector the person found in the public registry came from, else null. */
export function fromOf(app: ConnectedApp): ConnectorOrigin | null {
  const kind = app.transport.kind;
  return kind === 'account' || kind === 'key' ? (app.transport.from ?? null) : null;
}

/** An app's name where its maker is said beside it: a found connector's without "by …". */
export function titleOf(app: ConnectedApp): string {
  const from = fromOf(app);
  if (from === null || from.service) return app.name;
  const at = app.name.lastIndexOf(' by ');
  return at > 0 ? app.name.slice(0, at) : app.name;
}

/** Why a sign-in did not finish, in the page's language. */
export function failedWords(app: ConnectedApp, s: AppsStrings): string {
  switch (app.signIn?.reason) {
    case 'unknownClient':
      return s.failedUnknownClient(app.name);
    case 'wrongSecret':
      return s.failedWrongSecret(app.name);
    case 'redirectMismatch':
      return s.failedRedirect(app.name);
    case 'portBusy':
      return s.failedPortBusy(OWN_APP_PORT);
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
 * background, inside a tile of one size and one radius that clips it; a
 * service without one gets one or two letters on a neutral tile, never the
 * same as another listed service's (`tileText`). The files are bundled
 * (logos.ts): nothing is fetched to draw them.
 */
export function AppTile({
  name,
  service,
  size = 28,
}: {
  readonly name: string;
  readonly service: string | null;
  readonly size?: 20 | 28 | 40;
}) {
  const logo = logoOf(service);
  if (logo !== null) {
    return (
      <span
        className="ag-tile"
        data-size={size}
        data-logo=""
        style={{ '--logo-fit': logo.fit } as CSSProperties}
        aria-hidden="true"
      >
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
  const text = tileText(name, service);
  return (
    <span className="ag-tile" data-size={size} data-letters={text.length} aria-hidden="true">
      {text}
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
    if (mailAddressOf(app) !== null) {
      return state === 'signingIn' ? w.mailChecking : w.mailRefusedLine(app.name);
    }
    if (storeAddressOf(app) !== null) {
      return state === 'signingIn' ? w.storeChecking : w.storeRefusedLine;
    }
    if (isFeed(app)) return state === 'signingIn' ? w.feedChecking : w.feedRefusedLine;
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

/**
 * A sentence the person must act on: in the text's own ink (7:1 in both
 * themes), its colour only in the mark before it.
 */
export function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <span className="ag-problem" role="alert">
      <Icon name="triangle-alert" size={14} />
      <span>{children}</span>
    </span>
  );
}
