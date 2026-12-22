import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import type {
  AppGrant,
  AppSignIn,
  AppTest,
  AppTestReason,
  AppTransport,
  AppTransportDraft,
  ConnectedApp,
  ConnectorOrigin,
  ToolAppsListing,
} from '../../shared/agents';
import type { ProviderStatus } from '../../shared/sessions';
import { CONNECTED_APP_PREFIX } from '../../shared/tools';
import type { Database } from '../kernel/database';
import type { ToolServerRef } from '../sessions/driver';
import { appEnvironment, type RelaySpec } from '../tools/relay';
import { untilAborted } from './remote-client';

/** Encrypts with the OS-protected store (`OsBridge` of the git domain). */
export interface SecretBox {
  encrypt(text: string): Promise<string>;
  decrypt(cipher: string): Promise<string>;
}

interface Row {
  id: string;
  name: string;
  transport: string;
  secret: string | null;
  last_test: string | null;
  sign_in: string | null;
  /** 1: it reaches only the agents switched on (`agents_app_on`); 0: every agent but those off. */
  chosen: number;
  created_at: number;
  updated_at: number;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
const HEADER = /^[A-Za-z0-9-]{1,64}$/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const TEST_MS = 10_000;
const OUTPUT_LIMIT = 8_000;

export class AppError extends Error {
  override readonly name = 'AppError';
  /** Why a test failed, when the cause is one an interface has words for. */
  readonly reason: AppTestReason | null;

