import { appendFile } from 'node:fs/promises';
import {
  AGENT_COLORS,
  AGENT_TOOLS,
  type AgentDraft,
  type AgentFolder,
  type AgentPatch,
  type AgentTool,
  type AppGrant,
  type AppTransportDraft,
  type BriefingTime,
  MEMORY_KINDS,
  type MemoryKind,
  ROUTINE_TARGETS,
  type RoutineDraft,
  type RoutinePatch,
  SPENDING_RULES,
  type SpendingRule,
} from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import { POLICY_MODES, type PolicyMode } from '../../shared/browser';
import { type Life, LifeError, parseLife } from '../../shared/routine-life';
import { RpcError } from '../../shared/rpc/errors';
import {
  parseWatchTarget,
  parseWatchTest,
  WATCH_KINDS,
  type WatchKind,
} from '../../shared/watch-kinds';
import { type OsBridge, parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { attachments as attachmentsOf, optDrawn } from '../sessions/engine/validate';
import { checkedAddress, connectWithKey, type KeyTarget } from './app-keys';
import { connectMail, type MailTarget } from './app-mail';
import { connectStore, type StoreGiven, type StoreTarget } from './app-stores';
import { AppError, grantTarget, toolAppsListing } from './apps';
import { ConnectorRegistry, connectFound } from './connectors';
import { AgentsCore, AgentsError } from './core';
import { DraftError, repliesToolset } from './drafts';
import { agentsMigrations } from './migrations';
import { systemTimeZone, upcoming } from './schedule';
import { catalogSite, type ListedSite } from './sites';
import type { Waits } from './supervise';
import {
  agentsTestHooks,
  askWaitTestHook,
  chiefLiveCheck,
  clearProfileTestHook,
  permissionsTestHook,
  pointerTestHook,
  stepsTestHook,
} from './test-hooks';
import { agentsToolset, memoryToolset, personToolset, routinesToolset } from './toolsets';
import { exportAgent, importAgent } from './transfer';
import { readSchedule } from './understand';
import { parseWatchLife } from './watch-life';
import { watchesToolset } from './watch-tools';

type Obj = Record<string, unknown>;

/** A change of an agent that changes nothing yet. */
const NO_CHANGE: AgentPatch = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  providerId: null,
  controls: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
};

function obj(value: unknown, what = 'params'): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('invalid_params', `${what} must be an object`);
  }
  return value as Obj;
}

function str(value: unknown, what: string, limit = 100_000): string {
  if (typeof value !== 'string' || value.length > limit) {
    throw new RpcError('invalid_params', `${what} must be text up to ${limit} characters`);
  }
  return value;
}

function strOrNull(value: unknown, what: string, limit = 100_000): string | null {
  return value === null || value === undefined ? null : str(value, what, limit);
}

function id(value: unknown, what = 'id'): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) {
    throw new RpcError('invalid_params', `${what} must be an id`);
  }
  return value;
}

function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean')
    throw new RpcError('invalid_params', `${what} must be true or false`);
  return value;
}

function boolOrNull(value: unknown, what: string): boolean | null {
  return value === null || value === undefined ? null : bool(value, what);
}

/** A short list of ids (agent ids, or `everyone` in mentions). */
function idList(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || value.length > 10) {
    throw new RpcError('invalid_params', `${what} must be a list of up to 10 ids`);
  }
  return value.map((item, index) => id(item, `${what}[${index}]`));
}

/** A time of day `HH:MM` and a time zone (null: the computer's). */
function briefingTime(value: unknown): BriefingTime {
  const p = obj(value);
  const time = str(p.time, 'time', 5);
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
    throw new RpcError('invalid_params', 'time must be a time of day like 08:30');
  }
  return { time, timeZone: strOrNull(p.timeZone, 'timeZone', 64) };
}

function int(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RpcError('invalid_params', `${what} must be a whole number ${min}–${max}`);
  }
  return value;
}

/** How the person gave an answer in the interface: a press, a key, or not said. */
function viaOf(value: unknown): 'press' | 'key' | 'interface' {
  return value === undefined ? 'interface' : oneOf(value, ['press', 'key'] as const, 'via');
}

function oneOf<T extends string>(value: unknown, options: readonly T[], what: string): T {
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) {
    throw new RpcError('invalid_params', `${what} must be one of ${options.join(', ')}`);
  }
  return value as T;
}

function oneOfOrNull<T extends string>(
  value: unknown,
  options: readonly T[],
  what: string,
): T | null {
  return value === null || value === undefined ? null : oneOf(value, options, what);
}

function stringRecord(value: unknown, what: string): Record<string, string> {
  const record = obj(value ?? {}, what);
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(record)) out[key] = str(item, `${what}.${key}`, 4000);
  return out;
}

function toolsOf(value: unknown): Partial<Record<AgentTool, boolean>> | null {
  if (value === null || value === undefined) return null;
  const record = obj(value, 'tools');
  const out: Partial<Record<AgentTool, boolean>> = {};
  for (const [key, item] of Object.entries(record)) {
    out[oneOf(key, AGENT_TOOLS, 'tool')] = bool(item, `tools.${key}`);
  }
  return out;
}

function foldersOf(value: unknown): AgentFolder[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new RpcError('invalid_params', 'folders must be a list of up to 50 folders');
  }
  return value.map((item) => {
    const folder = obj(item, 'folder');
    return {
      path: str(folder.path, 'folder.path', 1000),
      projectId: strOrNull(folder.projectId, 'folder.projectId', 128),
    };
  });
}

function draftOf(value: unknown): AgentDraft {
  const p = obj(value);
  return {
    name: str(p.name, 'name', 200),
    role: str(p.role ?? '', 'role', 1000),
    color: oneOfOrNull(p.color, AGENT_COLORS, 'color'),
    faceSeed: strOrNull(p.faceSeed, 'faceSeed', 64),
    instructions: str(p.instructions ?? '', 'instructions', 100_000),
    providerId: id(p.providerId, 'providerId'),
    controls: stringRecord(p.controls, 'controls'),
    browserMode: oneOfOrNull<PolicyMode>(p.browserMode, POLICY_MODES, 'browserMode'),
    tools: toolsOf(p.tools),
    folders: p.folders === undefined || p.folders === null ? [] : foldersOf(p.folders),
  };
}

