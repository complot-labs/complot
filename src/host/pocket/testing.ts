import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import { DOOR } from '../../shared/pocket';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { type Kernel, startKernel } from '../kernel/kernel';

/**
 * Tests only: a whole host with its door open on this computer, a window, and phones that speak to
 * it over real sockets, well or badly as the test says.
 */

export const ADDRESS = 'http://127.0.0.1:5199';
export const HOST = '127.0.0.1:5199';
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari/605.1.15';
export const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/145.0.0.0 Mobile Safari/537.36';

export interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

export interface Asked {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  readonly raw?: Buffer;
}

/** One request, with every header as the test wants it: `undefined` leaves a usual one out. */
export function ask(port: number, path: string, asked: Asked = {}): Promise<Answer> {
  const method = asked.method ?? (asked.body === undefined ? 'GET' : 'POST');
  const headers = Object.fromEntries(
    Object.entries({
      host: HOST,
      'user-agent': IPHONE,
      ...(method === 'POST' ? { origin: ADDRESS, 'content-type': 'application/json' } : {}),
      ...asked.headers,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return new Promise((resolve, reject) => {
    // A reading comes by a connection of its own: one kept from before would hide a closed door.
    const own = method === 'GET' ? { agent: false } : {};
    const to = { host: '127.0.0.1', port, path, method, headers, ...own };
    const out = request(to, (response) => {
      const parts: Buffer[] = [];
      response.on('data', (part: Buffer) => parts.push(part));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(parts).toString('utf8'),
        }),
      );
    });
    out.on('error', reject);
    out.end(asked.raw ?? (asked.body === undefined ? undefined : JSON.stringify(asked.body)));
  });
}

export const cookieOf = (answer: Answer): string => {
  const set = answer.headers['set-cookie'];
  return (Array.isArray(set) ? (set[0] ?? '') : (set ?? '')).split(';')[0] ?? '';
};

export interface Frame {
  readonly kind: string;
  readonly [name: string]: unknown;
}

/** A phone's page, without a page. */
export class TestPhone {
  readonly frames: Frame[] = [];
  readonly socket: WebSocket;
  closed: number | null = null;
  readonly #hear = new Set<() => void>();
  #id = 1;

