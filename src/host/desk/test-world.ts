import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { Logger } from '../../node/log';
import type { DeskTerminal, DeskTool, DeskToolId, OpenDeskTerminal } from '../../shared/desk';
import type { NotifyRequest } from '../../shared/notify';
import type { EarlierSession, ProviderStatus, Thread } from '../../shared/sessions';
import { BusyTracker } from '../kernel/busy';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { SendGuard } from '../sessions/engine/service';
import { TerminalService } from '../terminal/service';
import { Helps } from './help';
import { DeskService, type DeskServiceOptions } from './service';
import { DeskStore, deskMigrations } from './store';

/**
 * Tests only. The desk against real terminals running a stand-in of each tool
 * (`fixtures/stand-in.mjs`): no tool of this computer is started and no home but a scratch one is
 * read.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};
const STAND_IN = join(__dirname, 'fixtures', 'stand-in.mjs');
const TOOLS = ['claude', 'codex', 'opencode', 'grok', 'cursor', 'antigravity'];

const provider = (id: string, installed: boolean): ProviderStatus => ({
  id,
  name: id,
  state: installed ? 'ready' : 'notInstalled',
  reason: null,
  version: '1',
  path: installed ? process.execPath : null,
  account: null,
  capabilities: ['resume'],
  missing: {},
});

export class World {
  readonly dir: string;
  readonly folder: string;
  readonly desk: DeskService;
  readonly terminal: TerminalService;
  readonly busy = new BusyTracker();
  readonly told: NotifyRequest[] = [];
  readonly removed: string[] = [];
  readonly tools: (readonly DeskTool[])[] = [];
  readonly adopted: Parameters<DeskServiceOptions['code']['adopt']>[0][] = [];
  readonly dropped: string[] = [];
  readonly steps: string[] = [];
  /** Chat threads, by id. */
  readonly threads = new Map<string, { state: Thread['state']; conversation: string | null }>();
  guard: SendGuard = () => null;
  /** The terminals the person sees. */
  look: string[] = [];
  readonly installed = new Set<DeskToolId>(['claude', 'codex']);
  /** The line that stands in for the maker's: never a real one. */
  install: string | null = null;
  /** The tools were looked at in this run: until then nothing is known of them. */
  looked: Promise<void> | null = null;
  /** Tools whose program is found on the disk, whatever is known of them. */
  readonly onDisk = new Set<string>();
  /** The person's setting, the memory free, and what each tool lists of its own in the folder. */
  comesBack = true;
  free = 8 * 1024 ** 3;
  readonly listed = new Map<string, EarlierSession[]>();
  /** Looking at the tools failed. */
  unreadable = false;
  readonly #db: Database;
  readonly #last = new Map<string, DeskTerminal>();
  readonly #gone = new Set<(id: string) => void>();
  readonly #cleanup: (() => Promise<void> | void)[];
  #stopped = false;

  constructor(
    cleanup: (() => Promise<void> | void)[],
    dir?: string,
    before?: (world: World) => void,
  ) {
    this.#cleanup = cleanup;
    this.dir = dir ?? mkdtempSync(join(tmpdir(), 'complot-desk-'));
    if (dir === undefined) {
      cleanup.push(() =>
        rmSync(this.dir, {
          recursive: true,
          force: true,
          maxRetries: 30,
          retryDelay: 100,
        }),
      );
    }
    this.folder = join(this.dir, 'shop');
    const home = join(this.dir, 'home');
    for (const made of [this.folder, home]) mkdirSync(made, { recursive: true });
    this.#db = openDatabase(join(this.dir, 'desk.db'));
    runMigrations(this.#db, [{ domain: 'desk', migrations: deskMigrations }], silent);
    const { busy } = this;
    this.terminal = new TerminalService({
      dataDir: this.dir,
      log: silent,
      busy,
      settings: {
        shell: () => 'powershell',
        shellArgs: () => '',
        env: () => `USERPROFILE=${home}`,
        scrollback: () => 1000,
      },
      emit: () => undefined,
    });
    const statuses = (): ProviderStatus[] =>
      TOOLS.map((id) => {
        const known = provider(id, this.installed.has(id as DeskToolId));
        if (this.unreadable) return { ...known, state: 'error', path: null };
        return this.looked === null ? known : { ...known, state: 'checking', path: null };
      });
    const project = {
      id: 'p',
      path: this.folder,
      exists: true,
      git: { isRepository: true },
    };
    this.desk = new DeskService({
      store: new DeskStore(this.#db),
      dataDir: this.dir,
      log: silent,
      busy,
      emit: (event, payload) => {
        if (event === 'changed') {
          const terminal = payload as DeskTerminal;
          this.#last.set(terminal.id, terminal);
        } else if (event === 'removed') this.removed.push((payload as { id: string }).id);
        else this.tools.push(payload as readonly DeskTool[]);
      },
      words: () => ({
        finished: 'Finished',
        failed: 'Failed',
        failedWith: (error) => `Failed · ${error}`,
        waiting: 'Waiting for you',
        waitingFor: (what) => `Waiting for you: ${what}`,
        openInTerminal: 'open in a terminal',
        wentToTerminal: 'went to a terminal',
        cameFromTerminal: 'came from a terminal',
      }),
      terminal: this.terminal,
      sessions: {
        providers: async () => {
          await this.looked;
          this.looked = null;
          return statuses();
        },
        knownProviders: statuses,
        programPath: (id) => (this.onDisk.has(id) ? `C:\\tools\\${id}.exe` : null),
        refreshProviders: async () => statuses(),
        thread: ({ id }) => {
          const thread = this.threads.get(id);
          if (thread === undefined) return null;
          return { id, title: 'A thread', state: thread.state, providerId: 'claude' } as Thread;
        },
        subscribe: () => () => undefined,
        addSendGuard: (guard) => {
          this.guard = guard;
          return () => undefined;
        },
        note: () => 'n',
        updateThread: async () => ({}) as Thread,
        conversationOf: (id) => this.threads.get(id)?.conversation ?? null,
        letGo: async (id) => {
          this.steps.push(`let go ${id}`);
          return this.threads.get(id)?.state !== 'running';
        },
        heldConversations: () =>
          new Set([...this.threads.values()].flatMap((thread) => thread.conversation ?? [])),
        toolSessions: async (id) => this.listed.get(id) ?? [],
        addConversationHolder: () => () => undefined,
      },
      code: {
        workspace: () =>
          ({
            projectId: 'p',
            folder: this.folder,
            kind: 'root',
            state: 'ready',
            branch: null,
            baseRef: null,
          }) as never,
        makeCopy: async ({ ownerId }) => {
          const folder = join(this.dir, 'worktrees', ownerId.slice(-6));
          mkdirSync(folder, { recursive: true });
          return { folder, branch: 'complot/claude-code', baseRef: 'main' };
        },
        remakeCopy: async ({ folder, branch, baseRef }) => {
          mkdirSync(folder, { recursive: true });
          this.steps.push('made again');
          return { folder, branch, baseRef };
        },
        dropCopy: async (folder) => {
          this.dropped.push(folder);
          rmSync(folder, { recursive: true, force: true, maxRetries: 8 });
          return null;
        },
        adopt: async (params) => {
          this.steps.push(`adopt with ${this.terminal.list().length} terminals`);
          this.adopted.push(params);
          return { thread: { id: 't9' } } as never;
        },
      },
      projects: {
        get: async () => project as never,
        list: async () => [project] as never,
        whenDetected: async () => undefined,
        touch: async () => project as never,
        onRemoved: (listener) => {
          this.#gone.add(listener);
          return () => this.#gone.delete(listener);
        },
      },
      accounts: { environment: () => ({}) },
      git: { holdFolder: () => () => undefined },
      notify: {
        notify: async (request) => {
          this.told.push(request as NotifyRequest);
          return true;
        },
        onScreen: (target) => target.kind === 'desk' && this.look.includes(target.id),
      },
      comesBack: () => this.comesBack,
      freeMemory: () => this.free,
      helps: new Helps(this.dir),
      homeEnv: () => ({ USERPROFILE: home }),
      programOf: (tool, path) =>
        path !== null && this.installed.has(tool)
          ? { file: process.execPath, before: [STAND_IN, tool], env: { USERPROFILE: home } }
          : null,
      installLine: () => this.install,
    });
    before?.(this);
    this.desk.start();
    cleanup.push(() => this.stop());
  }

  open(tool: DeskToolId | null, more: Partial<OpenDeskTerminal> = {}) {
    return this.desk.open({ projectId: 'p', tool, cols: 100, rows: 30, ...more });
  }

  projectGone(): void {
    for (const listener of this.#gone) listener('p');
  }

  now(id: string): DeskTerminal {
    const found = this.desk.list().find((item) => item.id === id);
    if (found === undefined) throw new Error('not there');
    return found;
  }

  /** Waits until the terminal, as it was said last, is as asked. */
  async until(id: string, what: (terminal: DeskTerminal) => boolean): Promise<DeskTerminal> {
    return vi.waitFor(
      () => {
        const found = this.#last.get(id);
        if (found === undefined || !what(found)) {
          throw new Error(`not yet: ${JSON.stringify(found)}`);
        }
        return found;
      },
      { timeout: 25_000, interval: 25 },
    );
  }

  type(id: string, line: string): void {
    const { terminalId } = this.now(id);
    if (terminalId === null) throw new Error('nothing runs in it');
    this.terminal.write(terminalId, `${line}\r`);
  }

  async screen(id: string): Promise<string> {
    const rows = await this.terminal.screen(this.now(id).terminalId ?? '');
    return rows.filter((row) => row !== '').join('\n');
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    this.desk.stop();
    await this.terminal.stop();
    this.#db.close();
  }

  /** Everything stops as at a quit, and starts again on the same data. */
  async again(before?: (world: World) => void): Promise<World> {
    await this.stop();
    return new World(this.#cleanup, this.dir, before);
  }

  /** The app closes by itself: that it closed well is not written down. */
  async falls(before?: (world: World) => void): Promise<World> {
    const { young, falls } = this.#db.prepare('SELECT young, falls FROM desk_run').get() as {
      young: number;
      falls: number;
    };
    await this.stop();
    const db = openDatabase(join(this.dir, 'desk.db'));
    db.prepare('UPDATE desk_run SET young = ?, falls = ?').run(young, falls);
    db.close();
    return new World(this.#cleanup, this.dir, before);
  }

  /** What is written down, read apart. */
  kept(): DeskStore {
    const db = openDatabase(join(this.dir, 'desk.db'));
    this.#cleanup.push(() => db.close());
    return new DeskStore(db);
  }
}