  constructor(message: string, reason: AppTestReason | null = null) {
    super(message);
    this.reason = reason;
  }
}

/** Checks a draft and splits it into what is stored plainly and what is secret. */
export function splitDraft(draft: AppTransportDraft): {
  transport: AppTransport;
  secrets: Record<string, string>;
} {
  if (draft.kind === 'http') {
    let url: URL;
    try {
      url = new URL(draft.url);
    } catch {
      throw new AppError('The address is not a URL');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new AppError('Only http and https addresses connect');
    }
    if (url.username !== '' || url.password !== '') {
      throw new AppError('Put credentials in a header, not in the address');
    }
    const headers = Object.entries(draft.headers ?? {});
    for (const [name, value] of headers) {
      if (!HEADER.test(name) || typeof value !== 'string' || /[\r\n]/.test(value)) {
        throw new AppError(`Header ${name} is not valid`);
      }
    }
    return {
      transport: { kind: 'http', url: url.toString(), headerNames: headers.map(([n]) => n) },
      secrets: Object.fromEntries(headers),
    };
  }
  if (draft.kind === 'command') {
    if (typeof draft.command !== 'string' || draft.command.trim() === '') {
      throw new AppError('The command is empty');
    }
    if (!Array.isArray(draft.args) || draft.args.some((a) => typeof a !== 'string')) {
      throw new AppError('Arguments must be text');
    }
    if (draft.cwd !== null && (typeof draft.cwd !== 'string' || !isAbsolute(draft.cwd))) {
      throw new AppError('The folder must be an absolute path');
    }
    const env = Object.entries(draft.env ?? {});
    for (const [name, value] of env) {
      if (!ENV.test(name) || typeof value !== 'string') {
        throw new AppError(`Environment value ${name} is not valid`);
      }
    }
    return {
      transport: {
        kind: 'command',
        command: draft.command,
        args: [...draft.args],
        cwd: draft.cwd,
        envNames: env.map(([n]) => n),
      },
      secrets: Object.fromEntries(env),
    };
  }
  throw new AppError('Unknown connection kind');
}

export function grantTarget(grant: AppGrant): string {
  return grant.kind === 'agent' ? `agent:${grant.agentId}` : `thread:${grant.threadId}`;
}

function toGrant(target: string): AppGrant | null {
  const [kind, id] = [target.slice(0, target.indexOf(':')), target.slice(target.indexOf(':') + 1)];
  if (kind === 'agent') return { kind: 'agent', agentId: id };
  if (kind === 'thread') return { kind: 'thread', threadId: id };
  return null;
}

/** A tool server name the coding tool shows: lowercase, prefixed, unique per app. */
export function connectedServerName(app: ConnectedApp): string {
  const slug = app.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${CONNECTED_APP_PREFIX}${slug === '' ? app.id.slice(0, 8) : slug}`;
}

/**
 * Connected apps: tool servers the person adds once. An app reaches the agents
 * it is switched on for (`agents_app_on`); one added before those switches
 * reaches every agent unless the person turned it off for one
 * (`agents_app_off`). A Code thread has the apps granted to it. Header and
 * environment values, keys, and the sign-in of an app a person signed in to,
 * are encrypted by the OS store and never travel back to the interface or the
 * logs.
 */
export class AppStore {
  readonly #db: Database;
  readonly #box: SecretBox | null;

  constructor(db: Database, box: SecretBox | null) {
    this.#db = db;
    this.#box = box;
  }

  list(): ConnectedApp[] {
    const rows = this.#db
      .prepare('SELECT * FROM agents_apps ORDER BY created_at')
      .all() as unknown as Row[];
    return rows.map((row) => this.#toApp(row));
  }

  get(id: string): ConnectedApp | null {
    const row = this.#row(id);
    return row === null ? null : this.#toApp(row);
  }

  async add(name: string, draft: AppTransportDraft, now: number): Promise<ConnectedApp> {
    const clean = this.#name(name);
    const { transport, secrets } = splitDraft(draft);
    const secret = await this.#seal(secrets);
    const id = crypto.randomUUID();
    this.#db
      .prepare(
        `INSERT INTO agents_apps (id, name, transport, secret, last_test, chosen, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 1, ?, ?)`,
      )
      .run(id, clean, JSON.stringify(transport), secret, now, now);
    return this.get(id) as ConnectedApp;
  }

  async update(
    id: string,
    name: string | null,
    draft: AppTransportDraft | null,
    now: number,
  ): Promise<ConnectedApp> {
    const row = this.#require(id);
    const clean = name === null ? row.name : this.#name(name);
    let transport = row.transport;
    let secret = row.secret;
    const kind = (JSON.parse(row.transport) as AppTransport).kind;
    if (draft !== null && kind === 'site') {
      throw new AppError('A site signed in to on an agent’s computer has no address to change');
    }
    if (draft !== null && kind === 'key') {
      throw new AppError('An app connected with a key changes only by a new key');
    }
    if (draft !== null) {
      const split = splitDraft(draft);
      transport = JSON.stringify(split.transport);
      secret = await this.#seal(split.secrets);
    }
    this.#db
      .prepare(
        'UPDATE agents_apps SET name = ?, transport = ?, secret = ?, last_test = ?, updated_at = ? WHERE id = ?',
      )
      .run(clean, transport, secret, draft === null ? row.last_test : null, now, id);
    return this.get(id) as ConnectedApp;
  }

  /**
   * A service the person signs in to, waiting for the sign-in; `clientId`:
   * through the person's own app registered with it; `from`: a connector
   * found in the public registry.
   */
  addAccount(
    name: string,
    url: string,
    service: string | null,
    now: number,
    extra: { readonly clientId?: string; readonly from?: ConnectorOrigin } = {},
  ): ConnectedApp {
    const clean = this.#name(name);
    const id = crypto.randomUUID();
    const transport: AppTransport = {
      kind: 'account',
      url,
      service,
      ...(extra.clientId === undefined ? {} : { clientId: extra.clientId }),
      ...(extra.from === undefined ? {} : { from: extra.from }),
    };
    const signIn: AppSignIn = {
      state: 'signingIn',
      reason: null,
      detail: null,
      at: now,
      hosts: [],
    };
    this.#db
      .prepare(
        `INSERT INTO agents_apps (id, name, transport, secret, last_test, sign_in, chosen, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, 1, ?, ?)`,
      )
      .run(id, clean, JSON.stringify(transport), JSON.stringify(signIn), now, now);
    return this.get(id) as ConnectedApp;
  }

  /**
   * A service signed in to through the person's own app takes another client:
   * the sign-in kept for the old one goes, since it belonged to that client.
   */
  setClient(id: string, url: string, clientId: string, now: number): ConnectedApp {
    const row = this.#row(id);
    if (row === null) throw new AppError('No such app');
    const before = JSON.parse(row.transport) as AppTransport;
    if (before.kind !== 'account') throw new AppError('This app does not sign in');
    const transport: AppTransport = { ...before, url, clientId };
    this.#db
      .prepare('UPDATE agents_apps SET transport = ?, secret = NULL, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(transport), now, id);
    return this.get(id) as ConnectedApp;
  }

  /**
   * A server that answers anyone, or (`open: false`) one that asks for a
   * sign-in after all: nothing is sealed for the first.
   */
  setOpen(id: string, open: boolean, now: number): void {
    const row = this.#require(id);
    const { open: _was, ...before } = JSON.parse(row.transport) as Extract<
      AppTransport,
      { kind: 'account' }
    >;
    if (before.kind !== 'account') throw new AppError('This app does not sign in');
    const transport: AppTransport = open ? { ...before, open: true } : before;
    this.#db
      .prepare('UPDATE agents_apps SET transport = ?, secret = NULL, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(transport), now, id);
  }

  /**
   * A tool server reached with a key, waiting for its first answer. The key
   * is sealed beside it (`sealSignIn`) before it is ever sent.
   */
  addKey(
    name: string,
    transport: Extract<AppTransport, { kind: 'key' }>,
    now: number,
  ): ConnectedApp {
    const clean = this.#name(name);
    const id = crypto.randomUUID();
    const signIn: AppSignIn = {
      state: 'signingIn',
      reason: null,
      detail: null,
      at: now,
      hosts: [],
    };
    this.#db
      .prepare(
        `INSERT INTO agents_apps (id, name, transport, secret, last_test, sign_in, chosen, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, 1, ?, ?)`,
      )
      .run(id, clean, JSON.stringify(transport), JSON.stringify(signIn), now, now);
    return this.get(id) as ConnectedApp;
  }

  /**
   * A store's address and the client ID of the person's app for it, once the
   * store took them (`null`: an access token instead). What was sealed for
   * it before is replaced by the caller.
   */
  setStore(id: string, url: string, clientId: string | null, now: number): ConnectedApp {
    const row = this.#row(id);
    if (row === null) throw new AppError('No such app');
    const before = JSON.parse(row.transport) as AppTransport;
    if (before.kind !== 'key') throw new AppError('This app is not a store');
    const { clientId: _old, ...rest } = before;
    const transport: AppTransport = { ...rest, url, ...(clientId === null ? {} : { clientId }) };
    this.#db
      .prepare('UPDATE agents_apps SET transport = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(transport), now, id);
    return this.get(id) as ConnectedApp;
  }

  /**
   * A mailbox's address, once its service took it with the app password
   * given. What was sealed for it before is replaced by the caller.
   */
  setAccount(id: string, account: string, now: number): ConnectedApp {
    const row = this.#row(id);
    if (row === null) throw new AppError('No such app');
    const before = JSON.parse(row.transport) as AppTransport;
    if (before.kind !== 'key') throw new AppError('This app is not a mailbox');
    const transport: AppTransport = { ...before, account };
    this.#db
      .prepare('UPDATE agents_apps SET transport = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(transport), now, id);
    return this.get(id) as ConnectedApp;
  }

  /** The app a listed service was connected as with a key, if it is. */
  ofServiceKey(service: string): ConnectedApp | null {
    return (
      this.list().find(
        (app) => app.transport.kind === 'key' && app.transport.service === service,
      ) ?? null
    );
  }

  /**
   * A site signed in to on one agent's computer, waiting for the person. Its
   * sign-in is never stored here: it lives in that agent's browser.
   */
  addSite(
    name: string,
    transport: Extract<AppTransport, { kind: 'site' }>,
    signIn: AppSignIn,
    now: number,
  ): ConnectedApp {
    const clean = this.#name(name);
    const id = crypto.randomUUID();
    this.#db
      .prepare(
        `INSERT INTO agents_apps (id, name, transport, secret, last_test, sign_in, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(id, clean, JSON.stringify(transport), JSON.stringify(signIn), now, now);
    return this.get(id) as ConnectedApp;
  }

  /** The sites signed in to on an agent's computer (`service`: only that service's). */
  sitesOf(agentId: string, service?: string | null): ConnectedApp[] {
    return this.list().filter(
      (app) =>
        app.transport.kind === 'site' &&
        app.transport.agentId === agentId &&
        (service === undefined || app.transport.service === service),
    );
  }

  /** The app a listed service was connected as, if it is. */
  ofService(service: string): ConnectedApp | null {
    return (
      this.list().find(
        (app) => app.transport.kind === 'account' && app.transport.service === service,
      ) ?? null
    );
  }

  setSignIn(id: string, signIn: AppSignIn, now: number): ConnectedApp {
    this.#require(id);
    this.#db
      .prepare('UPDATE agents_apps SET sign_in = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(signIn), now, id);
    return this.get(id) as ConnectedApp;
  }

  /** Stores an app's sign-in, sealed by the OS store. */
  async sealSignIn(id: string, value: unknown): Promise<void> {
    this.#require(id);
    if (this.#box === null) throw new AppError('A sign-in can be stored only inside the app');
    const sealed = await this.#box.encrypt(JSON.stringify(value));
    this.#db.prepare('UPDATE agents_apps SET secret = ? WHERE id = ?').run(sealed, id);
  }

  /** An app's sign-in as stored, `null` when there is none. */
  async openSignIn(id: string): Promise<unknown> {
    const row = this.#require(id);
    if (row.secret === null) return null;
    if (this.#box === null) throw new AppError('A sign-in can be read only inside the app');
    return JSON.parse(await this.#box.decrypt(row.secret)) as unknown;
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM agents_app_grants WHERE app_id = ?').run(id);
    this.#db.prepare('DELETE FROM agents_app_off WHERE app_id = ?').run(id);
    this.#db.prepare('DELETE FROM agents_app_on WHERE app_id = ?').run(id);
    this.#db.prepare('DELETE FROM agents_apps WHERE id = ?').run(id);
  }

  grant(id: string, grant: AppGrant, granted: boolean, now: number): ConnectedApp {
    const row = this.#require(id);
    const transport = JSON.parse(row.transport) as AppTransport;
    if (transport.kind === 'site') {
      // Its sign-in lives in one agent's browser: there is nothing to give anyone else.
      throw new AppError('A site signed in to on an agent’s computer is that agent’s only');
    }
    // An app added since the switches reaches only the agents it was switched on for.
    if (grant.kind === 'agent' && row.chosen === 1) {
      if (granted) {
        this.#db
          .prepare(
            'INSERT OR IGNORE INTO agents_app_on (app_id, agent_id, created_at) VALUES (?, ?, ?)',
          )
          .run(id, grant.agentId, now);
      } else {
        this.#db
          .prepare('DELETE FROM agents_app_on WHERE app_id = ? AND agent_id = ?')
          .run(id, grant.agentId);
      }
      return this.get(id) as ConnectedApp;
    }
    // One added before has every agent unless it was turned off for it.
    if (grant.kind === 'agent') {
      if (granted) {
        this.#db
          .prepare('DELETE FROM agents_app_off WHERE app_id = ? AND agent_id = ?')
          .run(id, grant.agentId);
      } else {
        this.#db
          .prepare(
            'INSERT OR IGNORE INTO agents_app_off (app_id, agent_id, created_at) VALUES (?, ?, ?)',
          )
          .run(id, grant.agentId, now);
      }
      return this.get(id) as ConnectedApp;
    }
    const target = grantTarget(grant);
    if (granted) {
      this.#db
        .prepare(
          'INSERT OR IGNORE INTO agents_app_grants (app_id, target, created_at) VALUES (?, ?, ?)',
        )
        .run(id, target, now);
    } else {
      this.#db
        .prepare('DELETE FROM agents_app_grants WHERE app_id = ? AND target = ?')
        .run(id, target);
    }
    return this.get(id) as ConnectedApp;
  }

  /** Drops every grant to a target (a deleted agent or thread). */
  forget(target: string): boolean {
    if (target.startsWith('agent:')) {
      this.#db.prepare('DELETE FROM agents_app_off WHERE agent_id = ?').run(target.slice(6));
      this.#db.prepare('DELETE FROM agents_app_on WHERE agent_id = ?').run(target.slice(6));
      // The agent's grants were its own row in every app's list.
      return this.list().length > 0;
    }
    return (
      Number(
        this.#db.prepare('DELETE FROM agents_app_grants WHERE target = ?').run(target).changes,
      ) > 0
    );
  }

  /** Apps granted to any of these targets. */
  grantedTo(targets: readonly string[]): ConnectedApp[] {
    return this.list().filter((app) =>
      app.grants.some((grant) => targets.includes(grantTarget(grant))),
    );
  }

  /**
   * What a session gets from its connected apps, secrets decrypted: a tool
   * server per app with an address, a relay per app started by a local
   * command (for the tool hub, which keeps its environment in the host). An
   * app whose secrets cannot be read is in `skipped` with the reason.
   */
  async servers(apps: readonly ConnectedApp[]): Promise<{
    servers: ToolServerRef[];
    /** Apps started by a local command: the tool hub relays them (`GrantRequest.relays`). */
    relays: RelaySpec[];
    skipped: { name: string; reason: string }[];
  }> {
    const servers: ToolServerRef[] = [];
    const relays: RelaySpec[] = [];
    const skipped: { name: string; reason: string }[] = [];
    const used = new Set<string>();
    for (const app of apps) {
      // An app the person signed in to, or connected with a key, is reached by the host
      // (`Accounts.remote`); a site signed in to on an agent's computer, by that agent in its
      // own browser.
      const kind = app.transport.kind;
      if (kind === 'account' || kind === 'key' || kind === 'site') continue;
      try {
        const secrets = await this.#open(app.id);
        let name = connectedServerName(app);
        if (used.has(name)) name = `${name}-${app.id.slice(0, 4)}`;
        used.add(name);
        if (app.transport.kind === 'http') {
          servers.push({ name, url: app.transport.url, headers: secrets });
        } else {
          const { command, args, cwd } = app.transport;
          relays.push({ name, command, args, cwd, env: secrets });
        }
      } catch {
        skipped.push({ name: app.name, reason: 'Its secret values could not be read' });
      }
    }
    return { servers, relays, skipped };
  }

  /**
   * Connects, asks for the server's tools, disconnects. Stores the result.
   * An app the person signed in to is asked through its account (`account`),
   * under one limit for all of it (`limitMs`): whatever that waits on, the
   * test ends then, says it had no answer in time, and tells the work to stop.
   */
  async test(
    id: string,
    now: () => number,
    account: ((app: ConnectedApp, signal: AbortSignal) => Promise<string[]>) | null = null,
    limitMs = TEST_MS,
  ): Promise<AppTest> {
    const app = this.get(id);
    if (app === null) throw new AppError(`No app ${id}`);
    const started = now();
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), limitMs);
    let result: AppTest;
    try {
      let tools: string[];
      if (app.transport.kind === 'site') {
        throw new AppError('A site signed in to on an agent’s computer has no tools to list');
      }
      if (app.transport.kind === 'account' || app.transport.kind === 'key') {
        if (account === null) throw new AppError('This app is reached only through its sign-in');
        tools = await untilAborted(account(app, limit.signal), limit.signal).catch(
          (error: unknown) => {
            if (limit.signal.aborted) {
              throw new AppError('The app did not answer in time', 'timeout');
            }
            throw error;
          },
        );
      } else {
        const secrets = await this.#open(id);
        tools =
          app.transport.kind === 'http'
            ? await testHttp(app.transport.url, secrets)
            : await testCommand(app.transport, secrets);
      }
      result = { ok: true, tools, error: null, at: started, ms: now() - started };
    } catch (error) {
      result = {
        ok: false,
        tools: [],
        error: error instanceof Error ? error.message : String(error),
        reason: error instanceof AppError ? error.reason : null,
        at: started,
        ms: now() - started,
      };
    } finally {
      clearTimeout(timer);
      // Whatever the test began and still runs is told to stop.
      limit.abort();
    }
    this.#db
      .prepare('UPDATE agents_apps SET last_test = ? WHERE id = ?')
      .run(JSON.stringify(result), id);
    return result;
  }

  /** Keeps what asking an app for its tools found, done elsewhere (a key's first answer). */
  recordTest(id: string, result: AppTest): void {
    this.#db
      .prepare('UPDATE agents_apps SET last_test = ? WHERE id = ?')
      .run(JSON.stringify(result), id);
  }

  // ------------------------------------------------------------ internals

  #name(name: string): string {
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!NAME.test(clean)) throw new AppError('A name of letters, digits, spaces, . _ -');
    return clean;
  }

  async #seal(secrets: Record<string, string>): Promise<string | null> {
    if (Object.keys(secrets).length === 0) return null;
    if (this.#box === null) {
      throw new AppError('Secret values can be stored only inside the app');
    }
    return this.#box.encrypt(JSON.stringify(secrets));
  }