  constructor(
    port: number,
    headers: Readonly<Record<string, string>>,
    protocols: readonly string[] = [],
  ) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}${DOOR.socket}`, protocols, {
      headers: { host: HOST, origin: ADDRESS, ...headers },
    });
    this.socket.on('message', (data: Buffer) => {
      const read = JSON.parse(data.toString('utf8')) as Frame | Frame[];
      this.frames.push(...(Array.isArray(read) ? read : [read]));
      for (const tell of [...this.#hear]) tell();
    });
    this.socket.on('error', () => undefined);
    this.socket.on('close', (code: number) => {
      this.closed = code;
      for (const tell of [...this.#hear]) tell();
    });
  }

  send(frame: unknown): void {
    this.socket.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  /** The first frame that fits, now or later; rejects when the socket ends before it. */
  until(fits: (frame: Frame) => boolean, limitMs = 20_000): Promise<Frame> {
    return new Promise((resolve, reject) => {
      const end = (): void => {
        clearTimeout(timer);
        this.#hear.delete(look);
      };
      const look = (): void => {
        const found = this.frames.find(fits);
        if (found !== undefined) {
          end();
          resolve(found);
        } else if (this.closed !== null) {
          end();
          reject(new Error(`closed ${this.closed}`));
        }
      };
      const timer = setTimeout(() => {
        end();
        reject(new Error('nothing came'));
      }, limitMs);
      this.#hear.add(look);
      look();
    });
  }

  /** The code its socket was closed with. */
  async ended(limitMs = 20_000): Promise<number> {
    await this.until(() => false, limitMs).catch((error: Error) => {
      if (this.closed === null) throw error;
    });
    return this.closed ?? 0;
  }

  ready(): Promise<Frame> {
    return this.until((frame) => frame.kind === 'ready');
  }

  /** The whole frame that answers. */
  async ask(method: string, params?: unknown, more: object = {}): Promise<Frame> {
    const id = this.#id++;
    this.send({ kind: 'request', id, method, params, ...more });
    return this.until((frame) => frame.id === id, 15_000);
  }

  /** The result, or the code of the refusal as an error. */
  async call(method: string, params?: unknown): Promise<unknown> {
    const answer = await this.ask(method, params);
    if (answer.kind === 'error') throw new Error((answer.error as { code: string }).code);
    return answer.result;
  }
}

export class Way {
  readonly dir: string;
  readonly logged: readonly string[];
  readonly kernel: Kernel;
  readonly window: RpcClient<Contract>;
  port = 0;
  #quit: Promise<void> | undefined;

  private constructor(dir: string, kernel: Kernel, logged: readonly string[]) {
    this.dir = dir;
    this.kernel = kernel;
    this.logged = logged;
    this.window = this.#client('window');
  }

  /** The app's own process, which tells the host of its updates. */
  main(): RpcClient<Contract> {
    return this.#client('main');
  }

  #client(kind: 'window' | 'main'): RpcClient<Contract> {
    const client = new RpcClient<Contract>({ timeoutMs: 15_000 });
    const [mine, its] = createMemoryTransportPair();
    this.kernel.accept(its, { id: kind === 'main' ? 'main' : 'window:1', kind });
    client.attach(mine);
    return client;
  }

  /**
   * `road`: over a stand-in of the private network's program; else at an address of its own.
   * `dir`: the folder of one that quit, opened again.
   */
  static async open(
    cleanup: (() => Promise<void> | void)[],
    { road = false, dir: again }: { readonly road?: boolean; readonly dir?: string } = {},
  ): Promise<Way> {
    const dir = again ?? mkdtempSync(join(tmpdir(), 'complot-pocket-'));
    const pages = join(dir, 'pages');
    mkdirSync(join(pages, 'assets'), { recursive: true });
    writeFileSync(
      join(pages, 'index.html'),
      `<!doctype html><title>${'page '.repeat(400)}</title>`,
    );
    writeFileSync(join(pages, 'worker.js'), 'self.x = 1;');
    writeFileSync(join(pages, 'assets/index-abc.js'), 'export {};');
    writeFileSync(join(pages, 'manifest.webmanifest'), '{"name":"Complot","icons":[]}');
    writeFileSync(join(pages, 'notes.txt'), 'not of the page');
    writeFileSync(join(dir, 'secret.txt'), 'outside');
    if (!road) process.env.COMPLOT_TEST_POCKET_ADDRESS = ADDRESS;
    process.env.COMPLOT_TEST_POCKET_PAGES = pages;
    const logged: string[] = [];
    const write =
      (level: string) =>
      (words: string, detail?: unknown): void => {
        logged.push(`${level} ${words} ${JSON.stringify(detail) ?? ''}`);
      };
    const log: Logger = {
      debug: write('debug'),
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
      child: () => log,
    };
    const kernel = await startKernel({ dataDir: dir, log });
    const way = new Way(dir, kernel, logged);
    cleanup.push(async () => {
      await way.quit();
      // A tool or a shell that just ended lets go of the folder a moment later.
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
      delete process.env.COMPLOT_TEST_POCKET_ADDRESS;
      delete process.env.COMPLOT_TEST_POCKET_PAGES;
    });
    return way;
  }

  /** The app ends, as it does by itself. */
  quit(): Promise<void> {
    this.window.dispose();
    this.#quit ??= this.kernel.stop();
    return this.#quit;
  }

  async on(): Promise<this> {
    await this.window.call('pocket.turnOn');
    return this.atPort();
  }

  /** Where its door is, once it was turned on. */
  atPort(): this {
    const row = this.kernel.db
      .prepare("SELECT value FROM pocket_kept WHERE name = 'port'")
      .get() as { value: string };
    this.port = Number(row.value);
    return this;
  }

  async code(): Promise<string> {
    return (await this.window.call('pocket.invite')).url.split('#pair=')[1] ?? '';
  }

  /** The whole way in: the QR, the two digits, the press on the computer. Returns its cookie. */
  async pair(agent = IPHONE, model = ''): Promise<string> {
    const headers = { 'user-agent': agent };
    const asked = await ask(this.port, DOOR.pair, {
      headers,
      body: { code: await this.code(), model },
    });
    const { ticket } = JSON.parse(asked.body) as { ticket: string };
    const waits = ask(this.port, DOOR.wait, { headers, body: { ticket } });
    const { asking } = await this.window.call('pocket.state');
    await this.window.call('pocket.answer', { id: asking?.id ?? '', letIn: true });
    return cookieOf(await waits);
  }

  async phone(cookie?: string): Promise<TestPhone> {
    const phone = new TestPhone(this.port, { cookie: cookie ?? (await this.pair()) });
    await phone.ready();
    return phone;
  }
}
