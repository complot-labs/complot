/**
 * Connectors the app does not list, found in the public registry that the
 * open tool-server protocol's own project runs. Anyone may publish there, so
 * nothing of an entry is believed but what the registry itself checked: that
 * its publisher holds the domain, or the GitHub account, its name begins with
 * (`com.example/…` is example.com's, `io.github.someone/…` is someone's).
 *
 * What it trusts, and what it leaves out:
 * - **Remote servers only.** An entry that would be installed or run on this
 *   computer is not shown, and nothing here can start one: this module knows
 *   addresses, never commands.
 * - An address must be https, at a public name, with no user, port or blank
 *   to fill in it.
 * - An entry is the service's own (`service`) only when the publisher's
 *   checked domain is the one the words name (`canva` → canva.com), and the
 *   server is under that same domain. A site on shared hosting is not that
 *   domain. A service the app lists or sets aside is its own only at the
 *   domain the app knows for it.
 * - Everything else says who publishes it, and is connected only after the
 *   person said yes to that name (`confirmed`, checked here and not only on
 *   the screen); its server's word that a tool only reads is not believed, so
 *   every use of it asks (`Accounts.remote`).
 *
 * What it sends: the words typed, as the registry's own `search`, and later
 * the name of the entry chosen. Nothing else: no account, no list of what is
 * connected, no identifier of this computer. Nothing is sent before the
 * person asks for this search.
 */
import type { AppKeyResult, ConnectorOrigin, FoundConnector } from '../../shared/agents';
import { APP_CATALOG, SET_ASIDE } from '../../shared/app-catalog';
import type { Accounts } from './accounts';
import { checkedKey } from './app-keys';
import { AppError, type AppStore } from './apps';
import type { Fetch } from './oauth';

export const REGISTRY = 'https://registry.modelcontextprotocol.io';

const SEARCH_MS = 12_000;
/** The registry's own page size. */
const PAGE = 100;
const SERVICES_SHOWN = 4;
const OTHERS_SHOWN = 6;
/** One publisher does not fill the list with its copies. */
const PER_PUBLISHER = 2;
const KEEP_MS = 10 * 60_000;
const KEPT_SEARCHES = 40;

/** An entry as the app holds it, checked: what connecting needs. */
export interface Connector {
  readonly origin: ConnectorOrigin;
  readonly title: string;
  readonly line: string;
  readonly url: string;
  /** The key its server asks for in a header, when it names one. */
  readonly key: {
    readonly header: string;
    readonly prefix: string;
    readonly required: boolean;
  } | null;
}

// ------------------------------------------------------------------ names

/** Hosting where anyone gets a name under someone else's domain: such a name is not that domain. */
const SHARED_HOSTS: readonly string[] = [
  'azurewebsites.net',
  'cloudfront.net',
  'firebaseapp.com',
  'fly.dev',
  'github.io',
  'gitlab.io',
  'herokuapp.com',
  'lovable.app',
  'modal.run',
  'netlify.app',
  'ngrok-free.app',
  'ngrok.app',
  'ngrok.io',
  'onrender.com',
  'pages.dev',
  'railway.app',
  'replit.app',
  'replit.dev',
  'run.app',
  'supabase.co',
  'trycloudflare.com',
  'vercel.app',
  'web.app',
  'workers.dev',
];

/** Second levels some countries register names under (`example.com.ar`, `example.co.uk`). */
const COUNTRY_SECOND = new Set(['co', 'com', 'net', 'org', 'gob', 'gov', 'edu', 'ac']);

/** The name a domain's owner registered (`mcp.example.com` → `example.com`); null for shared hosting. */
export function registeredDomain(host: string): string | null {
  const labels = host.toLowerCase().split('.');
  if (labels.length < 2 || labels.some((label) => label === '')) return null;
  if (SHARED_HOSTS.some((shared) => host === shared || host.endsWith(`.${shared}`))) return null;
  const country =
    labels.length > 2 &&
    (labels.at(-1) ?? '').length === 2 &&
    COUNTRY_SECOND.has(labels.at(-2) ?? '');
  return labels.slice(country ? -3 : -2).join('.');
}

/** Letters and digits only, in small letters: how two spellings of a name are compared. */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const hostOf = (address: string): string | null => {
  try {
    return new URL(address).hostname;
  } catch {
    return null;
  }
};

/** The domains the app itself knows for the services it lists. */
const LISTED: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const out = new Map<string, Set<string>>();
  for (const entry of APP_CATALOG) {
    const domains = [entry.url, entry.ownApp?.url, entry.site?.signIn]
      .map((address) => (address === undefined ? null : hostOf(address)))
      .map((host) => (host === null ? null : registeredDomain(host)))
      .filter((domain): domain is string => domain !== null);
    for (const name of [plain(entry.name), plain(entry.id)]) {
      out.set(name, new Set([...(out.get(name) ?? []), ...domains]));
    }
  }
  // A service set aside is its own only at its plain name's .com, never at a look-alike.
  for (const aside of SET_ASIDE) {
    const name = plain(aside.name);
    if (!out.has(name)) out.set(name, new Set([`${name}.com`]));
  }
  return out;
})();

