import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from '../../../node/log';
import type {
  Capability,
  GenerateRequest,
  RequestAnswer,
  SessionControl,
} from '../../../shared/sessions';
import { BusyTracker } from '../../kernel/busy';
import { type Database, openDatabase } from '../../kernel/database';
import { runMigrations } from '../../kernel/migrations';
import type {
  DriverContext,
  DriverEvent,
  DriverRequest,
  DriverSession,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
  TurnInput,
} from '../driver';
import { MediaStore } from '../media/store';
import { sessionsMigrations } from '../migrations';
import { sessionStrings } from '../strings';
import { SessionEngine } from './engine';
import type { Timers } from './items';
import { LimitsBook } from './limits';
import { type DriverLoader, ProviderRegistry } from './providers';
import type { SessionsEvent } from './service';
import { SessionStore } from './store';
import { Writer } from './writer';

/** Test helpers for the engine. Not part of the app. */

export const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

/** A log that keeps its lines, to read what the engine wrote. */
export function recordingLog(): Logger & {
  readonly lines: { message: string; fields: unknown }[];
} {
  const lines: { message: string; fields: unknown }[] = [];
  const keep = (message: string, fields?: unknown) => void lines.push({ message, fields });
  const log = { debug: keep, info: keep, warn: keep, error: keep, child: () => log, lines };
  return log;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A driver the test drives by hand: it records calls and emits what it is told. */
export class ManualDriver implements ProviderDriver {
  readonly id: string;
  readonly name: string;
  readonly sessions: ManualSession[] = [];
  capabilities: Capability[] = ['approvals', 'questions', 'interrupt', 'steer', 'resume', 'fork'];
  setControlResult: 'applied' | 'nextTurn' | 'restartNeeded' = 'applied';
  /** When set, `interrupt()` ends the turn the way a tool does. */
  endOnInterrupt = true;
  failOpen: Error | null = null;
  generated: string | null = null;
  /** What each `generate` call was given to write from. */
  readonly generatedFrom: string[] = [];

  constructor(id = 'manual', name = 'Manual') {
    this.id = id;
    this.name = name;
  }

  get last(): ManualSession {
    const session = this.sessions.at(-1);
    if (session === undefined) throw new Error('no session was opened');
    return session;
  }

  async probe(): Promise<ProviderProbe> {
    return {
      state: 'ready',
      reason: null,
      version: '1.0.0',
      path: null,
      account: null,
      capabilities: this.capabilities,
      missing: this.capabilities.includes('limits') ? {} : { limits: 'Reports nothing.' },
    };
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    const option = (id: string, risk: 'none' | 'elevated' | 'unrestricted' = 'none') => ({
      id,
      label: id,
      hint: null,
      risk,
      group: null,
      unavailable: null,
    });
    return [
      {
        id: 'model',
        role: 'model',
        label: 'Model',
        options: [option('small'), option('large')],
        value: values.model === 'large' ? 'large' : 'small',
        defaultValue: 'small',
        applies: 'now',
      },
      {
        id: 'access',
        role: 'access',
        label: 'Mode',
        options: [option('careful'), option('edits', 'elevated'), option('yolo', 'unrestricted')],
        value: ['careful', 'edits', 'yolo'].includes(values.access ?? '')
          ? (values.access ?? 'careful')
          : 'careful',
        defaultValue: 'careful',
        applies: 'now',
      },
    ];
  }

  async open(options: SessionOptions): Promise<DriverSession> {
    if (this.failOpen !== null) throw this.failOpen;
    const session = new ManualSession(this, options);
    this.sessions.push(session);
    const id = options.fork
      ? `fork-of-${options.resume}`
      : (options.resume ?? `conv-${this.sessions.length}`);
    options.onEvent({ type: 'session', providerSessionId: id });
    return session;
  }

  async generate(request: GenerateRequest) {
    this.generatedFrom.push(request.input);
    if (this.generated === null) throw new Error('no writer');
    return { title: this.generated, body: '' };
  }

  async dispose(): Promise<void> {}
}

export class ManualSession implements DriverSession {
  readonly sent: TurnInput[] = [];
  readonly steered: TurnInput[] = [];
  readonly controls: [string, string][] = [];
  interrupts = 0;
  closed = false;
  readonly #driver: ManualDriver;
  readonly options: SessionOptions;
  readonly steer: ((input: TurnInput) => Promise<void>) | undefined;

  constructor(driver: ManualDriver, options: SessionOptions) {
    this.#driver = driver;
    this.options = options;
    this.steer = driver.capabilities.includes('steer')
      ? async (input) => {
          this.steered.push(input);
        }
      : undefined;
  }

  async send(input: TurnInput): Promise<void> {
    this.sent.push(input);
  }

  async interrupt(): Promise<void> {
    this.interrupts++;
    if (this.#driver.endOnInterrupt) {
      this.emit({ type: 'turnEnded', status: 'interrupted', model: null, error: null });
    }
  }

  async setControl(id: string, value: string) {
    this.controls.push([id, value]);
    return this.#driver.setControlResult;
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  emit(event: DriverEvent): void {
    this.options.onEvent(event);
  }

  ask(request: Partial<DriverRequest> = {}, signal = new AbortController().signal) {
    return this.options.onRequest(
      {
        id: 'tool-request',
        type: 'approval',
        title: 'Run it?',
        detail: null,
        questions: [],
        choices: [
          { id: 'allow', label: 'Allow', role: 'allow' },
          { id: 'deny', label: 'Deny', role: 'deny' },
        ],
        state: 'pending',
        answeredWith: null,
        ...request,
      },
      signal,
    ) as Promise<RequestAnswer>;
  }
}

export interface Harness {
  readonly engine: SessionEngine;
  readonly store: SessionStore;
  readonly db: Database;
  readonly dir: string;
  readonly busy: BusyTracker;
  readonly events: SessionsEvent[];
  readonly settings: Record<string, unknown>;
  readonly providers: ProviderRegistry;
  /** Stops the engine and closes the database; the folder stays (for reloads). */
  close(): Promise<void>;
  /** Closes and deletes the folder. */
  dispose(): Promise<void>;
}

export async function makeHarness(options: {
  drivers: readonly ProviderDriver[] | Readonly<Record<string, DriverLoader>>;
  dir?: string;
  settings?: Record<string, unknown>;
  stopTimeoutMs?: number;
  /** The engine's own log (silent by default). */
  log?: Logger;
  /** The engine's clock and the computer's memory, when a test moves them by hand. */
  timers?: Timers;
  now?: () => number;
  memory?: () => { readonly free: number; readonly total: number };
}): Promise<Harness> {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'complot-sessions-'));
  const db = openDatabase(join(dir, 'complot.db'));
  runMigrations(db, [{ domain: 'sessions', migrations: sessionsMigrations }], silent);
  const store = new SessionStore(db);
  const settings: Record<string, unknown> = {
    'general.language': 'en',
    'sessions.whenBusy': 'queue',
    'sessions.idleCloseMinutes': 10,
    'sessions.writerProvider': '',
    'sessions.executablePaths': {},
    ...options.settings,
  };
  const strings = () => sessionStrings.en;
  const loaders: Record<string, DriverLoader> = Array.isArray(options.drivers)
    ? Object.fromEntries(
        (options.drivers as readonly ProviderDriver[]).map((driver) => [
          driver.id,
          async () => ({ default: () => driver }),
        ]),
      )
    : { ...(options.drivers as Record<string, DriverLoader>) };
  const events: SessionsEvent[] = [];
  let engine: SessionEngine | null = null;
  const providers = new ProviderRegistry({
    loaders,
    context: (id): DriverContext => ({
      cacheDir: join(dir, 'cache', id),
      log: silent,
      executableOverride: null,
    }),
    log: silent,
    strings,
    onChange: (statuses) => engine?.notify({ type: 'providersChanged', providers: statuses }),
    // A failed look is final in tests: they set what the tool says.
    retryDelaysMs: [],
  });
  await providers.load();
  await providers.probe();
  const limits = new LimitsBook({
    store,
    providers,
    strings,
    log: silent,
    onChange: (snapshot) => engine?.notify({ type: 'limitsChanged', limits: snapshot }),
  });
  const writer = new Writer({
    providers,
    choice: () => String(settings['sessions.writerProvider']),
    strings,
    log: silent,
    timeoutMs: 500,
  });
  const busy = new BusyTracker();
  engine = new SessionEngine({
    store,
    providers,
    limits,
    writer,
    setting: (key) => settings[key] as never,
    busy,
    log: options.log ?? silent,
    outputsDir: join(dir, 'outputs'),
    media: new MediaStore({ root: join(dir, 'media') }),
    strings,
    publish: (event) => events.push(event),
    stopTimeoutMs: options.stopTimeoutMs ?? 200,
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.memory === undefined ? {} : { memory: options.memory }),
  });
  engine.recover();
  const close = async () => {
    await engine?.stop();
    db.close();
  };
  return {
    engine,
    store,
    db,
    dir,
    busy,
    events,
    settings,
    providers,
    close,
    dispose: async () => {
      await close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

export const projectScope = { kind: 'project', projectId: 'p1' } as const;

export function threadParams(providerId = 'manual') {
  return {
    scope: projectScope,
    cwd: tmpdir(),
    providerId,
    controls: {},
    title: null,
    instructions: null,
  };
}
