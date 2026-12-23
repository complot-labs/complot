import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import type { SessionsDomain } from '../../shared/sessions';
import { defineDomain, type HostContext } from '../kernel/domain';
import type { DriverContext } from './driver';
import { driverLoaders } from './drivers';
import { SessionEngine } from './engine/engine';
import { LimitsBook } from './engine/limits';
import { type DriverLoader, FOCUS_REFRESH_MS, ProviderRegistry } from './engine/providers';
import type { SessionsEvent, SessionsService } from './engine/service';
import { SessionStore } from './engine/store';
import * as v from './engine/validate';
import { Writer } from './engine/writer';
import { MediaStore, mediaRoot } from './media/store';
import { sessionsMigrations } from './migrations';
import { sessionStrings } from './strings';

/** The picture settles (the other section is drawn behind it) before the first tool starts. */
const FIRST_LOOK_AFTER_MS = 400;

/** Test hook: replaces the driver registry (kernel tests). Never set in the app. */
let loadersOverride: Readonly<Record<string, DriverLoader>> | null = null;
export function setDriverLoadersForTests(loaders: Readonly<Record<string, DriverLoader>> | null) {
  loadersOverride = loaders;
}

/**
 * `COMPLOT_PROVIDERS` narrows the tools the engine may load to a comma-separated
 * list of ids. `none` loads no tool: an empty value is dropped on the way from
 * main to this process, so it would mean "every tool". Tests and scripted runs
 * set it so that booting a host never starts, probes or spends the quota of an
 * installed tool by accident.
 */
function allowedLoaders(
  loaders: Readonly<Record<string, DriverLoader>>,
): Readonly<Record<string, DriverLoader>> {
  const only = process.env.COMPLOT_PROVIDERS;
  if (only === undefined) return loaders;
  const ids = new Set(only.split(',').map((id) => id.trim()));
  return Object.fromEntries(Object.entries(loaders).filter(([id]) => ids.has(id)));
}

export default defineDomain('sessions', {
  migrations: sessionsMigrations,
  async setup(ctx) {
    const engine = await createEngine(ctx);
    ctx.provide('sessions', serviceOf(engine));
    ctx.onShutdown(() => engine.stop());
    return handlers(engine);
  },
});

async function createEngine(ctx: HostContext<'sessions'>): Promise<SessionEngine> {
  const store = new SessionStore(ctx.db);
  const language = () => ctx.settings.get('general.language');
  const strings = () => sessionStrings[language()];
  const root = join(ctx.dataDir, 'sessions');
  let engine: SessionEngine | null = null;
  let limitsBook: LimitsBook | null = null;

  const providers = new ProviderRegistry({
    loaders: loadersOverride ?? allowedLoaders(driverLoaders),
    context: (id): DriverContext => ({
      cacheDir: join(root, 'cache', id),
      log: ctx.log.child(`driver.${id}`),
      get executableOverride() {
        return ctx.settings.get('sessions.executablePaths')[id] ?? null;
      },
      get language() {
        return language();
      },
    }),
    log: ctx.log,
    strings,
    // What each tool said last: the next start answers with it at once while each is looked at.
    cacheFile: join(root, 'cache', 'providers.json'),
    onChange: (statuses) => {
      engine?.notify({ type: 'providersChanged', providers: statuses });
      // Another account or plan signed in: its usage is not the last one's.
      limitsBook?.providersChanged();
    },
  });
  await providers.load();

  const limits = new LimitsBook({
    store,
    providers,
    strings,
    log: ctx.log,
    onChange: (snapshot) => engine?.notify({ type: 'limitsChanged', limits: snapshot }),
    warnAt: () => ctx.settings.get('limits.warnAt'),
  });
  limitsBook = limits;
  const writer = new Writer({
    providers,
    choice: () => ctx.settings.get('sessions.writerProvider'),
    strings,
    log: ctx.log.child('writer'),
  });

  engine = new SessionEngine({
    store,
    providers,
    limits,
    writer,
    setting: (key) => ctx.settings.get(key),
    busy: ctx.busy,
    log: ctx.log,
    outputsDir: join(root, 'outputs'),
    media: new MediaStore({ root: mediaRoot(ctx.dataDir), log: ctx.log.child('media') }),
    strings,
    memory: () => ({ free: freemem(), total: totalmem() }),
    publish: (event) => publish(ctx, event),
  });
  engine.recover();

  // No tool is started on the way to the window: what each said last is used until then, and
  // the first look begins a breath after the first picture.
  engine.waitForWindow();
  const running = engine;
  ctx.afterLaunch(() => running.start(), FIRST_LOOK_AFTER_MS);
  const off = ctx.settings.subscribe((change) => {
    if (change.key === 'sessions.executablePaths') void providers.probe();
    if (change.key === 'general.language') void engine?.languageChanged();
  });
  ctx.onShutdown(off);
  return engine;
}