/** The servers the app lists already: a search does not show them again. */
const LISTED_HOSTS: ReadonlySet<string> = new Set(
  APP_CATALOG.flatMap((entry) => [entry.url, entry.ownApp?.url, entry.key?.url])
    .map((address) => (address === undefined ? null : hostOf(address)))
    .filter((host): host is string => host !== null),
);

/**
 * Whether the words name the publisher itself: its checked domain is
 * `<words>.<ending>` (or that domain's own `mcp.` name), its server is under
 * it, and, for a service the app knows, it is the domain the app knows.
 */
export function isTheService(words: string, publisher: string, host: string): boolean {
  const domain = registeredDomain(publisher);
  if (domain === null) return false;
  if (publisher !== domain && publisher !== `mcp.${domain}`) return false;
  if (host !== domain && !host.endsWith(`.${domain}`)) return false;
  const name = plain(words);
  if (name === '' || plain(domain.split('.')[0] ?? '') !== name) return false;
  const known = LISTED.get(name);
  return known === undefined || known.has(domain);
}

// ---------------------------------------------------------------- entries

const VISIBLE = /[^\p{L}\p{N}\p{P}\p{S} ]/gu;

/** A publisher's own words as one short plain line. */
function line(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').replace(VISIBLE, '').trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
}

/** A public https address with nothing in it but a name and a path; null for any other. */
export function publicAddress(value: unknown, local = false): URL | null {
  if (typeof value !== 'string' || value.length > 500 || /[{}\s]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // Only a scripted run's registry, itself on this computer, names servers on it.
  if (local && url.protocol === 'http:' && url.hostname === '127.0.0.1') return url;
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return null;
  }
  const host = url.hostname;
  if (!host.includes('.') || host.startsWith('[') || /^[0-9.]+$/.test(host)) return null;
  if (/\.(local|localhost|internal|intranet|lan|home|corp|arpa|test|invalid)$/.test(host)) {
    return null;
  }
  url.hash = '';
  return url;
}

const HEADER = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The one key a server asks for in a header. `undefined`: it asks for
 * something the app cannot give (several values, or one that is not a key).
 */
function keyOf(remote: Record<string, unknown>): Connector['key'] | undefined {
  const headers = (Array.isArray(remote.headers) ? remote.headers : []).filter(
    (header): header is Record<string, unknown> => typeof header === 'object' && header !== null,
  );
  const needed = headers.filter((header) => header.isRequired === true);
  if (needed.length > 1) return undefined;
  const secret = headers.filter((header) => header.isSecret === true);
  const chosen = needed[0] ?? (secret.length === 1 ? secret[0] : undefined);
  if (chosen === undefined) return null;
  if (typeof chosen.name !== 'string' || !HEADER.test(chosen.name)) return undefined;
  const name = chosen.name.toLowerCase();
  // `Bearer {api_key}`: what comes before the one blank. A value with no blank is not a key.
  const value = typeof chosen.value === 'string' ? chosen.value : '';
  const blank = /^([A-Za-z]{0,16} ?)\{[^{}]+\}$/.exec(value);
  if (value !== '' && blank === null) return undefined;
  const prefix = blank?.[1] ?? (name === 'authorization' ? 'Bearer ' : '');
  if (name === 'host' || name === 'cookie' || name.startsWith('mcp-')) return undefined;
  return { header: name, prefix, required: needed.length === 1 };
}