function patchOf(value: unknown): AgentPatch {
  const p = obj(value, 'patch');
  return {
    name: strOrNull(p.name, 'name', 200),
    role: strOrNull(p.role, 'role', 1000),
    color: oneOfOrNull(p.color, AGENT_COLORS, 'color'),
    faceSeed: strOrNull(p.faceSeed, 'faceSeed', 64),
    instructions: strOrNull(p.instructions, 'instructions', 100_000),
    providerId:
      p.providerId === null || p.providerId === undefined ? null : id(p.providerId, 'providerId'),
    controls:
      p.controls === null || p.controls === undefined ? null : stringRecord(p.controls, 'controls'),
    browserMode: oneOfOrNull<PolicyMode>(p.browserMode, POLICY_MODES, 'browserMode'),
    spending: oneOfOrNull<SpendingRule>(p.spending, SPENDING_RULES, 'spending'),
    personSetup: boolOrNull(p.personSetup, 'personSetup'),
    tools: toolsOf(p.tools),
    folders: p.folders === null || p.folders === undefined ? null : foldersOf(p.folders),
    pinned: boolOrNull(p.pinned, 'pinned'),
  };
}

/** A routine's life from the interface: left out stays left out; `null` is "no end". */
function lifeParam(value: unknown): Life | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  try {
    return parseLife(value);
  } catch (error) {
    throw new RpcError('invalid_params', error instanceof LifeError ? error.message : 'life');
  }
}

function routineDraftOf(value: unknown): RoutineDraft {
  const p = obj(value);
  const life = lifeParam(p.life);
  return {
    agentId: id(p.agentId, 'agentId'),
    name: str(p.name, 'name', 200),
    instruction: str(p.instruction, 'instruction', 10_000),
    schedule: obj(p.schedule, 'schedule') as unknown as RoutineDraft['schedule'],
    timeZone: strOrNull(p.timeZone, 'timeZone', 64),
    target: oneOf(p.target ?? 'main', ROUTINE_TARGETS, 'target'),
    ...(p.reason === undefined ? {} : { reason: strOrNull(p.reason, 'reason', 1000) }),
    ...(life === undefined ? {} : { life }),
  };
}

function routinePatchOf(value: unknown): RoutinePatch {
  const p = obj(value, 'patch');
  return {
    name: strOrNull(p.name, 'name', 200),
    instruction: strOrNull(p.instruction, 'instruction', 10_000),
    schedule:
      p.schedule === null || p.schedule === undefined
        ? null
        : (obj(p.schedule, 'schedule') as unknown as RoutinePatch['schedule']),
    timeZone: strOrNull(p.timeZone, 'timeZone', 64),
    target: oneOfOrNull(p.target, ROUTINE_TARGETS, 'target'),
    reason: strOrNull(p.reason, 'reason', 1000),
    life: lifeParam(p.life) ?? null,
  };
}

function transportOf(value: unknown): AppTransportDraft {
  const p = obj(value, 'transport');
  if (p.kind === 'http') {
    return {
      kind: 'http',
      url: str(p.url, 'url', 2000),
      headers: stringRecord(p.headers, 'headers'),
    };
  }
  if (p.kind === 'command') {
    if (!Array.isArray(p.args) || p.args.length > 100) {
      throw new RpcError('invalid_params', 'args must be a list');
    }
    return {
      kind: 'command',
      command: str(p.command, 'command', 1000),
      args: p.args.map((arg, index) => str(arg, `args[${index}]`, 4000)),
      cwd: strOrNull(p.cwd, 'cwd', 1000),
      env: stringRecord(p.env, 'env'),
    };
  }
  throw new RpcError('invalid_params', 'transport.kind must be http or command');
}

function grantOf(value: unknown): AppGrant {
  const p = obj(value, 'grant');
  if (p.kind === 'agent') return { kind: 'agent', agentId: id(p.agentId, 'agentId') };
  if (p.kind === 'thread') return { kind: 'thread', threadId: id(p.threadId, 'threadId') };
  throw new RpcError('invalid_params', 'grant.kind must be agent or thread');
}

/**
 * How a sign-in page is opened: in the person's own browser. Test hook (main
 * never passes `COMPLOT_TEST_*` to a packaged build): with
 * `COMPLOT_TEST_SIGNIN_FILE` the address is written to that file instead, for
 * a test to play the person.
 */
function signInOpener(os: OsBridge | null): ((url: string) => Promise<void>) | null {
  const file = process.env.COMPLOT_TEST_SIGNIN_FILE;
  if (file !== undefined && file !== '') return (url) => appendFile(file, `${url}\n`);
  const open = os?.openUrl;
  return open === undefined ? null : (url) => open(url);
}

/**
 * How long the chief's wakes wait. Test hook (never passed to a packaged
 * build): `COMPLOT_TEST_CHIEF_WAITS`, "<before a wake>,<gathering>" in
 * milliseconds, so a scripted run sees a wake without waiting minutes.
 */
function chiefWaits(): { readonly chiefWaits?: Waits } {
  const raw = process.env.COMPLOT_TEST_CHIEF_WAITS;
  if (raw === undefined || raw === '') return {};
  const [beforeWake, gather] = raw.split(',').map(Number);
  if (!Number.isFinite(beforeWake) || !Number.isFinite(gather)) return {};
  return { chiefWaits: { beforeWake: beforeWake as number, gather: gather as number } };
}

/**
 * How much faster than their pace watches are checked. Test hook (never passed to a packaged
 * build): `COMPLOT_TEST_WATCH_PACE`, a factor from 1 to 20, so a scripted run holds the
 * checks of half an hour in ten minutes.
 */
function watchPace(): { readonly watchPace?: number } {
  const pace = Number(process.env.COMPLOT_TEST_WATCH_PACE ?? '');
  return Number.isFinite(pace) && pace > 1 && pace <= 20 ? { watchPace: pace } : {};
}

/**
 * A listed service's address. Test hook: `COMPLOT_TEST_APP_ADDRESSES`, a JSON
 * object of service id → address, points a listed service at a stand-in.
 */
function serviceAddress(service: string): string {
  const listed = catalogApp(service);
  if (listed === null) throw new RpcError('invalid_params', `No listed service ${service}`);
  const raw = process.env.COMPLOT_TEST_APP_ADDRESSES;
  if (raw !== undefined && raw !== '') {
    try {
      const override = (JSON.parse(raw) as Record<string, unknown>)[service];
      if (typeof override === 'string') return override;
    } catch {}
  }
  return listed.url;
}

