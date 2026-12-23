import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Logger } from '../../node/log';
import type { PocketRoad, PocketStep } from '../../shared/pocket';

/**
 * The road between this computer and the phone: the person's own private network, Tailscale. It is
 * driven through its own command line and read from what it answers (`status --json`, `serve status
 * --json`), never guessed. The app asks it for one thing, that the address of this computer in
 * that network leads, over HTTPS, to the door's port on 127.0.0.1; it takes back that one thing
 * and touches nothing else there. Never the public way ("funnel"): where that is on for the
 * address, nothing is served.
 *
 * What it relies on, read in its documentation and its published source (version 1.106):
 * `status --json` answers with exit code 0 in every state, `BackendState` says which;
 * `Self.CapMap` has the key `https` once its network gives certificates; `serve --bg` stays over a
 * restart; an address that is already served is replaced without a question, so what is there is
 * read first; when the network does not allow it yet, `serve` prints a page of its own to allow
 * it and waits, or leaves with exit code 0 having served nothing.
 */

/** The addresses of Tailscale the app opens, and the only site of theirs a link is taken from. */
export const DOWNLOAD_PAGE = 'https://tailscale.com/download/windows';
const HTTPS_PAGE = 'https://login.tailscale.com/admin/dns';
const MACHINES_PAGE = 'https://login.tailscale.com/admin/machines';
const LINK = /https:\/\/login\.tailscale\.com\/[A-Za-z0-9/_?=&.%-]+/;

/** Ports of the address, in the order they are tried when one is in use for something else. */
const PORTS = [443, 8443] as const;

export interface Said {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}
export interface RunOptions {
  readonly limitMs: number;
  /** The program is ended as soon as this is true of what it wrote. */
  readonly until?: (text: string) => boolean;
  /** It goes on by itself; it is ended by `signal`. */
  readonly signal?: AbortSignal;
}
/** Runs the command line of Tailscale. Rejects when there is none. */
export type RunTailscale = (args: readonly string[], options: RunOptions) => Promise<Said>;

/** What was made there, to be taken back exactly. */
export interface Served {
  readonly host: string;
  readonly https: number;
  readonly target: string;
}

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function parsed(out: string): Loose | null {
  try {
    const value = JSON.parse(out) as unknown;
    return typeof value === 'object' && value !== null ? (value as Loose) : null;
  } catch {
    return null;
  }
}