  async #open(id: string): Promise<Record<string, string>> {
    const row = this.#require(id);
    if (row.secret === null) return {};
    if (this.#box === null) throw new AppError('Secret values can be read only inside the app');
    return JSON.parse(await this.#box.decrypt(row.secret)) as Record<string, string>;
  }

  #row(id: string): Row | null {
    const row = this.#db.prepare('SELECT * FROM agents_apps WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ?? null;
  }

  #require(id: string): Row {
    const row = this.#row(id);
    if (row === null) throw new AppError(`No app ${id}`);
    return row;
  }

  #toApp(row: Row): ConnectedApp {
    const agents = this.#db
      .prepare(
        row.chosen === 1
          ? `SELECT id FROM agents_agents
             WHERE id IN (SELECT agent_id FROM agents_app_on WHERE app_id = ?)
             ORDER BY created_at`
          : `SELECT id FROM agents_agents
             WHERE id NOT IN (SELECT agent_id FROM agents_app_off WHERE app_id = ?)
             ORDER BY created_at`,
      )
      .all(row.id) as unknown as { id: string }[];
    const targets = this.#db
      .prepare(
        "SELECT target FROM agents_app_grants WHERE app_id = ? AND target LIKE 'thread:%' ORDER BY created_at",
      )
      .all(row.id) as unknown as { target: string }[];
    const transport = JSON.parse(row.transport) as AppTransport;
    // A site signed in to on an agent's computer is that agent's alone; no thread has it.
    const site = transport.kind === 'site' ? transport.agentId : null;
    return {
      id: row.id,
      name: row.name,
      transport,
      grants: [
        ...agents
          .filter((agent) => site === null || agent.id === site)
          .map((agent): AppGrant => ({ kind: 'agent', agentId: agent.id })),
        ...(site === null ? targets : [])
          .map((t) => toGrant(t.target))
          .filter((g): g is AppGrant => g !== null),
      ],
      lastTest: row.last_test === null ? null : (JSON.parse(row.last_test) as AppTest),
      ...(transport.kind === 'account' || transport.kind === 'key' || transport.kind === 'site'
        ? { signIn: row.sign_in === null ? null : (JSON.parse(row.sign_in) as AppSignIn) }
        : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

function toolNames(message: unknown): string[] {
  const result = (message as { result?: { tools?: unknown } } | null)?.result;
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  return tools
    .map((tool) => (tool as { name?: unknown }).name)
    .filter((name): name is string => typeof name === 'string')
    .slice(0, 200);
}

/** Reads a JSON-RPC reply that came as JSON or as an event stream. */
function parseReply(text: string, contentType: string | null): unknown {
  if (contentType?.includes('text/event-stream') === true) {
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        try {
          return JSON.parse(line.slice(5));
        } catch {}
      }
    }
    return null;
  }
  return JSON.parse(text);
}

