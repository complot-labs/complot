/**
 * The catalogue as the Apps page draws it: each listed service's words, the
 * groups in the person's language, the search across names, lines and
 * groups, and where a service stands among the apps already connected.
 * Nothing here draws: the page and its tests read the same answers.
 */
import type {
  AppKeyFailure,
  AppMailFailure,
  AppSignState,
  AppStoreFailure,
  AppTest,
  ConnectedApp,
} from '../../../../shared/agents';
import {
  APP_CATALOG,
  APP_KINDS,
  type AppKind,
  type CatalogApp,
  catalogApp,
  needsOwnApp,
  SET_ASIDE,
  type SetAside,
  wayOf,
} from '../../../../shared/app-catalog';
import type { Language } from '../../../../shared/i18n';
import { KEYWORDS } from './entries/keywords';
import type { EntryStrings } from './entries/strings';

const pascal = (id: string): string =>
  id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

const GROUP_KEYS: Readonly<Record<AppKind, keyof EntryStrings>> = {
  notes: 'groupNotes',
  marketing: 'groupMarketing',
  data: 'groupData',
  money: 'groupMoney',
  messages: 'groupMessages',
  work: 'groupWork',
  software: 'groupSoftware',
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

/** What to do after a store did not take what was given: the one action beside the words. */
export type StoreAction = 'address' | 'token' | 'clientId' | 'secret' | 'page' | 'again';

/**
 * Why a store did not take what was given, and its one action: nothing of
 * the secret is in it. `domain` is the address the store was asked at.
 */
export function storeFailureWords(
  failed: AppStoreFailure,
  detail: string | null,
  entry: CatalogApp,
  domain: string,
  w: EntryStrings,
): { readonly words: string; readonly action: StoreAction } {
  const store = entry.store;
  const id = store?.idLabel ?? '';
  const secret = store?.secretLabel ?? '';
  const token = store?.tokenLabel ?? '';
  switch (failed) {
    case 'noStore':
      return { words: w.storeNoStore(domain), action: 'address' };
    case 'refused':
      return { words: w.storeRefused(token), action: 'token' };
    case 'unknownClient':
      return { words: w.storeUnknownClient(entry.name, id), action: 'clientId' };
    case 'wrongSecret':
      return { words: w.storeWrongSecret(entry.name, secret), action: 'secret' };
    case 'notInstalled':
      return { words: w.storeNotInstalled, action: 'page' };
    case 'otherOrg':
      return { words: w.storeOtherOrg, action: 'page' };
    case 'noScope':
      return { words: w.storeNoScope, action: 'page' };
    case 'busy':
      return { words: w.storeBusy(entry.name), action: 'again' };
    case 'storage':
      return { words: w.storeStorage, action: 'again' };
    case 'timeout':
      return { words: w.keyFailedTimeout, action: 'again' };
    case 'status':
      return { words: w.keyFailedStatus(detail ?? ''), action: 'again' };
    default:
      return { words: w.keyFailedUnreachable, action: 'again' };
  }
}

/** What to do after a mailbox did not take what was given: the field to change, or try again. */
export type MailAction = 'address' | 'password' | 'again';

/**
 * Why a mailbox did not take the address and app password, and its one
 * action: nothing of the password is in it.
 */
export function mailFailureWords(
  failed: AppMailFailure,
  entry: CatalogApp,
  w: EntryStrings,
): { readonly words: string; readonly action: MailAction } {
  const app = entry.name;
  switch (failed) {
    case 'address':
      return { words: w.mailAddressWrong(app), action: 'address' };
    case 'refused':
      return { words: w.mailRefused(app), action: 'password' };
    case 'appPassword':
      return { words: w.mailAppPassword(app), action: 'password' };
    case 'imapOff':
      return { words: w.mailImapOff(app), action: 'again' };
    case 'webLogin':
      return { words: w.mailWebLogin(app), action: 'again' };
    case 'busy':
      return { words: w.mailBusy(app), action: 'again' };
    case 'storage':
      return { words: w.storeStorage, action: 'again' };
    case 'timeout':
      return { words: w.keyFailedTimeout, action: 'again' };
    default:
      return { words: w.mailUnreachable(app), action: 'again' };
  }
}

/** The address of an app connected as a mailbox (`CatalogApp.mail`), else `null`. */
export function mailAddressOf(app: ConnectedApp): string | null {
  const transport = app.transport;
  if (transport.kind !== 'key' || transport.service === null) return null;
  if (catalogApp(transport.service)?.mail === undefined) return null;
  return transport.account ?? null;
}

/** The store's own address of an app connected as a store (`CatalogApp.store`), else `null`. */
export function storeAddressOf(app: ConnectedApp): string | null {
  const transport = app.transport;
  if (transport.kind !== 'key' || transport.service === null) return null;
  if (catalogApp(transport.service)?.store === undefined) return null;
  try {
    return new URL(transport.url).host;
  } catch {
    return null;
  }
}

/**
 * A store's steps, in the service's own words: where to make the app, which
 * scopes to add, where to install it, where its ID and secret are; then its
 * page's link and its fields' names.
 */
export function storeWords(entry: CatalogApp, w: EntryStrings) {
  const store = entry.store;
  const [
    place = '',
    create = '',
    scopes = '',
    release = '',
    install = '',
    settings = '',
    requests = '',
  ] = store?.terms ?? [];
  const id = store?.idLabel ?? '';
  const secret = store?.secretLabel ?? '';
  let host = '';
  try {
    host = new URL(store?.page ?? '').host;
  } catch {}
  const fulfil = (store?.scopes ?? []).find((scope) => scope.includes('fulfillment')) ?? '';
  return {
    steps: [
      w.storeStep1(entry.name, place, create),
      w.storeStep2(entry.name, scopes, release),
      w.storeStep3(entry.name, install),
      w.storeStep4(entry.name, settings, id, secret),
    ],
    scopes: (store?.scopes ?? []).join(', '),
    customers: w.storeCustomers(requests),
    fulfil: fulfil === '' ? '' : w.storeFulfil(entry.name, fulfil),
    link: w.ownOpen(host),
    clientId: id,
    secret,
    token: store?.tokenLabel ?? '',
  };
}

/** How a listed service connects, said once, under its name. */
export function wayLine(entry: CatalogApp, w: EntryStrings): string {
  const way = wayOf(entry);
  if (way === 'mail') return w.wayMail(entry.name);
  if (way === 'feed') return w.wayFeed;
  if (way === 'open') return w.wayOpen(entry.name);
  if (way === 'browser') return w.wayBrowser;
  if (way === 'store') return w.wayStore(entry.name);
  if (way === 'ownApp') return w.wayOwnApp(entry.name);
  if (way === 'key') return w.wayKey(entry.name);
  return entry.key === undefined ? w.waySignIn(entry.name) : w.waySignInOrKey(entry.name);
}

/** A per-service entry of the words, by its key's prefix and the service's id. */
function perService(w: EntryStrings, prefix: string, id: string): unknown {
  return (w as Record<string, unknown>)[`${prefix}${pascal(id)}`];
}

/** Google's three servers share one way of registering an app. */
const stepsId = (id: string): string =>
  id === 'gmail' || id === 'google-calendar' || id === 'google-drive' ? 'google' : id;

/**
 * The person's own app, in the service's own words: its three steps, its
 * page's link, its fields' names, and whether the person adds the return
 * address to it (Google's Desktop clients take this computer's own).
 */
export function ownAppWords(entry: CatalogApp, w: EntryStrings) {
  const own = entry.ownApp;
  const id = stepsId(entry.id);
  const terms = own?.terms ?? [];
  const idLabel = own?.idLabel ?? '';
  const secretLabel = own?.secretLabel ?? '';
  // The service's words the steps quote, in order, then its fields' names.
  const args = [entry.name, ...terms, idLabel, ...(secretLabel === '' ? [] : [secretLabel])];
  const step = (n: number): string => {
    const words = perService(w, `ownStep${n}`, id);
    if (typeof words !== 'function') return '';
    // Each step takes the name, then the words it quotes: the next ones in order.
    return (words as (...given: string[]) => string)(...stepArgs(id, n, args));
  };
  let host = '';
  try {
    host = new URL(own?.page ?? '').host;
  } catch {}
  return {
    steps: [step(1), step(2), step(3)].filter((words) => words !== ''),
    link: w.ownOpen(host),
    clientId: idLabel,
    secret: secretLabel,
    // Google's Desktop clients take this computer's own; a page that opens filled in has it.
    addsAddress: id !== 'google' && own?.filled !== true,
  };
}

/** Where a calendar's private address is, in its service's own words: two steps. */
export function feedWords(
  entry: CatalogApp,
  w: EntryStrings,
  language: Language,
): readonly string[] {
  const terms = entry.feed?.terms[language] ?? [];
  const at = (n: number): string => terms[n] ?? '';
  return entry.id === 'google-calendar'
    ? [w.feedStep1Google(entry.name, at(0)), w.feedStep2Google(entry.name, at(1))]
    : [w.feedStep1Outlook(entry.name, at(0), at(1), at(2)), w.feedStep2Outlook(entry.name, at(3))];
}

/** Why a calendar's address was not taken, and what to do. */
export function feedFailureWords(
  failed: AppKeyFailure,
  detail: string | null,
  entry: CatalogApp,
  w: EntryStrings,
): string {
  return failed === 'refused' || failed === 'protocol'
    ? w.feedWrong(entry.name)
    : keyFailureWords(failed, detail, w);
}

/** Whether a connected app is a calendar read at its private address. */
export function isFeed(app: ConnectedApp): boolean {
  const transport = app.transport;
  return (
    transport.kind === 'key' &&
    transport.service !== null &&
    catalogApp(transport.service)?.feed !== undefined
  );
}

/**
 * Which of the service's words each step quotes: `args` is the name, its
 * terms in order, then its ID's and its secret's names.
 */
function stepArgs(id: string, n: number, args: readonly string[]): string[] {
  const [name = '', ...rest] = args;
  const pick = (...at: number[]): string[] => [name, ...at.map((i) => rest[i] ?? '')];
  switch (`${id}:${n}`) {
    case 'meta-ads:1':
      return pick(0, 1);
    case 'meta-ads:2':
      return pick(2);
    case 'meta-ads:3':
      return pick(3);
    case 'hubspot:1':
      return pick(0, 1);
    case 'hubspot:2':
      return pick(2);
    case 'hubspot:3':
      return pick(3, 4);
    case 'google:2':
      return pick(0);
    case 'google:3':
      return pick(1, 2, 3);
    case 'slack:1':
      return pick(0);
    case 'slack:2':
      return pick(1, 2);
    case 'asana:1':
      return pick(0);
    case 'asana:2':
      return pick(1);
    case 'asana:3':
      return pick(2, 3, 4);
    case 'dropbox:1':
      return pick(0, 1, 2);
    case 'dropbox:2':
      return pick(3);
    case 'dropbox:3':
      return pick(4, 5);
    default:
      return [name];
  }
}

/** Why a wanted service is not offered, then what works instead: one line of two sentences. */
export function asideLine(aside: SetAside, w: EntryStrings, language: Language): string {
  const why = perService(w, 'aside', aside.id);
  const reason =
    typeof why === 'function'
      ? (why as (app: string, maker: string) => string)(aside.name, aside.maker ?? aside.name)
      : w.asideNot(aside.name);
  const names = aside.instead
    .map((id) => APP_CATALOG.find((entry) => entry.id === id)?.name)
    .filter((name): name is string => name !== undefined);
  const instead =
    names.length === 0
      ? w.asideNone
      : w.asideInstead(new Intl.ListFormat(language, { type: 'disjunction' }).format(names));
  return `${reason}. ${instead}.`;
}

/** Text folded for matching: lowercase, without accents. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The query's words, folded. */
export function queryWords(query: string): string[] {
  return fold(query)
    .split(/\s+/)
    .filter((word) => word !== '');
}

/** Whether every word typed starts a word of `text` (an empty query matches all). */
export function matchesWords(words: readonly string[], text: string): boolean {
  const parts = fold(text).split(/[^\p{L}\p{N}]+/u);
  return words.every((word) => parts.some((part) => part.startsWith(word)));
}

/** What the search reads of a listed service: its name, its line, its plain words. */
export function searchText(entry: CatalogApp, w: EntryStrings, language: Language): string {
  return `${entry.name} ${entryLine(entry.id, w)} ${KEYWORDS[language][entry.id] ?? ''}`;
}

/** Wanted services that are not offered whose name the query names. */
export function setAsideFor(query: string): SetAside[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  return SET_ASIDE.filter((aside) => matchesWords(words, aside.name));
}

export interface CatalogGroup {
  readonly kind: AppKind;
  readonly label: string;
  readonly entries: readonly CatalogApp[];
}

/**
 * The listed services by group, in the catalogue's order (those that take an
 * app of the person's own go last in theirs), keeping those that match the
 * query: each word typed starts a word of the name, of what the
 * service does, or of its group's name. An empty query keeps all; an empty
 * group is left out.
 */
export function searchCatalog(
  query: string,
  w: EntryStrings,
  language: Language,
  catalog: readonly CatalogApp[] = APP_CATALOG,
): CatalogGroup[] {
  const words = queryWords(query);
  const groups: CatalogGroup[] = [];
  for (const kind of APP_KINDS) {
    const label = groupLabel(kind, w);
    const entries = catalog.filter(
      (entry) =>
        entry.kind === kind && matchesWords(words, `${searchText(entry, w, language)} ${label}`),
    );
    const later = (entry: CatalogApp): number => (needsOwnApp(entry) ? 1 : 0);
    entries.sort((a, b) => later(a) - later(b));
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
 * The last Test of a sign-in or a key that still holds, when it failed (no
 * answer in time, the server did not answer): the page says why in place of
 * "Connected". A Test from before this sign-in (the one that found the last
 * one lapsed) is not said.
 */
export function failedTest(app: ConnectedApp): AppTest | null {
  const last = app.lastTest;
  if (last === null || last.ok) return null;
  return app.signIn != null && last.at < app.signIn.at ? null : last;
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

// ------------------------------------------------------------- neutral tile

/** The letters of a name a tile may use, as written (no marks, no punctuation). */
const lettersOf = (word: string): string => word.replace(/[^\p{L}\p{N}]/gu, '');

/** First words more than one listed name starts with (Google, Mercado): a tile skips them. */
const SHARED_FIRST: ReadonlySet<string> = (() => {
  const counts = new Map<string, number>();
  for (const entry of APP_CATALOG) {
    const words = entry.name.trim().split(/\s+/);
    if (words.length > 1) counts.set(words[0] ?? '', (counts.get(words[0] ?? '') ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([word]) => word));
})();

/**
 * The texts a name's tile may show, the most telling first: the initials of
 * two words (Search Console: SC), the two capitals of one word (HubSpot: HS),
 * else its first letter with its second, then with each later one (Gm, Gr…).
 * A first word other listed names share is skipped (Google Ads: Ad).
 */
function tileCandidates(name: string): string[] {
  const all = name
    .trim()
    .split(/\s+/)
    .filter((word) => lettersOf(word) !== '');
  const words = all.length > 1 && SHARED_FIRST.has(all[0] ?? '') ? all.slice(1) : all;
  const first = lettersOf(words[0] ?? '');
  if (first === '') return ['?'];
  const out: string[] = [];
  const second = lettersOf(words[1] ?? '');
  if (second !== '') out.push(`${first.charAt(0)}${second.charAt(0)}`.toUpperCase());
  const capitals = first.match(/\p{Lu}/gu) ?? [];
  if (capitals.length >= 2) out.push(`${capitals[0]}${capitals[1]}`);
  if (first.length === 1) out.push(first.toUpperCase());
  for (const letter of first.slice(1)) {
    out.push(`${first.charAt(0).toUpperCase()}${letter.toLowerCase()}`);
  }
  return out.length === 0 ? [first.charAt(0).toUpperCase()] : out;
}

/** Each listed service's tile text, unique across the catalogue (taken in its order). */
const TILE_TEXT: ReadonlyMap<string, string> = (() => {
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const entry of APP_CATALOG) {
    const candidates = tileCandidates(entry.name);
    const text = candidates.find((candidate) => !taken.has(candidate.toLowerCase()));
    const chosen = text ?? candidates[0] ?? '?';
    taken.add(chosen.toLowerCase());
    out.set(entry.id, chosen);
  }
  return out;
})();

/**
 * What a neutral tile shows for a service without a mark: one or two letters,
 * never the same as another listed service's, so neighbours with one initial
 * (Google Ads and Google Analytics, Semrush and Similarweb) stay apart.
 */
export function tileText(name: string, service: string | null): string {
  return (service === null ? undefined : TILE_TEXT.get(service)) ?? tileCandidates(name)[0] ?? '?';
}