/**
 * Where the public registry of connectors is. Test hook: a `registry` entry
 * in `COMPLOT_TEST_APP_ADDRESSES` points it at a stand-in on this computer.
 */
function registryAddress(): { readonly address?: string } {
  const raw = process.env.COMPLOT_TEST_APP_ADDRESSES;
  if (raw === undefined || raw === '') return {};
  try {
    const override = (JSON.parse(raw) as Record<string, unknown>).registry;
    if (typeof override === 'string') return { address: override };
  } catch {}
  return {};
}

/**
 * Where a store's own address is reached. Test hook: a `shopify` entry in
 * `COMPLOT_TEST_APP_ADDRESSES` points every store at a stand-in, under
 * `/store/<domain>`. Otherwise the store's own https address.
 */
function storeOrigin(): ((domain: string) => string) | undefined {
  const raw = process.env.COMPLOT_TEST_APP_ADDRESSES;
  if (raw === undefined || raw === '') return undefined;
  try {
    const override = (JSON.parse(raw) as Record<string, unknown>).shopify;
    if (typeof override === 'string') {
      const base = override.replace(/\/+$/, '');
      return (domain) => `${base}/store/${domain}`;
    }
  } catch {}
  return undefined;
}

/** Which store, and what the person gave for it. */
function storeOfParams(p: Record<string, unknown>): {
  target: StoreTarget;
  given: StoreGiven;
} {
  const target: StoreTarget =
    p.id !== undefined ? { id: id(p.id) } : { service: id(p.service, 'service') };
  const store = str(p.store, 'store', 300);
  const given: StoreGiven =
    p.token !== undefined
      ? { store, token: str(p.token, 'token', 4000) }
      : {
          store,
          clientId: str(p.clientId, 'clientId', 300),
          secret: str(p.secret, 'secret', 4000),
        };
  return { target, given };
}

/** A listed service's address for a key: its own key address when it has one. */
function keyServiceAddress(service: string): string {
  // A stand-in a test points the service at wins; otherwise the key's own address, if it has one.
  const address = serviceAddress(service);
  const listed = catalogApp(service);
  return listed !== null && address === listed.url ? (listed.key?.url ?? address) : address;
}

/** Where a scripted run's calendar is (the `calendar` entry of the same test hook); null in the app. */
function standInCalendar(): string | null {
  const raw = process.env.COMPLOT_TEST_APP_ADDRESSES;
  if (raw === undefined || raw === '') return null;
  try {
    const override = (JSON.parse(raw) as Record<string, unknown>).calendar;
    return typeof override === 'string' ? override : null;
  } catch {
    return null;
  }
}

/** Whom a pasted key is for: a listed service, an address, or an app connected so before. */
function keyTargetOf(p: Record<string, unknown>): KeyTarget {
  if (p.id !== undefined) return { id: id(p.id) };
  if (p.service !== undefined) return { service: id(p.service, 'service') };
  return { name: str(p.name, 'name', 200), url: str(p.url, 'url', 2000) };
}

/**
 * A listed service signed in to on an agent's computer. Test hook (never
 * passed to a packaged build): `COMPLOT_TEST_SITE_ADDRESSES`, a JSON object of
 * service id → its site's addresses, points a listed service at a stand-in.
 */
function listedSite(service: string): ListedSite | null {
  const listed = catalogSite(service);
  if (listed === null) return null;
  const raw = process.env.COMPLOT_TEST_SITE_ADDRESSES;
  if (raw === undefined || raw === '') return listed;
  try {
    const o = (JSON.parse(raw) as Record<string, Record<string, unknown> | undefined>)[service];
    if (o === undefined || o === null || typeof o !== 'object') return listed;
    const texts = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    const signedIn = (o.signedIn ?? {}) as Record<string, unknown>;
    return {
      ...listed,
      url: typeof o.url === 'string' ? o.url : listed.url,
      site: {
        ...listed.site,
        signIn: typeof o.signIn === 'string' ? o.signIn : listed.site.signIn,
        origins: texts(o.origins),
        domains: texts(o.domains),
        signedIn:
          typeof signedIn.host === 'string' && typeof signedIn.path === 'string'
            ? { host: signedIn.host, path: signedIn.path }
            : listed.site.signedIn,
        feed: typeof o.feed === 'string' ? o.feed : listed.site.feed,
      },
    };
  } catch {
    return listed;
  }
}

function quietOf(value: unknown): { from: string; to: string } | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const p = obj(value, 'quiet');
  return { from: str(p.from, 'quiet.from', 5), to: str(p.to, 'quiet.to', 5) };
}

function watchKindOf(value: unknown): WatchKind {
  if (typeof value !== 'string' || !(WATCH_KINDS as readonly string[]).includes(value)) {
    throw new RpcError('invalid_params', `kind must be one of ${WATCH_KINDS.join(', ')}`);
  }
  return value as WatchKind;
}

/** A watch's part that failed its check is a refusal the person reads. */
function checkedWatch<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new AgentsError('agents.invalid', error instanceof Error ? error.message : String(error));
  }
}

function intOrUndefined(
  value: unknown,
  what: string,
  min: number,
  max: number,
): number | undefined {
  return value === undefined || value === null ? undefined : int(value, what, min, max);
}

const limitOf = (value: unknown): number =>
  value === null || value === undefined ? 50 : int(value, 'limit', 1, 200);

/** A reply's or a card's refusal is said in its own words. */
async function drafted<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof DraftError ||
      (error instanceof Error && error.message === 'That card is gone')
    ) {
      throw new RpcError('invalid_params', error.message);
    }
    throw error;
  }
}

/** Domain refusals become RPC errors with their code; anything else stays internal. */
async function guard<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AgentsError) throw new RpcError(error.code as never, error.message);
    if (error instanceof AppError) throw new RpcError('agents.app' as never, error.message);
    throw error;
  }
}

/**
 * The agents domain: persistent named agents with their own workspace,
 * memory, browser profile, routines and connected apps. Conversations are
 * session threads with scope `agent`; this domain contributes each one's
 * instructions and tools when its session starts.
 */