async function testHttp(url: string, headers: Record<string, string>): Promise<string[]> {
  const signal = AbortSignal.timeout(TEST_MS);
  let session: string | null = null;
  const post = async (body: unknown) => {
    const response = await fetch(url, {
      method: 'POST',
      signal,
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(session === null ? {} : { 'mcp-session-id': session }),
      },
      body: JSON.stringify(body),
    }).catch((error: unknown) => {
      // The system's own words for a refused or unresolved address say nothing to a person.
      const late = error instanceof Error && error.name === 'TimeoutError';
      throw new AppError(
        late ? 'The app did not answer in time' : 'The address did not answer',
        late ? 'timeout' : 'unreachable',
      );
    });
    if (!response.ok) throw new AppError(String(response.status), 'status');
    session = response.headers.get('mcp-session-id') ?? session;
    const text = await response.text();
    return text.trim() === '' ? null : parseReply(text, response.headers.get('content-type'));
  };
  await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'complot', version: '1' },
    },
  });
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const listed = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  return toolNames(listed);
}

/** Starts the command (no shell), lists its tools over standard input and output, and stops it. */
function testCommand(
  transport: Extract<AppTransport, { kind: 'command' }>,
  env: Record<string, string>,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(transport.command, [...transport.args], {
      cwd: transport.cwd ?? undefined,
      env: appEnvironment(env),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let buffer = '';
    let done = false;
    const finish = (error: Error | null, tools: string[] = []) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Only the process this test started, by its own handle.
      if (child.exitCode === null) child.kill();
      if (error === null) resolve(tools);
      else reject(error);
    };
    const timer = setTimeout(
      () => finish(new AppError('The app did not answer in time', 'timeout')),
      TEST_MS,
    );
    child.on('error', (error) => finish(new AppError(error.message, 'notStarted')));
    child.on('exit', () => finish(new AppError('It stopped before it answered', 'stopped')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1_000_000) finish(new AppError('It answered too much'));
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (line === '') continue;
        try {
          const message = JSON.parse(line) as { id?: unknown };
          if (message.id === 1) {
            write({ jsonrpc: '2.0', method: 'notifications/initialized' });
            write({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
          } else if (message.id === 2) {
            finish(null, toolNames(message));
          }
        } catch {}
      }
    });
    const write = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    write({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'complot', version: '1' },
      },
    });
  });
}

