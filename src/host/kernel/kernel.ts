import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { DomainName } from '../../shared/contract';
import type { MethodHandler } from '../../shared/rpc/server';
import { RpcServer } from '../../shared/rpc/server';
import type { PeerInfo } from '../../shared/rpc/spec';
import type { Transport } from '../../shared/rpc/transport';
import { hostDomains } from '../domains';
import { SettingsStore } from '../settings/store';
import { BusyTracker } from './busy';
import { type Database, openDatabase } from './database';
import type { HostContext, HostDomain } from './domain';
import { runMigrations } from './migrations';
import { ServiceRegistry } from './services';

export interface KernelOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** Database file; defaults to `<dataDir>/complot.db`. */
  readonly databaseFile?: string;
  readonly onBusyChange?: (count: number) => void;
}

export interface Kernel {
  readonly db: Database;
  readonly busy: BusyTracker;
  readonly settings: SettingsStore;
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

export async function startKernel(options: KernelOptions): Promise<Kernel> {
  const { dataDir, log } = options;
  const started = performance.now();
  const db = openDatabase(options.databaseFile ?? join(dataDir, 'complot.db'));

  const names = Object.keys(hostDomains) as DomainName[];
  const modules = await Promise.all(
    names.map(async (name) => {
      const module = await hostDomains[name]();
      return [name, module.default as unknown as ErasedDomain] as const;
    }),
  );

  const loaded = performance.now();
  runMigrations(
    db,
    modules.map(([domain, module]) => ({ domain, migrations: module.migrations ?? [] })),
    log.child('migrations'),
  );

  const migrated = performance.now();
  const settings = new SettingsStore(db, log.child('settings'));
  const busy = new BusyTracker();
  const services = new ServiceRegistry();
  const handlers = new Map<string, MethodHandler>();
  const shutdownTasks: { readonly domain: string; readonly run: () => void | Promise<void> }[] = [];
  const server = new RpcServer({
    resolve: (method) => handlers.get(method),
    onInternalError: (error, method, peer) =>
      log.error('handler failed', { method, peer: peer.id, error }),
  });
  if (options.onBusyChange) busy.onChange(options.onBusyChange);
  // In-process listeners of published events (`ctx.listen`), by topic.
  const taps = new Map<string, Set<(payload: unknown) => void>>();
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
    const domainHandlers = await module.setup(ctx);
    for (const [method, handler] of Object.entries(domainHandlers)) {
      handlers.set(`${domain}.${method}`, handler);
    }
    // What starting the app waited on, so a slow start names its step.
    const setupMs = Math.round(performance.now() - setupStarted);
    if (setupMs >= 50) log.info('domain setup', { domain, ms: setupMs });
  }

  services.sealSetup();
  applyTestSettings(settings, log);

  log.info('kernel ready', {
    domains: names,
    methods: handlers.size,
    ms: Math.round(performance.now() - started),
    // Of which: opening the database and loading the domains, then their migrations.
    loadMs: Math.round(loaded - started),
    migrateMs: Math.round(migrated - loaded),
  });

  return {
    db,
    busy,
    settings,
    accept: (transport, peer) => {
      server.accept(transport, peer);
      log.info('peer connected', { peer: peer.id });
    },
    stop: async () => {
      const stopping = performance.now();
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
    },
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
