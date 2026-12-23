import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { DomainName } from '../../shared/contract';
import type { MethodHandler } from '../../shared/rpc/server';
import { RpcServer } from '../../shared/rpc/server';
import type { PeerInfo } from '../../shared/rpc/spec';
import type { Transport } from '../../shared/rpc/transport';
import { hostDomains } from '../domains';
import { SettingsStore } from '../settings/store';
import { Copies, DATABASE_FILE } from '../storage/copies';
import { DailyCopy } from '../storage/daily';
import { mayPass, storageErrorOf } from '../storage/fault';
import { finishRestore } from '../storage/restore';
import { BusyTracker } from './busy';
import { type Database, openDatabase } from './database';
import type { HostContext, HostDomain } from './domain';
import { Launch } from './launch';
import { hasPendingMigrations, runMigrations } from './migrations';
import { ServiceRegistry } from './services';

export interface KernelOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** Database file; defaults to `<dataDir>/complot.db`. */
  readonly databaseFile?: string;
  readonly onBusyChange?: (count: number) => void;
  /**
   * The app's version: with it, the database is copied before the first migration of a new
   * version and once a day (`storage/copies.ts`). Without it (tests) no copy is made.
   */
  readonly version?: string;
  /** Resolves once the window has shown its first picture; without it, work never waits. */
  readonly launched?: Promise<void>;
}

/** How often a database that another program holds for a moment is tried again, and the pause. */
const OPEN_TRIES = 4;
const OPEN_PAUSE_MS = 400;

async function openWhenFree(file: string, log: Logger): Promise<Database> {
  for (let attempt = 1; ; attempt++) {
    try {
      return openDatabase(file);
    } catch (error) {
      if (attempt >= OPEN_TRIES || !mayPass(error)) throw storageErrorOf(error, 'open');
      log.warn('the database did not open; tried again', { attempt, error });
      await new Promise((resolve) => setTimeout(resolve, OPEN_PAUSE_MS));
    }
  }
}

export interface Kernel {
  readonly db: Database;
  readonly busy: BusyTracker;
  readonly settings: SettingsStore;
  /** Every method it answers, `domain.method`. */
  readonly methods: readonly string[];
  accept(transport: Transport, peer: PeerInfo): void;
  stop(): Promise<void>;
}

/**
 * The domain registry erased to one shape so the kernel can loop over it.
 * Each domain is fully typed against its own contract where it is defined.
 */
type ErasedDomain = {
  readonly migrations?: HostDomain<DomainName>['migrations'];
  setup(
    ctx: HostContext<DomainName>,
  ): Record<string, MethodHandler> | Promise<Record<string, MethodHandler>>;
};

/**
 * Opens the database, brings it up to date and starts every domain. Rejects with a
 * `StorageError` when the database is why it could not; no connection to it is then left open.
 */