/**
 * Removes what must never be shown from a tool's own text, and nothing else:
 * an email's name, a value after a secret-named key (`API_KEY=…`, `token: …`,
 * `?api_key=…`), a credential after `Bearer`/`Basic`, and long runs that mix
 * letters and digits. Values the tool masked itself (`*****`), column headers
 * (`Bearer Token Env Var`) and prose ("the token is valid") stay as printed.
 */
export function redact(text: string): string {
  return text
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1…@$2')
    .replace(
      /([A-Za-z0-9_-]*(?:token|key|secret|password|passwd|pwd)["']?\s*[=:]\s*["']?)(?!\*+(?:[\s,"']|$))[^\s,"'&]+/gi,
      '$1[hidden]',
    )
    .replace(/\b(Bearer|Basic)(\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1$2[hidden]')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[hidden]');
}

/** A tool's listing as the person reads it: no terminal colors or carriage returns, secrets hidden. */
export function cleanListing(text: string): string {
  const plain = text
    // Terminal control: colors and cursor (CSI), titles and links (OSC).
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control codes are what it removes
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control codes are what it removes
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/, '\n');
  return redact(plain);
}

/** Runs a tool's own command in a folder and gives back what it printed. */
export type ListingRunner = (
  path: string,
  args: readonly string[],
  cwd: string,
) => Promise<{ ok: boolean; output: string }>;