export default defineDomain('agents', {
  migrations: agentsMigrations,
  async setup(ctx) {
    const os = parentPortBridge();
    const settings = ctx.settings;
    // An agent is limited by the account its tool runs on: an added account's own usage. The
    // accounts domain is reached after setup, and its changes refresh every agent's state.
    const accounts = ctx.service('accounts');
    let offAccounts: (() => void) | null = null;
    const accountLimits = (providerId: string) => {
      try {
        offAccounts ??= accounts.onInUseChanged?.(() => core.accountChanged()) ?? (() => undefined);
        return accounts.limitsInUse?.(providerId);
      } catch {
        return undefined;
      }
    };
    const core = new AgentsCore({
      accountLimits,
      db: ctx.db,
      dataDir: ctx.dataDir,
      log: ctx.log,
      sessions: ctx.service('sessions'),
      tools: ctx.service('tools'),
      afterLaunch: (task) => ctx.afterLaunch(task, 1500),
      browser: () => ctx.service('browser'),
      notify: () => ctx.service('notify'),
      settings: {
        catchUp: () => settings.get('agents.catchUpMissed'),
        depth: () => settings.get('agents.messageDepth'),
        perHour: () => settings.get('agents.messagesPerHour'),
        replyMinutes: () => settings.get('agents.replyMinutes'),
        memoryBudget: () => settings.get('agents.memoryBudget'),
        delegationsPerAgent: () => settings.get('agents.delegationsPerAgent'),
        checkIns: () => settings.get('agents.checkIns'),
        checkInMinutes: () => settings.get('agents.checkInMinutes'),
        chiefCreates: () => settings.get('agents.chiefCreates'),
        newAgentsPerDay: () => settings.get('agents.newAgentsPerDay'),
        teamSize: () => settings.get('agents.teamSize'),
        language: () => settings.get('general.language'),
        speaksFirst: () => settings.get('presence.speaksFirst'),
        dailyTip: () => settings.get('presence.dailyTip'),
      },
      // What the chief says first reads the person's projects and their changes (Code's own reads).
      code: () => ({
        projects: async () =>
          (await ctx.service('projects').list()).map((project) => ({
            id: project.id,
            name: project.name,
            path: project.path,
            lastOpenedAt: project.lastOpenedAt,
            exists: project.exists,
          })),
        changes: async (folder) => {
          const status = await ctx.service('git').status(folder);
          return { files: status.files.length, ahead: status.ahead };
        },
      }),
      emit: (event, payload) => ctx.emit(event, payload),
      box: os,
      trash: os === null ? null : (path) => os.trash(path),
      openUrl: signInOpener(os),
      ...chiefWaits(),
      ...watchPace(),
      site: listedSite,
      ...(storeOrigin() === undefined ? {} : { storeOrigin: storeOrigin() }),
    });
    const tools = ctx.service('tools');
    const sessions = ctx.service('sessions');
    const host = core.toolHost();
    const offToolsets = [
      tools.register(memoryToolset(host)),
      tools.register(personToolset(host)),
      tools.register(routinesToolset(host)),
      tools.register(agentsToolset(host)),
      tools.register(
        repliesToolset({
          prepareReply: (agentId, threadId, input, signal) =>
            core.drafts.prepare(agentId, threadId, input, signal),
        }),
      ),
      tools.register(watchesToolset(core.watchTools())),
    ];
    const offContributor = sessions.addContributor((thread) => core.contribute(thread));
    // Every agent's workspace is a files root: the interface lists, reads, reveals
    // and opens what is inside it; paths outside stay refused by the files service.
    const offRoots = ctx
      .service('files')
      .addRootSource(() => core.list().map((agent) => agent.workspace));
    ctx.provide('agents', {
      list: () => core.list(),
      get: (agentId) => core.get(agentId),
      workspaces: () => new Map(core.list().map((agent) => [agent.id, agent.workspace])),
      status: (agentId) => core.status.get(agentId),
      roomOfThread: (threadId) => core.roomStore.roomOfThread(threadId)?.roomId ?? null,
      chiefOfThread: (threadId) => core.chiefOfThread(threadId),
      heard: (presence) => {
        void core.greeter.heard(presence);
      },
      spokeFirst: (threadId) => core.greeter.spokeFirst(threadId),
      subscribe: (listener) => core.subscribe(listener),
      plans: {
        team: core.teamPort(),
        addTools: (source) => core.addTools(source),
        toolsChanged: (agentId) => core.toolsChanged(agentId),
        addAttention: (source) => core.addAttention(source),
        attentionMoved: () => core.attentionMoved(),
        onToolsChange: (hear) => core.onToolsChange(hear),
        setLines: (lines) => core.setPlanLines(lines),
        access: (agent) => core.accessOf(agent),
        createChief: (input) => core.createPrimary(input),
        create: (draft) => core.create(draft),
        grantApp: (appId, agentId) => {
          const grant = { kind: 'agent', agentId } as const;
          core.apps.grant(appId, grant, true, Date.now());
          core.appGrantChanged(grantTarget(grant));
          ctx.emit('appsChanged', core.apps.list());
        },
        apps: () => core.apps.list(),
      },
      watchStopped: (id) => {
        const watch = core.watches.get(id);
        return watch === null || watch.ended !== null ? null : (watch.stopped?.at ?? null);
      },
    });
    askWaitTestHook(core);
    await core.start();
    void agentsTestHooks(core, sessions, ctx.log);
    void chiefLiveCheck(core, sessions, ctx.log);
    void clearProfileTestHook(core, tools, ctx.log);
    void stepsTestHook(core, sessions, ctx.log);
    void permissionsTestHook(core, sessions, ctx.log);
    void pointerTestHook(core, sessions, ctx.log);
    // What the states say in words follows the person's language.
    const offLanguage = settings.subscribe((change) => {
      if (change.key === 'general.language') core.languageChanged();
      if (change.key === 'agents.chiefCreates') core.chiefCreatesChanged();
    });
    ctx.onShutdown(() => {
      offLanguage();
      offAccounts?.();
      offContributor();
      offRoots();
      for (const off of offToolsets) off();
      core.stop();
    });

    const appsChanged = () => ctx.emit('appsChanged', core.apps.list());
    const registry = new ConnectorRegistry({ now: Date.now, ...registryAddress() });

    return {
      taskAgain: (params) => {
        const p = obj(params);
        return guard(() =>
          core.taskAgain(id(p.id), p.to === null || p.to === undefined ? null : id(p.to, 'to')),
        );
      },
      list: () => core.list(),
      get: (params) => core.get(id(obj(params).id)),
      create: (params) => guard(() => core.create(draftOf(params))),
      update: (params) => {
        const p = obj(params);
        return guard(() => core.update(id(p.id), patchOf(p.patch)));
      },
      reorder: (params) => {
        const ids = obj(params).ids;
        if (!Array.isArray(ids) || ids.length > 1000) {
          throw new RpcError('invalid_params', 'ids must be a list of agent ids');
        }
        return core.reorder(ids.map((value) => id(value)));
      },
      duplicate: (params) => guard(() => core.duplicate(id(obj(params).id))),
      remove: (params) => {
        const p = obj(params);
        return guard(() =>
          core.remove(
            id(p.id),
            oneOf(p.workspace, ['keep', 'trash'] as const, 'workspace'),
            bool(p.clearBrowser, 'clearBrowser'),
          ),
        );
      },
      pause: (params) => guard(() => core.pause(id(obj(params).id))),
      resume: (params) => guard(() => core.resume(id(obj(params).id))),
      exportAgent: (params) => {
        const p = obj(params);
        return guard(() =>
          exportAgent(core, core.require(id(p.id)), {
            memories: bool(p.memories, 'memories'),
            routines: bool(p.routines, 'routines'),
            files: bool(p.files, 'files'),
          }),
        );
      },
      importAgent: (params) =>
        guard(() => importAgent(core, str(obj(params).content, 'content', 64 * 1024 * 1024))),
      statuses: () => core.statuses(),

      conversations: (params) => {
        const p = obj(params);
        return guard(() => core.conversations(id(p.agentId), bool(p.archived, 'archived')));
      },
      newConversation: (params) => {
        const p = obj(params);
        return guard(() =>
          core.newConversation(
            id(p.agentId),
            strOrNull(p.title, 'title', 200),
            bool(p.main, 'main'),
          ),
        );
      },
      archiveConversation: (params) => {
        const p = obj(params);
        return guard(() => core.archiveConversation(id(p.threadId), bool(p.archived, 'archived')));
      },
      send: (params) => {
        const p = obj(params);
        return guard(() =>
          core.send(
            id(p.agentId),
            p.threadId === null || p.threadId === undefined ? null : id(p.threadId),
            str(p.text, 'text', 200_000),
            oneOf(p.whenBusy ?? 'auto', ['auto', 'queue', 'steer'] as const, 'whenBusy'),
            // Checked as a Code thread's are: the same pictures and files, the same limits.
            attachmentsOf(p.attachments ?? []),
            optDrawn(p.drawn),
          ),
        );
      },
      greet: (params) => guard(() => core.greet(id(obj(params).agentId))),
      instructions: (params) =>
        guard(async () => {
          const agent = core.require(id(obj(params).agentId));
          return { text: core.instructionsOf(agent, null, await core.levelOf(agent)) };
        }),

      memories: (params) => {
        const p = obj(params);
        const agentId = id(p.agentId);
        return core.memories.list(
          agentId,
          strOrNull(p.query, 'query', 500),
          int(p.limit ?? 50, 'limit', 1, 500),
          int(p.offset ?? 0, 'offset', 0, 1_000_000),
        );
      },
      addMemory: (params) => {
        const p = obj(params);
        return guard(() =>
          core.addMemory(
            id(p.agentId),
            str(p.text, 'text', 2000),
            oneOf<MemoryKind>(p.kind ?? 'fact', MEMORY_KINDS, 'kind'),
          ),
        );
      },
      updateMemory: (params) => {
        const p = obj(params);
        return guard(() =>
          core.updateMemory(
            id(p.id),
            strOrNull(p.text, 'text', 2000),
            oneOfOrNull<MemoryKind>(p.kind, MEMORY_KINDS, 'kind'),
          ),
        );
      },
      removeMemory: (params) => core.removeMemory(id(obj(params).id)),
      undoRemember: (params) => core.undoRemember(id(obj(params).id)),

      questions: (params) => {
        const agentId = obj(params).agentId;
        return core.questions.list(agentId === null || agentId === undefined ? null : id(agentId));
      },
      question: (params) => core.questions.get(id(obj(params).id)),
      answerQuestion: (params) => {
        const p = obj(params);
        return guard(() =>
          core.questions.answer(id(p.id), str(p.answer, 'answer', 20_000), null, viaOf(p.via)),
        );
      },
      dismissQuestion: (params) => guard(() => core.questions.dismiss(id(obj(params).id))),
      answerAsk: (params) => {
        const p = obj(params);
        const note = p.note === null || p.note === undefined ? null : str(p.note, 'note', 2000);
        return guard(() =>
          core.questions.answerApproval(
            id(p.id),
            str(p.choiceId, 'choiceId', 64),
            note,
            viaOf(p.via),
          ),
        );
      },
      messages: (params) => {
        const p = obj(params);
        return core.messages.list(id(p.agentId), int(p.limit ?? 50, 'limit', 1, 500));
      },

      routines: (params) => {
        const agentId = obj(params ?? {}).agentId;
        return core.routineList(agentId === null || agentId === undefined ? null : id(agentId));
      },
      createRoutine: (params) => guard(() => core.createRoutine(routineDraftOf(params))),
      updateRoutine: (params) => {
        const p = obj(params);
        return guard(() => core.updateRoutine(id(p.id), routinePatchOf(p.patch)));
      },
      removeRoutine: (params) => core.removeRoutine(id(obj(params).id)),
      setRoutineActive: (params) => {
        const p = obj(params);
        return guard(() => core.setRoutineActive(id(p.id), bool(p.active, 'active')));
      },
      runRoutine: (params) => guard(() => core.runRoutine(id(obj(params).id))),
      runs: (params) => {
        const p = obj(params);
        return core.routines.runs(id(p.routineId), int(p.limit ?? 50, 'limit', 1, 200));
      },
      previewSchedule: (params) => {
        const p = obj(params);
        return guard(() => {
          const zone = strOrNull(p.timeZone, 'timeZone', 64);
          const probe = core.previewProbe(obj(p.schedule, 'schedule'), zone);
          const now = Date.now();
          const routineId = strOrNull(p.routineId ?? null, 'routineId', 128);
          return {
            times: upcoming(
              probe.schedule,
              probe.timeZone,
              now,
              core.anchorOf(routineId, probe) ?? now,
              int(p.count ?? 5, 'count', 1, 50),
            ),
            timeZone: probe.timeZone,
          };
        });
      },
      scheduler: () => core.schedulerStatus(),
      endRoutine: (params) => {
        const p = obj(params);
        return guard(() => core.endRoutine(id(p.id), strOrNull(p.reason, 'reason', 1000)));
      },
      answerLife: (params) => {
        const p = obj(params);
        const kind = oneOf(p.kind, ['routine', 'watch'] as const, 'kind');
        const which = id(p.id);
        const noticeId = str(p.noticeId, 'noticeId', 128);
        const answer = oneOf(p.answer, ['keep', 'end'] as const, 'answer');
        return guard(() =>
          kind === 'watch'
            ? core.watchDuties.answerLife(which, noticeId, answer)
            : core.answerLife(which, noticeId, answer),
        );
      },
      schedule: (params) => {
        const p = obj(params);
        const from = p.from;
        if (typeof from !== 'number' || !Number.isFinite(from)) {
          throw new RpcError('invalid_params', 'from must be a time');
        }
        return core.scheduleView(from, int(p.days ?? 7, 'days', 1, 42));
      },
      readSchedule: (params) => {
        const p = obj(params);
        return readSchedule(
          str(p.text, 'text', 2000),
          oneOfOrNull(p.language, ['en', 'es'] as const, 'language'),
          Date.now(),
          systemTimeZone(),
        );
      },

      apps: () => core.apps.list(),
      addApp: (params) => {
        const p = obj(params);
        return guard(async () => {
          const app = await core.apps.add(
            str(p.name, 'name', 200),
            transportOf(p.transport),
            Date.now(),
          );
          appsChanged();
          return app;
        });
      },
      updateApp: (params) => {
        const p = obj(params);
        return guard(async () => {
          const app = await core.apps.update(
            id(p.id),
            strOrNull(p.name, 'name', 200),
            p.transport === null || p.transport === undefined ? null : transportOf(p.transport),
            Date.now(),
          );
          for (const grant of app.grants) core.appGrantChanged(grantTarget(grant));
          appsChanged();
          return app;
        });
      },
      removeApp: (params) =>
        guard(async () => {
          await core.removeApp(id(obj(params).id));
          appsChanged();
        }),
      testApp: (params) =>
        guard(async () => {
          const result = await core.apps.test(id(obj(params).id), Date.now, async (app, signal) =>
            // A person's Test asks the service again, never the list kept from before, and ends
            // at the test's own limit (answered before the window stops waiting for it).
            (await core.accounts.tools(app, signal, true)).map((tool) => tool.name),
          );
          appsChanged();
          return result;
        }),
      connectApp: (params) =>
        guard(() => {
          const service = id(obj(params).service, 'service');
          return core.connectService(service, serviceAddress(service));
        }),
      connectOwnApp: (params) => {
        const p = obj(params);
        return guard(() => {
          const service = id(p.service, 'service');
          const listed = catalogApp(service);
          const address =
            serviceAddress(service) === listed?.url
              ? (listed.ownApp?.url ?? listed.url)
              : serviceAddress(service);
          return core.connectOwnApp(
            service,
            address,
            str(p.clientId, 'clientId', 500).trim(),
            p.secret === null || p.secret === undefined
              ? null
              : str(p.secret, 'secret', 4000).trim(),
          );
        });
      },
      reconnectApp: (params) => guard(() => core.reconnectApp(id(obj(params).id))),
      connectAppKey: (params) => {
        const p = obj(params);
        return guard(async () => {
          const result = await connectWithKey(
            {
              apps: core.apps,
              accounts: core.accounts,
              now: Date.now,
              address: keyServiceAddress,
              calendar: standInCalendar(),
            },
            keyTargetOf(p),
            str(p.key, 'key', 4000),
            AbortSignal.timeout(30_000),
          );
          appsChanged();
          return result;
        });
      },
      findConnectors: (params) => {
        const words = str(obj(params).words, 'words', 200);
        return guard(async () => {
          try {
            return {
              found: await registry.find(words, AbortSignal.timeout(20_000)),
              failed: false,
            };
          } catch (error) {
            ctx.log.warn('the connector registry was not read', { error });
            return { found: [], failed: true };
          }
        });
      },
      connectFound: (params) => {
        const p = obj(params);
        return guard(async () => {
          const result = await connectFound(
            { registry, apps: core.apps, accounts: core.accounts, now: Date.now },
            str(p.id, 'id', 300),
            p.key === null || p.key === undefined ? null : str(p.key, 'key', 4000),
            p.confirmed === true,
            AbortSignal.timeout(30_000),
          );
          appsChanged();
          return result;
        });
      },
      connectStore: (params) => {
        const p = obj(params);
        return guard(async () => {
          const { target, given } = storeOfParams(p);
          const result = await connectStore(
            { apps: core.apps, accounts: core.accounts, now: Date.now },
            target,
            given,
            AbortSignal.timeout(30_000),
          );
          appsChanged();
          return result;
        });
      },
      connectMail: (params) => {
        const p = obj(params);
        return guard(async () => {
          const target: MailTarget =
            p.id !== undefined ? { id: id(p.id) } : { service: id(p.service, 'service') };
          const result = await connectMail(
            { apps: core.apps, accounts: core.accounts, now: Date.now },
            target,
            { address: str(p.address, 'address', 300), password: str(p.password, 'password', 300) },
            AbortSignal.timeout(30_000),
          );
          appsChanged();
          return result;
        });
      },
      connectAddress: (params) => {
        const p = obj(params);
        return guard(() =>
          core.connectAddress(str(p.name, 'name', 200), checkedAddress(str(p.url, 'url', 2000))),
        );
      },
      cancelSignIn: (params) => guard(() => core.cancelSignIn(id(obj(params).id))),
      signInSite: (params) => {
        const p = obj(params);
        return guard(() => {
          if (p.id !== undefined) return core.sites.again(id(p.id));
          // Only an agent that exists has a computer to sign in on.
          const agent = core.require(id(p.agentId, 'agentId'));
          return core.sites.begin(agent.id, id(p.service, 'service'));
        });
      },
      finishSiteSignIn: (params) => {
        const p = obj(params);
        return guard(() => core.sites.finish(id(p.tabId, 'tabId'), bool(p.signedIn, 'signedIn')));
      },
      signOutSite: (params) => guard(() => core.sites.signOut(id(obj(params).id))),

      watches: (params) => {
        const agentId = obj(params).agentId;
        return core.watchList(agentId === null || agentId === undefined ? null : id(agentId));
      },
      createWatch: (params) => {
        const p = obj(params);
        return guard(() => {
          const quiet = quietOf(p.quiet);
          const every = intOrUndefined(p.everyMinutes, 'everyMinutes', 1, 1440);
          const seconds = intOrUndefined(p.everySeconds, 'everySeconds', 1, 86400);
          // null: no limit (the default); a number: at most that many wakes an hour.
          const perHour =
            p.perHour === null ? null : intOrUndefined(p.perHour, 'perHour', 1, 1_000_000);
          const kind = p.kind === undefined || p.kind === null ? 'app' : watchKindOf(p.kind);
          const target = checkedWatch(() => parseWatchTarget(p.target));
          return core.createWatch({
            agentId: id(p.agentId, 'agentId'),
            kind,
            appId: p.appId === undefined || p.appId === null ? null : id(p.appId, 'appId'),
            instruction: str(p.instruction, 'instruction', 2000),
            ...(p.name === undefined || p.name === null ? {} : { name: str(p.name, 'name', 80) }),
            ...(target === null ? {} : { target }),
            ...(p.test === undefined ? {} : { test: checkedWatch(() => parseWatchTest(p.test)) }),
            ...(quiet === undefined ? {} : { quiet }),
            ...(every === undefined ? {} : { everyMinutes: every }),
            ...(seconds === undefined ? {} : { everySeconds: seconds }),
            ...(perHour === undefined ? {} : { perHour }),
            ...(p.actsFreely === undefined ? {} : { actsFreely: bool(p.actsFreely, 'actsFreely') }),
            ...(p.reason === undefined ? {} : { reason: strOrNull(p.reason, 'reason', 600) }),
            ...(p.life === undefined ? {} : { life: checkedWatch(() => parseWatchLife(p.life)) }),
          });
        });
      },
      updateWatch: (params) => {
        const p = obj(params);
        const patch = obj(p.patch, 'patch');
        return guard(() => {
          const quiet = quietOf(patch.quiet);
          const every = intOrUndefined(patch.everyMinutes, 'everyMinutes', 1, 1440);
          const seconds = intOrUndefined(patch.everySeconds, 'everySeconds', 1, 86400);
          const perHour =
            patch.perHour === null ? null : intOrUndefined(patch.perHour, 'perHour', 1, 1_000_000);
          return core.updateWatch(id(p.id), {
            ...(patch.name === undefined ? {} : { name: str(patch.name, 'name', 80) }),
            ...(patch.instruction === undefined
              ? {}
              : { instruction: str(patch.instruction, 'instruction', 2000) }),
            ...(patch.test === undefined
              ? {}
              : { test: checkedWatch(() => parseWatchTest(patch.test)) }),
            ...(quiet === undefined ? {} : { quiet }),
            ...(every === undefined ? {} : { everyMinutes: every }),
            ...(seconds === undefined ? {} : { everySeconds: seconds }),
            ...(perHour === undefined ? {} : { perHour }),
            ...(patch.actsFreely === undefined
              ? {}
              : { actsFreely: bool(patch.actsFreely, 'actsFreely') }),
            ...(patch.reason === undefined
              ? {}
              : { reason: strOrNull(patch.reason, 'reason', 600) }),
            ...(patch.life === undefined
              ? {}
              : { life: checkedWatch(() => parseWatchLife(patch.life)) }),
            ...(patch.url === undefined
              ? {}
              : {
                  url: checkedWatch(
                    () =>
                      (parseWatchTarget({ kind: 'address', url: patch.url }) as { url: string })
                        .url,
                  ),
                }),
          });
        });
      },
      removeWatch: (params) => guard(() => core.removeWatch(id(obj(params).id))),
      setWatchActive: (params) => {
        const p = obj(params);
        return guard(() => core.setWatchActive(id(p.id), bool(p.active, 'active')));
      },
      openWatchPage: (params) => guard(() => core.watchDuties.openPage(id(obj(params).id))),
      power: (params, peer) => {
        if (peer.kind !== 'main' && peer.kind !== 'test') {
          throw new RpcError('invalid_params', 'Only the app says the system sleeps or wakes');
        }
        const state = obj(params).state;
        if (state !== 'suspend' && state !== 'resume') {
          throw new RpcError('invalid_params', 'state must be suspend or resume');
        }
        if (state === 'suspend') core.watchRunner.suspend();
        else core.watchRunner.resume();
      },
      readAddress: (params) => {
        const p = obj(params);
        const url = checkedWatch(
          () => (parseWatchTarget({ kind: 'address', url: p.url }) as { url: string }).url,
        );
        return guard(() => core.watchDuties.readAddress(id(p.agentId, 'agentId'), url));
      },
      watchLooks: (params) => {
        const p = obj(params);
        return core.watchLooks(id(p.watchId, 'watchId'), int(p.limit ?? 20, 'limit', 1, 100));
      },
      grantApp: (params) => {
        const p = obj(params);
        return guard(async () => {
          const grant = grantOf(p.grant);
          const granted = bool(p.granted, 'granted');
          const agent = grant.kind === 'agent' ? core.require(grant.agentId) : null;
          const app = core.apps.grant(id(p.id), grant, granted, Date.now());
          // An app switched on for an agent that used none before: from now on it uses its apps.
          if (granted && agent !== null && !agent.tools.apps) {
            await core.update(agent.id, { ...NO_CHANGE, tools: { apps: true } });
          }
          core.appGrantChanged(grantTarget(grant));
          appsChanged();
          return app;
        });
      },
      toolApps: (params) =>
        guard(async () =>
          toolAppsListing(await core.provider(id(obj(params).providerId, 'providerId'))),
        ),

      setPrimary: (params) => {
        const value = obj(params).id;
        return guard(() => core.setPrimary(value === null ? null : id(value)));
      },
      createPrimary: (params) => {
        const p = obj(params);
        return guard(() =>
          core.createPrimary({
            providerId: id(p.providerId, 'providerId'),
            controls: stringRecord(p.controls, 'controls'),
            name: strOrNull(p.name, 'name', 200),
            briefing:
              p.briefing === null || p.briefing === undefined ? null : briefingTime(p.briefing),
          }),
        );
      },
      briefingPreset: (params) => guard(() => core.briefingPreset(briefingTime(params))),
      briefNow: () => guard(() => core.briefNow()),
      attention: () => core.attention(),
      rooms: () => core.rooms(),
      createRoom: (params) => {
        const p = obj(params);
        return guard(() =>
          core.createRoom({
            name: str(p.name, 'name', 200),
            memberIds: idList(p.memberIds, 'memberIds'),
            hostId: p.hostId === null || p.hostId === undefined ? null : id(p.hostId, 'hostId'),
          }),
        );
      },
      updateRoom: (params) => {
        const p = obj(params);
        const patch = obj(p.patch);
        return guard(() =>
          core.updateRoom(id(p.id), {
            name: strOrNull(patch.name, 'name', 200),
            memberIds:
              patch.memberIds === null || patch.memberIds === undefined
                ? null
                : idList(patch.memberIds, 'memberIds'),
            hostId:
              patch.hostId === null || patch.hostId === undefined
                ? null
                : id(patch.hostId, 'hostId'),
          }),
        );
      },
      removeRoom: (params) => core.removeRoom(id(obj(params).id)),
      roomMessages: (params) => {
        const p = obj(params);
        return guard(() =>
          core.roomMessages(
            id(p.roomId, 'roomId'),
            p.limit === null || p.limit === undefined ? null : int(p.limit, 'limit', 1, 200),
            p.before === null || p.before === undefined
              ? null
              : int(p.before, 'before', 1, Number.MAX_SAFE_INTEGER),
          ),
        );
      },
      postToRoom: (params) => {
        const p = obj(params);
        return guard(() =>
          core.postToRoom(
            id(p.roomId, 'roomId'),
            str(p.text, 'text', 8000),
            idList(p.mentions, 'mentions'),
            p.replyTo === null || p.replyTo === undefined ? null : id(p.replyTo, 'replyTo'),
            attachmentsOf(p.attachments ?? []),
          ),
        );
      },
      checkIns: (params) => {
        const limit = obj(params ?? {}).limit;
        return core.listCheckIns(
          limit === null || limit === undefined ? null : int(limit, 'limit', 1, 200),
        );
      },
      briefings: (params) => {
        const limit = obj(params ?? {}).limit;
        return core.listBriefings(
          limit === null || limit === undefined ? null : int(limit, 'limit', 1, 200),
        );
      },
      delegations: (params) => {
        const agentId = obj(params ?? {}).agentId;
        return core.listDelegations(agentId === null || agentId === undefined ? null : id(agentId));
      },
      proposals: (params) => {
        const agentId = obj(params ?? {}).agentId;
        return core.listProposals(agentId === null || agentId === undefined ? null : id(agentId));
      },
      acceptProposal: (params) => {
        const p = obj(params);
        let picks: number[] | null = null;
        if (p.picks !== null && p.picks !== undefined) {
          if (!Array.isArray(p.picks) || p.picks.length > 5) {
            throw new RpcError('invalid_params', 'picks must be a list of up to 5 indexes');
          }
          picks = p.picks.map((value, index) => int(value, `picks[${index}]`, 0, 4));
        }
        return guard(() => core.acceptProposal(id(p.id), picks));
      },
      dismissProposal: (params) => guard(() => core.dismissProposal(id(obj(params).id))),

      // The chief speaks first: its greetings, the replies prepared for mails, the cards.
      greetings: (params) => core.greeter.greetings.list(limitOf(obj(params).limit)),
      drafts: (params) => core.drafts.list(limitOf(obj(params).limit)),
      editDraft: (params) => {
        const p = obj(params);
        return drafted(() =>
          core.drafts.edit(id(p.id), {
            to: str(p.to, 'to', 500),
            subject: str(p.subject, 'subject', 300),
            body: str(p.body, 'body', 20_000),
          }),
        );
      },
      sendDraft: (params) =>
        drafted(() => core.drafts.send(id(obj(params).id), AbortSignal.timeout(60_000))),
      nudges: (params) => core.greeter.nudges.list(limitOf(obj(params).limit)),
      answerNudge: (params) => {
        const p = obj(params);
        return drafted(() =>
          core.greeter.answer(id(p.id), oneOf(p.answer, ['accept', 'later'] as const, 'answer')),
        );
      },
      presenceTest: async (params) => {
        // Never in a packaged build: main does not forward COMPLOT_TEST_* there.
        if (process.env.COMPLOT_TEST_PRESENCE === undefined) {
          throw new RpcError('invalid_params', 'Not available');
        }
        const p = obj(params);
        if (p.prepare !== undefined) {
          const reply = obj(p.prepare);
          const chief = core.primary();
          if (chief === null || chief.mainThreadId === null) {
            throw new RpcError('invalid_params', 'No chief of staff with a conversation');
          }
          await core.drafts.prepare(
            chief.id,
            chief.mainThreadId,
            {
              app: str(reply.app, 'app', 200),
              to: str(reply.to, 'to', 500),
              subject: str(reply.subject, 'subject', 500),
              body: str(reply.body, 'body', 20_000),
              about: reply.about === null ? null : str(reply.about, 'about', 500),
              replyTo: null,
              source:
                reply.source === undefined || reply.source === null
                  ? null
                  : str(reply.source, 'source', 200),
            },
            AbortSignal.timeout(30_000),
          );
        }
        await core.greeter.jump(int(p.shiftMs, 'shiftMs', 0, 30 * 24 * 3_600_000));
        const last = core.greeter.last;
        const decision = last?.decision;
        return {
          decision:
            decision === undefined
              ? 'none'
              : decision.kind === 'quiet'
                ? `quiet:${decision.reason}`
                : decision.kind === 'hold'
                  ? `hold:${decision.hold}`
                  : `greet:${decision.greeting}`,
          gatherMs: last?.gatherMs ?? 0,
        };
      },
    };
  },
});