export async function startKernel(options: KernelOptions): Promise<Kernel> {
  const { dataDir, log } = options;
  const started = performance.now();
  finishRestore(dataDir, log);
  const db = await openWhenFree(options.databaseFile ?? join(dataDir, DATABASE_FILE), log);

  const names = Object.keys(hostDomains) as DomainName[];
  const modules = names.map(
    (name) => [name, hostDomains[name] as unknown as ErasedDomain] as const,
  );

  const loaded = performance.now();
  const copies = new Copies({ dataDir, log: log.child('copies') });
  try {
    const plans = modules.map(([domain, module]) => ({
      domain,
      migrations: module.migrations ?? [],
    }));
    if (options.version !== undefined && hasPendingMigrations(db, plans)) {
      await copies.beforeVersion(options.version);
    }
    runMigrations(db, plans, log.child('migrations'));
  } catch (error) {
    db.close();
    throw storageErrorOf(error, 'migrate');
  }

  const migrated = performance.now();
  const settings = new SettingsStore(db, log.child('settings'));
  const busy = new BusyTracker();
  const services = new ServiceRegistry();
  const handlers = new Map<string, MethodHandler>();
  const shutdownTasks: { readonly domain: string; readonly run: () => void | Promise<void> }[] = [];
  const launch = new Launch((error) => log.error('work after the launch failed', { error }));
  const server = new RpcServer({
    resolve: (method) => handlers.get(method),
    onInternalError: (error, method, peer) =>
      log.error('handler failed', { method, peer: peer.id, error }),
  });
  if (options.onBusyChange) busy.onChange(options.onBusyChange);
  // In-process listeners of published events (`ctx.listen`), by topic.
  const taps = new Map<string, Set<(payload: unknown) => void>>();
  services.provide(
    'kernel',
    {
      accept: (transport, peer, gate) => server.accept(transport, peer, gate),
      call: (method, params, peer) => server.call(method, params, peer),
    },
    'kernel',
  );
  const publish = (topic: string, payload: unknown): void => {
    server.publish(topic, payload);
    const listeners = taps.get(topic);
    if (listeners === undefined) return;
    for (const listener of [...listeners]) {
      try {
        listener(payload);
      } catch (error) {
        log.error('event listener failed', { topic, error });
      }
    }
  };

  const stop = async (): Promise<void> => {
    const stopping = performance.now();
    launch.stop();
    daily.stop();
    for (const task of shutdownTasks.reverse()) {
      const started = performance.now();
      try {
        await task.run();
      } catch (error) {
        log.error('shutdown task failed', { domain: task.domain, error });
      }
      // What quitting waited on, so a slow quit names its step.
      const ms = Math.round(performance.now() - started);
      if (ms >= 50) log.info('shutdown step', { domain: task.domain, ms });
    }
    log.info('shutdown done', { ms: Math.round(performance.now() - stopping) });
    server.closeAll();
    db.close();
  };
  const daily = new DailyCopy({
    copies,
    quiet: () => busy.count === 0,
    log: log.child('copies'),
  });

  for (const [domain, module] of modules) {
    const ctx: HostContext<DomainName> = {
      domain,
      dataDir,
      db,
      log: log.child(domain),
      settings,
      busy,
      emit: (event, payload) => publish(`${domain}.${event}`, payload),
      onShutdown: (task) => {
        shutdownTasks.push({ domain, run: task });
      },
      afterLaunch: (task, afterMs) => launch.after(task, afterMs),
      provide: (name, api) => services.provide(name, api, domain),
      service: (name) => services.resolve(name, domain),
      listen: (name, listener) => {
        const set = taps.get(name) ?? new Set<(payload: unknown) => void>();
        taps.set(name, set);
        const tap = listener as (payload: unknown) => void;
        set.add(tap);
        return () => {
          set.delete(tap);
        };
      },
    };
    const setupStarted = performance.now();
    let domainHandlers: Record<string, MethodHandler>;
    try {
      domainHandlers = await module.setup(ctx);
    } catch (error) {
      log.error('a domain did not start', { domain, error });
      await stop();
      throw storageErrorOf(error, 'setup') ?? error;
    }
    for (const [method, handler] of Object.entries(domainHandlers)) {
      handlers.set(`${domain}.${method}`, handler);
    }
    // What starting the app waited on, so a slow start names its step.
    const setupMs = Math.round(performance.now() - setupStarted);
    if (setupMs >= 50) log.info('domain setup', { domain, ms: setupMs });
  }

  services.sealSetup();
  applyTestSettings(settings, log);
  if (options.launched === undefined) launch.open();
  else void options.launched.then(() => launch.open());
  if (options.version !== undefined) launch.after(() => daily.start());

  log.info('kernel ready', {
    domains: names,
    methods: handlers.size,
    ms: Math.round(performance.now() - started),
    // Of which: opening the database, then the migrations (and the copy before them).
    loadMs: Math.round(loaded - started),
    migrateMs: Math.round(migrated - loaded),
  });

  return {
    db,
    busy,
    settings,
    methods: [...handlers.keys()],
    accept: (transport, peer) => {
      server.accept(transport, peer);
      log.info('peer connected', { peer: peer.id });
    },
    stop,
  };
}

/**
 * Test hook: `COMPLOT_TEST_SETTINGS` (a JSON object of `key: value`) is written
 * through the normal validation at startup. Main never forwards `COMPLOT_TEST_*`
 * variables to a packaged build.
 */
function applyTestSettings(settings: SettingsStore, log: Logger): void {
  const raw = process.env.COMPLOT_TEST_SETTINGS;
  if (raw === undefined || raw === '') return;
  try {
    const values = JSON.parse(raw) as Record<string, unknown>;
    for (const [key, value] of Object.entries(values)) settings.set({ key, value });
    log.info('test settings applied', { keys: Object.keys(values) });
  } catch (error) {
    log.error('invalid COMPLOT_TEST_SETTINGS', { error });
  }
}