const runListing: ListingRunner = (path, args, cwd) =>
  new Promise((resolve) => {
    execFile(
      path,
      [...args],
      { cwd, windowsHide: true, timeout: 20_000, maxBuffer: 256 * 1024, shell: false },
      (error, stdout, stderr) => {
        resolve({ ok: error === null, output: `${String(stdout)}${String(stderr)}` });
      },
    );
  });

/**
 * What a coding tool has configured on its own, read through the tool's own
 * `mcp list` command, only when the installed version's help lists it. Runs
 * the tool's executable directly (never a shell launcher).
 */
export async function toolAppsListing(
  provider: ProviderStatus | null,
  run: ListingRunner = runListing,
): Promise<ToolAppsListing> {
  const id = provider?.id ?? 'demo';
  const none = (unavailable: string): ToolAppsListing => ({
    providerId: id,
    command: null,
    output: null,
    unavailable,
  });
  if (provider?.id === 'demo') return none('The demo tool keeps no apps of its own');
  if (provider === null || provider.path === null) return none('The tool is not installed');
  if (extname(provider.path).toLowerCase() !== '.exe' && process.platform === 'win32') {
    return none('This tool starts through a launcher; run its own "mcp list" in a terminal');
  }
  const path = provider.path;
  // An empty folder no tool trusts: a listing never reads or starts the servers
  // of whatever project the host runs in (Claude starts no stdio server in an
  // untrusted folder, as its `mcp list --help` says).
  const cwd = mkdtempSync(join(tmpdir(), 'complot-listing-'));
  try {
    const help = await run(path, ['mcp', '--help'], cwd);
    // A `list` command in the help's own command list (`  list  …`, `  opencode mcp list  …`).
    if (!help.ok || !/^\s*(?:\S+\s+mcp\s+)?list\b/m.test(help.output)) {
      return none('This version of the tool has no command that lists its apps');
    }
    const listed = await run(path, ['mcp', 'list'], cwd);
    return {
      providerId: id,
      // The tool's own name, as the person would type it (`agy`, not the app's id).
      command: `${basename(path, extname(path)).toLowerCase()} mcp list`,
      output: cleanListing(listed.output).slice(0, OUTPUT_LIMIT),
      unavailable: listed.ok ? null : 'The listing command failed',
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