/** Where Tailscale's own installer puts it, then the folders of PATH; never a relative one. */
export function findTailscale(env: NodeJS.ProcessEnv = process.env): string | null {
  const name = process.platform === 'win32' ? 'tailscale.exe' : 'tailscale';
  const folders = [
    ...(process.platform === 'win32'
      ? [join(env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale')]
      : []),
    ...(env.PATH ?? env.Path ?? '').split(delimiter),
  ];
  for (const folder of folders) {
    if (!isAbsolute(folder)) continue;
    const file = join(folder, name);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Runs a program hidden, with nothing to type into it, and ends only that one. */
export function runner(find: () => readonly string[] | null): RunTailscale {
  return (args, options) =>
    new Promise((resolve, reject) => {
      const command = find();
      if (command === null) {
        reject(new Error('Tailscale is not here'));
        return;
      }
      const [file = '', ...before] = command;
      const child = spawn(file, [...before, ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      let done = false;
      const end = (code: number | null): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', stop);
        resolve({ code, out, err });
      };
      const stop = (): void => {
        child.kill();
        end(null);
      };
      const timer = setTimeout(stop, options.limitMs);
      options.signal?.addEventListener('abort', stop);
      const heard = (): void => {
        if (options.until?.(`${out}\n${err}`) === true) stop();
      };
      child.stdout.on('data', (chunk: Buffer) => {
        if (out.length < 8_000_000) out += chunk.toString('utf8');
        heard();
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (err.length < 100_000) err += chunk.toString('utf8');
        heard();
      });
      child.on('error', (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(error);
      });
      child.on('close', (code) => end(code));
    });
}

interface Standing {
  readonly step: PocketStep;
  readonly detail: string | null;
  readonly host: string | null;
  /** The page that step needs, when Tailscale gave one already. */
  readonly link: string | null;
}

/** What is at a port of the address. */
type There = 'free' | 'ours' | 'other' | 'public';

export function readStatus(said: Said): Standing {
  const none = { detail: null, host: null, link: null };
  const status = parsed(said.out);
  if (status === null) {
    return { ...none, step: 'failed', detail: firstLine(said.err) || firstLine(said.out) };
  }
  const self = object(status.Self);
  const link = LINK.exec(text(status.AuthURL))?.[0] ?? null;
  switch (text(status.BackendState)) {
    case 'Running':
      break;
    case 'NeedsLogin':
      return { ...none, step: 'signIn', link };
    case 'NeedsMachineAuth':
      return { ...none, step: 'signIn', link: MACHINES_PAGE };
    case 'Stopped':
    case 'NoState':
    case 'Starting':
      return { ...none, step: 'start' };
    default:
      return { ...none, step: 'failed', detail: text(status.BackendState) || null };
  }
  const host = text(self.DNSName).replace(/\.$/, '').toLowerCase();
  // A name of the private network and nothing else: it becomes part of an address.
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) return { ...none, step: 'https' };
  if (!Object.hasOwn(object(self.CapMap), 'https')) return { ...none, step: 'https', host };
  return { ...none, step: 'ready', host };
}

/** What `serve status --json` says of one port of this computer's address. */
export function readServed(out: string, host: string, port: number, target: string): There {
  const config = parsed(out) ?? {};
  const name = `${host}:${port}`;
  // Someone's `serve` in the foreground has a configuration of its own, inside this one.
  const all = [config, ...Object.values(object(config.Foreground)).map(object)];
  if (all.some((one) => object(one.AllowFunnel)[name] === true)) return 'public';
  let ours = false;
  for (const one of all) {
    const handlers = object(object(object(one.Web)[name]).Handlers);
    const paths = Object.keys(handlers);
    if (paths.length === 1 && object(handlers['/']).Proxy === target) ours = true;
    else if (paths.length > 0 || object(one.TCP)[String(port)] !== undefined) return 'other';
  }
  return ours ? 'ours' : 'free';
}

/** Whether what was made still stands, whatever else is served beside it since. */
function leadsHere(out: string, served: Served): boolean {
  const web = object(object(parsed(out)?.Web)[`${served.host}:${served.https}`]);
  return object(object(web.Handlers)['/']).Proxy === served.target;
}

const firstLine = (said: string): string =>
  (said.split(/\r?\n/).find((line) => line.trim() !== '') ?? '').trim().slice(0, 200);

export interface RoadOptions {
  readonly run: RunTailscale;
  readonly found: () => boolean;
  readonly log: Logger;
  /** Opens a page in the person's browser. */
  readonly open: (url: string) => Promise<void>;
  readonly served: () => Served | null;
  readonly keepServed: (served: Served | null) => void;
}

export class Road {
  readonly #o: RoadOptions;
  /** A sign-in of Tailscale's own that waits for its page. */
  #waiting: AbortController | null = null;
  #link: string | null = null;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: RoadOptions) {
    this.#o = options;
  }

  /**
   * Looks at the road and, when `port` is given, has the address lead there. One at a time.
   */
  look(port: number | null): Promise<PocketRoad> {
    return this.#one(() => this.#look(port));
  }

  async #look(port: number | null): Promise<PocketRoad> {
    const at = (step: PocketStep, detail: string | null = null): PocketRoad => ({
      step,
      detail,
      address: null,
    });
    this.#link = null;
    if (!this.#o.found()) return at('install');
    let standing: Standing;
    let config: string;
    try {
      standing = readStatus(await this.#run(['status', '--json', '--peers=false']));
      this.#link = standing.link;
      if (standing.step !== 'ready' || standing.host === null) {
        return at(standing.step, standing.detail);
      }
      config = (await this.#run(['serve', 'status', '--json'])).out;
    } catch (error) {
      this.#o.log.warn('Tailscale did not answer', { error: String(error) });
      return at('failed', null);
    }
    const { host } = standing;
    if (port === null) return at('ready');
    const target = `http://127.0.0.1:${port}`;
    // What was made for another port or another name of this computer, or shares its address by now
    // with something else of the person's, is ours to take back.
    const before = this.#o.served();
    if (
      before !== null &&
      (before.host !== host ||
        before.target !== target ||
        readServed(config, host, before.https, target) !== 'ours')
    ) {
      await this.#takeBack();
      config = (await this.#run(['serve', 'status', '--json'])).out;
    }
    const there = PORTS.map((https) => ({ https, is: readServed(config, host, https, target) }));
    const ours = there.find(({ is }) => is === 'ours');
    if (ours !== undefined) {
      this.#o.keepServed({ host, https: ours.https, target });
      return { step: 'ready', detail: null, address: addressOf(host, ours.https) };
    }
    const free = there.find(({ is }) => is === 'free');
    if (there[0]?.is === 'public') return at('public');
    if (free === undefined) return at(there.some(({ is }) => is === 'public') ? 'public' : 'busy');
    return this.#serve(host, free.https, target);
  }

  async #serve(host: string, https: number, target: string): Promise<PocketRoad> {
    const failed = (step: PocketStep, detail: string | null): PocketRoad => ({
      step,
      detail,
      address: null,
    });
    // Kept first: were the app to end in the middle, it is still known whose it is.
    this.#o.keepServed({ host, https, target });
    const said = await this.#run(['serve', '--bg', '--yes', `--https=${https}`, target], {
      limitMs: 45_000,
      // It gives a page to allow it, and would wait there for as long as it takes.
      until: (all) => LINK.test(all),
    });
    const config = (await this.#run(['serve', 'status', '--json'])).out;
    if (readServed(config, host, https, target) === 'ours') {
      this.#o.log.info('the phone’s address is served', { https });
      return { step: 'ready', detail: null, address: addressOf(host, https) };
    }
    this.#o.keepServed(null);
    const link = LINK.exec(`${said.out}\n${said.err}`)?.[0] ?? null;
    if (link !== null) {
      this.#link = link;
      return failed('https', null);
    }
    return failed('failed', firstLine(said.err) || firstLine(said.out) || null);
  }

  /** The page or the press a step needs. What it opens is Tailscale's own. */
  async open(step: PocketStep): Promise<void> {
    if (step === 'install') return this.#o.open(DOWNLOAD_PAGE);
    if (step === 'https') return this.#o.open(this.#link ?? HTTPS_PAGE);
    if (step !== 'signIn' && step !== 'start') return;
    if (this.#link !== null) return this.#o.open(this.#link);
    // Its own `up`, with nothing changed: it goes on with the settings it has, or gives a page to
    // sign in on and waits there until the person has.
    this.#waiting?.abort();
    const waiting = new AbortController();
    this.#waiting = waiting;
    let opened = false;
    const up = this.#o.run(['up'], {
      limitMs: 15 * 60_000,
      signal: waiting.signal,
      until: (all) => {
        const link = LINK.exec(all)?.[0];
        if (link !== undefined && !opened) {
          opened = true;
          this.#link = link;
          void this.#o.open(link).catch(() => undefined);
        }
        return false;
      },
    });
    up.catch((error) => this.#o.log.warn('Tailscale did not start', { error: String(error) }));
  }

  /** Takes back what was made, and only that. Says whether it is gone. */
  off(): Promise<void> {
    this.#waiting?.abort();
    this.#waiting = null;
    return this.#one(() => this.#takeBack());
  }

  async #takeBack(): Promise<void> {
    const served = this.#o.served();
    if (served === null || !this.#o.found()) return;
    const { https } = served;
    const config = (await this.#run(['serve', 'status', '--json'])).out;
    if (leadsHere(config, served)) {
      const said = await this.#run(['serve', `--https=${https}`, '--set-path=/', 'off']);
      const after = (await this.#run(['serve', 'status', '--json'])).out;
      if (leadsHere(after, served)) {
        // Kept, to be tried again: it leads to a door that is closed meanwhile.
        this.#o.log.warn('the phone’s address could not be taken back', { code: said.code });
        return;
      }
    }
    this.#o.keepServed(null);
  }

  #run(args: readonly string[], options?: Partial<RunOptions>): Promise<Said> {
    return this.#o.run(args, { limitMs: 20_000, ...options });
  }

  #one<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(work, work);
    this.#turn = next.catch(() => undefined);
    return next;
  }
}

const addressOf = (host: string, https: number): string =>
  `https://${host}${https === 443 ? '' : `:${https}`}`;