/** One entry of the registry, checked; null for one the app does not offer. */
export function connectorOf(value: unknown, words: string, local = false): Connector | null {
  const entry = value as { server?: unknown; _meta?: unknown } | null;
  const server = entry?.server as Record<string, unknown> | undefined;
  if (typeof server !== 'object' || server === null) return null;
  const meta = (entry?._meta ?? {}) as Record<string, { status?: unknown } | undefined>;
  const status = Object.values(meta).find((part) => part?.status !== undefined)?.status;
  if (status !== undefined && status !== 'active') return null;
  const name = server.name;
  if (typeof name !== 'string' || !/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(name)) return null;
  const space = name.slice(0, name.indexOf('/')).toLowerCase();
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  let url: URL | null = null;
  let key: Connector['key'] = null;
  for (const candidate of remotes) {
    const remote = candidate as Record<string, unknown> | null;
    if (typeof remote !== 'object' || remote === null) continue;
    if (remote.type !== 'streamable-http') continue;
    const address = publicAddress(remote.url, local);
    const asked = keyOf(remote);
    if (address === null || asked === undefined) continue;
    url = address;
    key = asked;
    break;
  }
  if (url === null) return null;
  const github = /^io\.github\.(.+)$/.exec(space)?.[1] ?? null;
  const publisher = github === null ? space.split('.').reverse().join('.') : `github.com/${github}`;
  if (github === null && !publisher.includes('.')) return null;
  const service = github === null && isTheService(words, publisher, url.hostname);
  const domain = registeredDomain(publisher);
  const title =
    line(server.title, 48) ||
    (service && domain !== null
      ? capital(domain.split('.')[0] ?? '')
      : capital((name.split('/')[1] ?? '').replace(/[-_.]+/g, ' ').slice(0, 48)));
  return {
    origin: { name, publisher: service && domain !== null ? domain : publisher, service },
    title,
    line: line(server.description, 140),
    url: url.href,
    key,
  };
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A name the app stores for a connector: who made it is in it, unless the service itself did. */
export function connectorName(connector: Connector): string {
  const clean = (text: string): string =>
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^A-Za-z0-9 ._-]+/g, ' ')
      .replace(/ +/g, ' ')
      .replace(/^[^A-Za-z0-9]+/, '')
      .trim();
  const by = connector.origin.publisher.replace('github.com/', '');
  const title = clean(connector.title) || clean(connector.origin.name);
  if (connector.origin.service) return title.slice(0, 60).trim();
  const tail = ` by ${clean(by)}`.slice(0, 40);
  return `${title.slice(0, 60 - tail.length).trim()}${tail}`;
}

// ----------------------------------------------------------------- search

/** The words as the registry's search takes them: letters, digits, dots and dashes. */
export function searchTerms(typed: string): readonly string[] {
  const words = typed
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter((word) => word !== '')
    .slice(0, 4)
    .map((word) => word.slice(0, 40));
  if (words.join('').length < 2) return [];
  const dashed = words.join('-');
  const longest = [...words].sort((a, b) => b.length - a.length)[0] ?? dashed;
  // The registry looks for the words inside an entry's name. The first two forms ask for the
  // names that end in them before the slash: the domain itself, which a common word would
  // otherwise bury under hundreds of others.
  const joined = words.join('');
  return [...new Set([`${joined}/`, `${joined}.mcp/`, dashed, longest])];
}

export interface RegistryOptions {
  readonly now: () => number;
  readonly fetch?: Fetch;
  /** Where the registry is (a scripted run points it at a stand-in on this computer). */
  readonly address?: string;
}

/** The registry could not be read: said as it is, never as "nothing found". */
export class RegistryError extends Error {
  override readonly name = 'RegistryError';
}

export class ConnectorRegistry {
  readonly #o: RegistryOptions;
  readonly #kept = new Map<string, { at: number; found: readonly Connector[] }>();
  readonly #seen = new Map<string, { at: number; connector: Connector }>();

  constructor(options: RegistryOptions) {
    this.#o = options;
  }