function publish(ctx: HostContext<'sessions'>, event: SessionsEvent): void {
  switch (event.type) {
    case 'threadChanged':
      ctx.emit('threadChanged', event.thread);
      return;
    case 'threadRemoved':
      ctx.emit('threadRemoved', { id: event.threadId });
      return;
    case 'itemsChanged':
      ctx.emit('itemsChanged', { threadId: event.threadId, ops: event.ops });
      return;
    case 'providersChanged':
      ctx.emit('providersChanged', event.providers);
      return;
    case 'limitsChanged':
      ctx.emit('limitsChanged', event.limits);
      return;
    case 'commandsChanged':
      ctx.emit('commandsChanged', { providerId: event.providerId, threadId: event.threadId });
      return;
    default:
      return;
  }
}

/** The in-process API other domains get from `ctx.service('sessions')`. */
function serviceOf(engine: SessionEngine): SessionsService {
  return {
    providers: () => engine.providers(),
    knownProviders: () => engine.knownProviders(),
    programPath: (id) => engine.programPath(id),
    refreshProviders: () => engine.refreshProviders(),
    controls: (params) => engine.controls(params),
    threads: (params) => engine.threads(params),
    thread: (params) => engine.thread(params),
    createThread: (params) => engine.createThread(params),
    announce: (threadId) => engine.announce(threadId),
    updateThread: (params) => engine.updateThread(params),
    removeThread: (params) => engine.removeThread(params),
    forkThread: (params) => engine.forkThread(params),
    items: (params) => engine.items(params),
    itemsLike: (threadId, patterns, limit) => engine.itemsLike(threadId, patterns, limit),
    send: (params) => engine.send(params),
    sendAndWait: (params) => engine.sendAndWait(params),
    sendQueued: (params) => engine.sendQueued(params),
    interrupt: (params) => engine.interrupt(params),
    answer: (params) => engine.answer(params),
    settleLapsed: (params) => engine.settleLapsed(params),
    editQueued: (params) => engine.editQueued(params),
    limits: () => engine.limits(),
    generate: (request) => engine.generate(request),
    addContributor: (contributor) => engine.addContributor(contributor),
    addTurnNote: (note) => engine.addTurnNote(note),
    addSendGuard: (guard) => engine.addSendGuard(guard),
    addRequestScreen: (screen) => engine.addRequestScreen(screen),
    ask: (threadId, request, signal) => engine.ask(threadId, request, signal),
    subscribe: (listener, filter) => engine.subscribe(listener, filter),
    isReady: (providerId) => engine.isReady(providerId),
    addBackgroundSource: (source) => engine.addBackgroundSource(source),
    setSignedInElsewhere: (providerId, signedIn) =>
      engine.setSignedInElsewhere(providerId, signedIn),
    readAccount: (providerId, env) => engine.readAccount(providerId, env),
    readAccountLimits: (providerId, env) => engine.readAccountLimits(providerId, env),
    addLimitsRoute: (route) => engine.addLimitsRoute(route),
    addForkListener: (listener) => engine.addForkListener(listener),
    note: (threadId, notice, replace) => engine.note(threadId, notice, replace ?? null),
    restartSession: (threadId) => engine.restartSession(threadId),
    conversationOf: (threadId) => engine.conversationOf(threadId),
    letGo: (threadId) => engine.letGo(threadId),
    heldConversations: (providerId) => engine.heldConversations(providerId),
    toolSessions: (providerId, cwd) => engine.toolSessions(providerId, cwd),
    addConversationHolder: (holder) => engine.addConversationHolder(holder),
    moveThread: (params) => engine.moveThread(params),
    addCarrySource: (source) => engine.addCarrySource(source),
    addBeforeMessage: (before) => engine.addBeforeMessage(before),
    addLapsedCarrier: (carrier) => engine.addLapsedCarrier(carrier),
    addTurnMedia: (threadId, turnId, paths) => engine.addTurnMedia(threadId, turnId, paths),
    setOrigin: (threadId, itemId, origin) => engine.setOrigin(threadId, itemId, origin),
    quiet: (providerId) => engine.quiet(providerId),
  };
}

