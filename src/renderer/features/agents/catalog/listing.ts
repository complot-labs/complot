/**
 * The catalogue as the Apps page draws it: each listed service's words, the
 * groups in the person's language, the search across names, lines and
 * groups, and where a service stands among the apps already connected.
 * Nothing here draws: the page and its tests read the same answers.
 */
import type { AppKeyFailure, AppSignState, ConnectedApp } from '../../../../shared/agents';
import {
  APP_CATALOG,
  APP_KINDS,
  type AppKind,
  type CatalogApp,
  wayOf,
} from '../../../../shared/app-catalog';
import type { EntryStrings } from './entries/strings';

const pascal = (id: string): string =>
  id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

const GROUP_KEYS: Readonly<Record<AppKind, keyof EntryStrings>> = {
  marketing: 'groupMarketing',
  data: 'groupData',
  money: 'groupMoney',
  messages: 'groupMessages',
  work: 'groupWork',
  software: 'groupSoftware',
  social: 'groupSocial',
  hubs: 'groupHubs',
};

/** A group's name in the page's language. */
export function groupLabel(kind: AppKind, w: EntryStrings): string {
  return w[GROUP_KEYS[kind]] as string;
}

/** What a listed service lets an agent do, in one line ('' for an id the catalogue does not hold). */
export function entryLine(id: string, w: EntryStrings): string {
  const line = (w as Record<string, unknown>)[`line${pascal(id)}`];
  return typeof line === 'string' ? line : '';
}

/** The narrowest key to make for a listed service that takes one. */
export function keyHint(id: string | null, w: EntryStrings): string {
  if (id === null) return w.keyAddress;
  const hint = (w as Record<string, unknown>)[`key${pascal(id)}`];
  return typeof hint === 'string' ? hint : '';
}

/** Why a server did not take a key, and what to do: nothing of the key is in it. */
export function keyFailureWords(
  failed: AppKeyFailure,
  detail: string | null,
  w: EntryStrings,
): string {
  switch (failed) {
    case 'refused':
      return w.keyFailedRefused;
    case 'timeout':
      return w.keyFailedTimeout;
    case 'status':
      return w.keyFailedStatus(detail ?? '');
    case 'protocol':
      return w.keyFailedProtocol;
    case 'storage':
      return w.keyFailedStorage;
    default:
      return w.keyFailedUnreachable;
  }
}

/** How a listed service connects, said once. */
export function wayLine(entry: CatalogApp, w: EntryStrings): string {
  const way = wayOf(entry);
  if (way === 'browser') return w.wayBrowser;
  if (way === 'key') return w.wayKey;
  return entry.key === undefined ? w.waySignIn : w.waySignInOrKey;
}

/** Text folded for matching: lowercase, without accents. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export interface CatalogGroup {
  readonly kind: AppKind;
  readonly label: string;
  readonly entries: readonly CatalogApp[];
}

/**
 * The listed services by group, in the catalogue's order, keeping those that
 * match the query: each word typed starts a word of the name, of what the
 * service does, or of its group's name. An empty query keeps all; an empty
 * group is left out.
 */
export function searchCatalog(
  query: string,
  w: EntryStrings,
  catalog: readonly CatalogApp[] = APP_CATALOG,
): CatalogGroup[] {
  const words = fold(query)
    .split(/\s+/)
    .filter((word) => word !== '');
  const groups: CatalogGroup[] = [];
  for (const kind of APP_KINDS) {
    const label = groupLabel(kind, w);
    const entries = catalog.filter((entry) => {
      if (entry.kind !== kind) return false;
      const text = fold(`${entry.name} ${entryLine(entry.id, w)} ${label}`).split(
        /[^\p{L}\p{N}]+/u,
      );
      return words.every((word) => text.some((part) => part.startsWith(word)));
    });
    if (entries.length > 0) groups.push({ kind, label, entries });
  }
  return groups;
}

/** The apps a listed service is connected as: its own server (a sign-in or a key), or its site on agents' computers. */
export function connectedAs(entry: CatalogApp, apps: readonly ConnectedApp[]): ConnectedApp[] {
  return apps.filter((app) => {
    const t = app.transport;
    return (
      (t.kind === 'account' || t.kind === 'key' || t.kind === 'site') && t.service === entry.id
    );
  });
}

/**
 * Where a listed service stands, for its entry: the best of its connections
 * (connected before signing in, before lapsed); null when it has none, or
 * none that worked or is under way.
 */
export function entryState(entry: CatalogApp, apps: readonly ConnectedApp[]): AppSignState | null {
  const states = connectedAs(entry, apps).map((app) => app.signIn?.state ?? 'connected');
  for (const state of ['connected', 'signingIn', 'lapsed'] as const) {
    if (states.includes(state)) return state;
  }
  return null;
}