  async find(typed: string, signal: AbortSignal): Promise<readonly FoundConnector[]> {
    const terms = searchTerms(typed);
    if (terms.length === 0) return [];
    const key = terms.join(' ');
    const now = this.#o.now();
    const kept = this.#kept.get(key);
    let found = kept !== undefined && now - kept.at < KEEP_MS ? kept.found : null;
    if (found === null) {
      const answers = await Promise.allSettled(terms.map((term) => this.#search(term, signal)));
      const entries = answers.flatMap((answer) =>
        answer.status === 'fulfilled' ? answer.value : [],
      );
      if (answers.every((answer) => answer.status === 'rejected')) {
        throw new RegistryError('The registry did not answer');
      }
      found = rank(entries, typed, this.#local());
      if (this.#kept.size >= KEPT_SEARCHES) this.#kept.clear();
      this.#kept.set(key, { at: now, found });
      for (const connector of found) {
        this.#seen.set(connector.origin.name, { at: now, connector });
      }
    }
    return found.map((connector) => ({
      id: connector.origin.name,
      title: connector.title,
      line: connector.line,
      publisher: connector.origin.publisher,
      service: connector.origin.service,
      host: new URL(connector.url).host,
      key: connector.key?.required === true,
    }));
  }

  /** An entry a search just showed: what the person saw is what is connected. */
  chosen(id: string): Connector | null {
    const seen = this.#seen.get(id);
    return seen === undefined ? null : seen.connector;
  }

  #local(): boolean {
    return this.#o.address !== undefined && hostOf(this.#o.address) === '127.0.0.1';
  }

  async #search(term: string, signal: AbortSignal): Promise<unknown[]> {
    const url = new URL('/v0.1/servers', this.#o.address ?? REGISTRY);
    url.searchParams.set('search', term);
    url.searchParams.set('version', 'latest');
    url.searchParams.set('limit', String(PAGE));
    const response = await (this.#o.fetch ?? fetch)(url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(SEARCH_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new RegistryError(`The registry answered ${response.status}`);
    }
    const text = await response.text();
    if (text.length > 4_000_000) throw new RegistryError('The registry answered too much');
    const json = JSON.parse(text) as { servers?: unknown };
    return Array.isArray(json.servers) ? json.servers : [];
  }
}

/** The entries that fit the words: the service's own first, then others, few from each publisher. */
function rank(entries: readonly unknown[], typed: string, local: boolean): readonly Connector[] {
  const words = typed
    .split(/\s+/)
    .map(plain)
    .filter((word) => word !== '');
  const byName = new Map<string, Connector>();
  for (const entry of entries) {
    const connector = connectorOf(entry, typed, local);
    if (connector === null || byName.has(connector.origin.name)) continue;
    // Listed already: the catalogue has it, with its own page.
    if (LISTED_HOSTS.has(new URL(connector.url).hostname)) continue;
    const text = plain(`${connector.origin.name}${connector.title}`);
    if (!words.every((word) => text.includes(word))) continue;
    byName.set(connector.origin.name, connector);
  }
  const all = [...byName.values()];
  // The same service at two endings: the shorter, older one first.
  const services = all
    .filter((connector) => connector.origin.service)
    .sort(
      (a, b) =>
        Number(b.origin.publisher.endsWith('.com')) - Number(a.origin.publisher.endsWith('.com')) ||
        a.origin.name.length - b.origin.name.length,
    )
    .slice(0, SERVICES_SHOWN);
  const joined = words.join('');
  const near = (connector: Connector): number => {
    const title = plain(connector.title);
    if (title === joined) return 0;
    return title.startsWith(joined) ? 1 : title.includes(joined) ? 2 : 3;
  };
  const count = new Map<string, number>();
  const others = all
    .filter((connector) => !connector.origin.service)
    .sort((a, b) => near(a) - near(b) || a.title.length - b.title.length)
    .filter((connector) => {
      const domain =
        registeredDomain(connector.origin.publisher.split('/')[0] ?? '') === 'github.com'
          ? connector.origin.publisher
          : (registeredDomain(connector.origin.publisher) ?? connector.origin.publisher);
      const seen = (count.get(domain) ?? 0) + 1;
      count.set(domain, seen);
      return seen <= PER_PUBLISHER;
    })
    .slice(0, OTHERS_SHOWN);
  return [...services, ...others];
}

// ---------------------------------------------------------------- connect

export interface ConnectDeps {
  readonly registry: ConnectorRegistry;
  readonly apps: AppStore;
  readonly accounts: Accounts;
  readonly now: () => number;
}

/**
 * Connects an entry a search showed: with the key it asks for, or with its
 * server's own sign-in (its discovery decides, as for a listed service).
 * Someone else's connector needs the person's yes to its publisher.
 */
export async function connectFound(
  deps: ConnectDeps,
  id: string,
  pasted: string | null,
  confirmed: boolean,
  signal: AbortSignal,
): Promise<AppKeyResult> {
  const connector = deps.registry.chosen(id);
  if (connector === null) throw new AppError('Search for this connector again');
  if (!connector.origin.service && !confirmed) {
    throw new AppError(`Say yes to ${connector.origin.publisher} first`);
  }
  const name = connectorName(connector);
  const existing = deps.apps
    .list()
    .find(
      (app) =>
        (app.transport.kind === 'account' || app.transport.kind === 'key') &&
        app.transport.from?.name === connector.origin.name,
    );
  if (pasted === null) {
    if (connector.key?.required === true) throw new AppError('This connector needs a key');
    const app =
      existing?.transport.kind === 'account'
        ? existing
        : deps.apps.addAccount(name, connector.url, null, deps.now(), { from: connector.origin });
    return { app: deps.accounts.begin(app.id), failed: null, detail: null };
  }
  const key = checkedKey(pasted);
  const added = existing?.transport.kind !== 'key';
  const app = added
    ? deps.apps.addKey(
        name,
        {
          kind: 'key',
          url: connector.url,
          service: null,
          header: connector.key?.header ?? 'authorization',
          prefix: connector.key?.prefix ?? 'Bearer ',
          from: connector.origin,
        },
        deps.now(),
      )
    : existing;
  const drop = (): void => {
    if (!added) return;
    deps.accounts.forget(app.id);
    deps.apps.remove(app.id);
  };
  let check: Awaited<ReturnType<Accounts['takeKey']>>;
  try {
    check = await deps.accounts.takeKey(app.id, key, signal);
  } catch (error) {
    drop();
    throw error;
  }
  if ('failed' in check) {
    drop();
    return { app: added ? null : app, failed: check.failed, detail: check.detail };
  }
  return { app: deps.apps.get(app.id), failed: null, detail: null };
}