type Handlers = {
  readonly [M in keyof SessionsDomain['methods']]: (
    params: unknown,
  ) => SessionsDomain['methods'][M]['result'] | Promise<SessionsDomain['methods'][M]['result']>;
};

/** RPC handlers: every parameter is checked before it reaches the engine. */
function handlers(engine: SessionEngine): Handlers {
  return {
    // A screen never waits for the tools: what is known now, then 'providersChanged' per tool.
    providers: () => engine.knownProviders(),
    refreshProviders: () => engine.refreshProviders(),
    controls: (raw) => {
      const p = v.record(raw);
      return engine.controls({
        providerId: v.id(p.providerId, 'providerId'),
        values: v.stringMap(p.values, 'values'),
      });
    },
    defaults: (raw) =>
      engine.defaults({ providerId: v.id(v.record(raw).providerId, 'providerId') }),
    setDefaults: (raw) => {
      const p = v.record(raw);
      return engine.setDefaults({
        providerId: v.id(p.providerId, 'providerId'),
        controls: v.stringMap(p.controls, 'controls'),
      });
    },
    threads: (raw) => {
      const p = v.record(raw);
      return engine.threads({
        scope: v.optScope(p.scope),
        archived: v.bool(p.archived, 'archived'),
      });
    },
    thread: (raw) => engine.thread({ id: v.id(v.record(raw).id, 'id') }),
    createThread: (raw) => {
      const p = v.record(raw);
      return engine.createThread({
        scope: v.scope(p.scope),
        cwd: v.path(p.cwd, 'cwd'),
        providerId: v.id(p.providerId, 'providerId'),
        controls: v.stringMap(p.controls, 'controls'),
        title: v.optStr(p.title, 'title', 500),
        instructions: v.optStr(p.instructions, 'instructions', v.MAX_TEXT),
      });
    },
    updateThread: (raw) => {
      const p = v.record(raw);
      return engine.updateThread({
        id: v.id(p.id, 'id'),
        title: v.optStr(p.title, 'title', 500),
        controls: v.optStringMap(p.controls, 'controls'),
        cwd: p.cwd === null || p.cwd === undefined ? null : v.path(p.cwd, 'cwd'),
        archived: v.optBool(p.archived, 'archived'),
        unread: v.optBool(p.unread, 'unread'),
      });
    },
    removeThread: (raw) => engine.removeThread({ id: v.id(v.record(raw).id, 'id') }),
    forkThread: (raw) => engine.forkThread({ id: v.id(v.record(raw).id, 'id') }),
    items: (raw) => {
      const p = v.record(raw);
      return engine.items({
        threadId: v.id(p.threadId, 'threadId'),
        beforeSeq: v.optInt(p.beforeSeq, 'beforeSeq', 1, Number.MAX_SAFE_INTEGER),
        limit: v.int(p.limit, 'limit', 1, 500),
      });
    },
    send: (raw) => {
      const p = v.record(raw);
      const drawn = v.optDrawn(p.drawn);
      return engine.send({
        ...(drawn === undefined ? {} : { drawn }),
        threadId: v.id(p.threadId, 'threadId'),
        text: v.str(p.text, 'text', v.MAX_TEXT),
        attachments: v.attachments(p.attachments ?? []),
        whenBusy: v.oneOf(p.whenBusy ?? 'auto', 'whenBusy', ['auto', 'queue', 'steer'] as const),
      });
    },
    interrupt: (raw) => engine.interrupt({ threadId: v.id(v.record(raw).threadId, 'threadId') }),
    offerSetup: (raw) => engine.offerSetup({ threadId: v.id(v.record(raw).threadId, 'threadId') }),
    answer: (raw) => {
      const p = v.record(raw);
      engine.answer({
        threadId: v.id(p.threadId, 'threadId'),
        requestId: v.id(p.requestId, 'requestId'),
        answer: v.answer(p.answer),
        // A renderer says only which of its own ways it was: the rest are the host's.
        via: p.via === undefined ? 'interface' : v.oneOf(p.via, 'via', ['press', 'key'] as const),
      });
    },
    settleLapsed: (raw) => {
      const p = v.record(raw);
      return engine.settleLapsed({
        threadId: v.id(p.threadId, 'threadId'),
        requestId: v.id(p.requestId, 'requestId'),
        act: v.oneOf(p.act, 'act', ['answer', 'askAgain', 'dismiss'] as const),
        answer: p.answer === null || p.answer === undefined ? null : v.answer(p.answer),
        ...(p.via === undefined ? {} : { via: v.oneOf(p.via, 'via', ['press', 'key'] as const) }),
      });
    },
    editQueued: (raw) => {
      const p = v.record(raw);
      engine.editQueued({
        threadId: v.id(p.threadId, 'threadId'),
        queuedId: v.id(p.queuedId, 'queuedId'),
        text: p.text === null || p.text === undefined ? null : v.str(p.text, 'text', v.MAX_TEXT),
        ...(p.attachments === undefined ? {} : { attachments: v.attachments(p.attachments) }),
      });
    },
    limits: () => engine.limits(),
    generate: (raw) => engine.generate(v.generateRequest(raw)),
    windowFocused: () => engine.windowFocused(),
    refreshLimits: (raw) => {
      const p = raw === undefined || raw === null ? {} : v.record(raw);
      engine.refreshLimits(
        p.providerId === undefined || p.providerId === null
          ? null
          : v.id(p.providerId, 'providerId'),
        p.maxAgeMs === undefined ? FOCUS_REFRESH_MS : v.int(p.maxAgeMs, 'maxAgeMs', 0, 86_400_000),
      );
    },
    sendQueued: (raw) => {
      const p = v.record(raw);
      return engine.sendQueued({
        threadId: v.id(p.threadId, 'threadId'),
        queuedId: v.id(p.queuedId, 'queuedId'),
      });
    },
    toolOutput: (raw) => {
      const p = v.record(raw);
      return engine.toolOutput({
        threadId: v.id(p.threadId, 'threadId'),
        itemId: v.id(p.itemId, 'itemId'),
      });
    },
    commands: (raw) => {
      const p = v.record(raw);
      return engine.commands({
        providerId: v.id(p.providerId, 'providerId'),
        threadId:
          p.threadId === null || p.threadId === undefined ? null : v.id(p.threadId, 'threadId'),
      });
    },
    earlierSessions: (raw) => {
      const p = v.record(raw);
      return engine.earlierSessions({
        providerId: v.id(p.providerId, 'providerId'),
        cwd: v.path(p.cwd, 'cwd'),
      });
    },
  };
}
