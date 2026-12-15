/**
 * Accounts: signing in to the coding tools from the app (`signins.ts`, each tool's command in
 * `plans.ts`, run by `runner.ts`), the person's own names for their accounts (`labels.ts`), and
 * the accounts they add to a tool that can keep more than one (`homes.ts`): each in a home of its
 * own, which the tool is started in for that account's conversations. The app signs in to
 * nothing by itself, reads no stored sign-in and writes nothing into a tool's own home: the
 * tool's own command does all of it, and who is in is asked of the tool afterwards.
 */
import { type AccountHome, canAddAccount, OWN_HOME, type SignIn } from '../../shared/accounts';
import { RpcError } from '../../shared/rpc/errors';
import type { Thread } from '../../shared/sessions';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { HomeStore } from './homes';
import { accountsMigrations, LabelStore } from './labels';
import {
  homeEnvironment,
  homeSignInPlan,
  homeSignOut,
  runsInHome,
  type SignInPlan,
  signInPlan,
} from './plans';
import { startSignIn } from './runner';
import { SignInError, SignIns } from './signins';
import { accountsHostStrings } from './strings';
import { signInStandInsOf, standInSignIn } from './test-hooks';

export { accountsMigrations };

/** How long an added account's sign-out may take before it is stopped. */
const SIGN_OUT_LIMIT_MS = 60_000;
/** After a turn in an added account, its usage is asked again when older than this. */
const USAGE_AFTER_TURN_MS = 60_000;
/** The window asks again for figures older than this when it names no age. */
const USAGE_DEFAULT_AGE_MS = 60_000;
/** The longest age the window may name: it can ask no more often than at once, no less than daily. */
const USAGE_MAX_AGE_MS = 24 * 60 * 60_000;

function text(params: unknown, name: string, max = 4096): string {
  const value = (params as Record<string, unknown> | undefined)?.[name];
  if (typeof value !== 'string' || value.length > max) {
    throw new RpcError('invalid_params', `${name} is needed`);
  }
  return value;
}

function id(params: unknown, name: string): string {
  const value = text(params, name, 64);
  if (value === '') throw new RpcError('invalid_params', `${name} is needed`);
  return value;
}

function providerIdOf(params: unknown): string {
  return id(params, 'providerId');
}

/** The home a sign-in call names; the tool's own when it names none. */
function homeIdOf(params: unknown): string {
  const value = (params as Record<string, unknown> | undefined)?.homeId;
  if (value === undefined || value === null) return OWN_HOME;
  return id(params, 'homeId');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default defineDomain('accounts', {
  migrations: accountsMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const labels = new LabelStore(ctx.db);
    const homes = new HomeStore(ctx.db, ctx.dataDir);
    const standIns = signInStandInsOf(process.env.COMPLOT_TEST_SIGN_IN, ctx.log);
    const words = () => accountsHostStrings[ctx.settings.get('general.language')];

    const statusOf = async (providerId: string) =>
      (await sessions.providers()).find((provider) => provider.id === providerId) ?? null;

    const emitHomes = () => ctx.emit('homesChanged', homes.list());
    const emitThreads = () => ctx.emit('threadHomesChanged', homes.threadHomes());

    /** A live home of this tool, or a refusal. */
    const liveHome = (providerId: string, homeId: string): string => {
      const folder = homes.folderOf(homeId);
      if (folder === null || homes.providerOf(homeId) !== providerId) {
        throw new RpcError('accounts.noHome', 'That account is not there any more');
      }
      return folder;
    };

    const planOf = async (providerId: string, homeId: string): Promise<SignInPlan | null> => {
      const folder = homeId === OWN_HOME ? null : homes.folderOf(homeId);
      if (homeId !== OWN_HOME && folder === null) return null;
      const home = folder === null ? {} : (homeEnvironment(providerId, folder) ?? null);
      if (home === null) return null;
      const standIn = standIns?.tools[providerId];
      if (standIns !== null && standIn !== undefined) {
        const plan = standInSignIn(providerId, standIn, standIns);
        return { ...plan, env: { ...plan.env, ...home } };
      }
      const status = await statusOf(providerId);
      if (status === null) return null;
      return folder === null ? signInPlan(status) : homeSignInPlan(status, folder);
    };

    /** The tool's own sign-out in an added account's home. */
    const signOutOf = async (providerId: string, folder: string) => {
      const home = homeEnvironment(providerId, folder);
      if (home === null) return null;
      const standIn = standIns?.tools[providerId];
      if (standIns !== null && standIn !== undefined) {
        return {
          launch: {
            file: process.execPath,
            args: [standIn.script, 'logout', ...standIn.args.slice(1)],
          },
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...home } as Record<string, string>,
        };
      }
      const status = await statusOf(providerId);
      return status === null ? null : homeSignOut(status, folder);
    };

    /**
     * Asks the tool for an added account's plan usage, in that account's home: never a turn, and
     * never the tool's own account's figure. Held in memory, like who is signed in.
     */
    const usageReads = new Map<string, Promise<void>>();
    const readUsage = (homeId: string): Promise<void> => {
      const running = usageReads.get(homeId);
      if (running !== undefined) return running;
      const work = (async () => {
        const providerId = homes.providerOf(homeId);
        const folder = homes.folderOf(homeId);
        if (providerId === null || folder === null || sessions.readAccountLimits === undefined) {
          return;
        }
        const env = homeEnvironment(providerId, folder) ?? {};
        try {
          const limits = await sessions.readAccountLimits(providerId, env);
          if (limits !== null) {
            homes.setUsage(homeId, {
              ...limits,
              providerId,
              updatedAt: limits.updatedAt ?? Date.now(),
              checkedAt: Date.now(),
              error: null,
            });
          }
        } catch (error) {
          const reason = errorText(error);
          ctx.log.warn("accounts: an added account's usage could not be read", {
            provider: providerId,
            error: reason,
          });
          homes.usageFailed(homeId, providerId, reason);
        }
        emitHomes();
      })().finally(() => usageReads.delete(homeId));
      usageReads.set(homeId, work);
      return work;
    };
    /** Reads an added account's usage again when its last ask is older than `maxAgeMs`. */
    const readUsageIfOlder = (homeId: string, maxAgeMs: number): void => {
      const at = homes.usageCheckedAt(homeId);
      if (at !== null && Date.now() - at < maxAgeMs) return;
      void readUsage(homeId);
    };

    /** Asks the tool who is signed in to an added account; held in memory only. */
    const reading = new Map<string, Promise<AccountHome | null>>();
    const readHome = (homeId: string): Promise<AccountHome | null> => {
      const running = reading.get(homeId);
      if (running !== undefined) return running;
      const work = (async () => {
        const providerId = homes.providerOf(homeId);
        const folder = homes.folderOf(homeId);
        if (providerId === null || folder === null) return homes.get(homeId);
        const env = homeEnvironment(providerId, folder) ?? {};
        try {
          const read = (await sessions.readAccount?.(providerId, env)) ?? null;
          homes.read(
            homeId,
            read === null
              ? { state: 'error', account: null, plan: null, reason: null }
              : {
                  state: read.state,
                  account: read.account?.label ?? null,
                  plan: read.account?.plan ?? null,
                  reason: read.reason,
                },
          );
        } catch (error) {
          ctx.log.warn('accounts: an added account could not be read', {
            provider: providerId,
            error: errorText(error),
          });
          homes.read(homeId, { state: 'error', account: null, plan: null, reason: null });
        }
        emitHomes();
        const read = homes.get(homeId);
        // Signed in: its usage, read in its own home.
        if (read?.state === 'ready') void readUsage(homeId);
        return read;
      })().finally(() => reading.delete(homeId));
      reading.set(homeId, work);
      return work;
    };
    let readOnce = false;
    const readAllOnce = () => {
      if (readOnce) return;
      readOnce = true;
      for (const home of homes.list()) if (!home.removed) void readHome(home.id);
    };

    const signIns = new SignIns({
      plan: planOf,
      start: (plan, onView) => {
        if (plan.launch === null) throw new Error('no launch');
        return startSignIn(plan.launch, {
          env: plan.env,
          limitMs: plan.limitMs,
          onView,
          ...(standIns?.quietMs === undefined ? {} : { quietMs: standIns.quietMs }),
          ...(standIns?.deafMs === undefined ? {} : { deafMs: standIns.deafMs }),
        });
      },
      refresh: async (providerId, homeId) => {
        if (homeId === OWN_HOME) {
          return (
            (await sessions.refreshProviders()).find((provider) => provider.id === providerId) ??
            null
          );
        }
        return readHome(homeId);
      },
      openUrl: async (url) => {
        const bridge = parentPortBridge();
        if (bridge?.openUrl === undefined) throw new Error('The browser cannot be opened here');
        await bridge.openUrl(url);
      },
      emit: (signIn: SignIn) => ctx.emit('signInChanged', signIn),
      ended: (providerId, homeId, signedIn) =>
        ctx.emit('signInEnded', { providerId, homeId, signedIn }),
      log: ctx.log,
    });
    ctx.onShutdown(() => signIns.stop());

    // ---------------------------------------------------------- conversations

    /** Each tool's name as its maker writes it, for the words said here. */
    const names = new Map<string, string>();
    void sessions
      .providers()
      .then((list) => {
        for (const provider of list) names.set(provider.id, provider.name);
      })
      .catch(() => undefined);

    // Conversations from before any account was added began in the tool's own home.
    const known = new Set<string>();
    for (const archived of [false, true]) {
      for (const thread of sessions.threads({ scope: null, archived })) {
        known.add(thread.id);
        if (canAddAccount(thread.providerId)) {
          homes.adopt(thread.id, thread.providerId, OWN_HOME, true);
        }
      }
    }
    const useHome = (threadId: string, homeId: string): void => {
      const thread = sessions.thread({ id: threadId });
      if (thread === null) throw new RpcError('accounts.noThread', 'That conversation is gone');
      if (homeId !== OWN_HOME) liveHome(thread.providerId, homeId);
      if (!homes.choose(threadId, thread.providerId, homeId)) {
        throw new RpcError('accounts.begun', 'A conversation keeps the account it began with');
      }
      emitThreads();
    };
    /**
     * The account a new conversation starts in: its agent's, when the agent has one for this
     * tool that is still there; else the tool's account for new conversations.
     */
    const startOf = (thread: Thread): string => {
      if (thread.scope.kind === 'agent') {
        const chosen = homes.agentHome(thread.scope.agentId, thread.providerId);
        if (chosen !== null && (chosen === OWN_HOME || homes.folderOf(chosen) !== null)) {
          return chosen;
        }
      }
      return homes.defaultOf(thread.providerId);
    };
    ctx.provide('accounts', {
      check: (providerId, homeId) => {
        if (homeId !== OWN_HOME) liveHome(providerId, homeId);
      },
      choose: useHome,
    });
    const offEvents = sessions.subscribe((event) => {
      if (event.type === 'providersChanged') {
        for (const provider of event.providers) names.set(provider.id, provider.name);
        return;
      }
      if (event.type === 'threadRemoved') {
        known.delete(event.threadId);
        if (homes.forget(event.threadId)) emitThreads();
        return;
      }
      if (event.type !== 'threadChanged' || known.has(event.thread.id)) return;
      known.add(event.thread.id);
      const { id: threadId, providerId } = event.thread;
      const startIn = startOf(event.thread);
      // A new conversation starts in its agent's account, else the tool's for new conversations.
      if (canAddAccount(providerId) && homes.adopt(threadId, providerId, startIn, false)) {
        emitThreads();
      }
    });
    // A fork stays in its source's account: the conversation it goes on with is only there.
    const offFork =
      sessions.addForkListener?.((fork, sourceId, carries) => {
        if (!canAddAccount(fork.providerId)) return;
        known.add(fork.id);
        if (homes.adoptFork(fork.id, fork.providerId, sourceId, carries)) emitThreads();
      }) ?? (() => undefined);
    // Each time the tool starts for a conversation: the home of the account it began with.
    const offContributor = sessions.addContributor((thread) => {
      if (!canAddAccount(thread.providerId)) return null;
      let mapped = homes.threadHome(thread.id);
      if (mapped === null) {
        homes.adopt(thread.id, thread.providerId, startOf(thread), true);
        mapped = homes.threadHome(thread.id);
        emitThreads();
      }
      if (mapped === null) return null;
      if (!mapped.begun) homes.begin(thread.id);
      if (mapped.homeId === OWN_HOME) return null;
      const folder = homes.folderOf(mapped.homeId);
      if (folder === null) {
        // Removed (the send guard refuses first): never the person's own account instead.
        ctx.log.warn('accounts: a conversation of a removed account was started');
        return { env: homeEnvironment(thread.providerId, '') ?? {} };
      }
      return { env: homeEnvironment(thread.providerId, folder) ?? {} };
    });
    // What a thread in an added account reports of its usage is that account's, never the tool's
    // own: it is kept with the account (usage key `tool:home`).
    const offRoute =
      sessions.addLimitsRoute?.((threadId) => {
        const mapped = homes.threadHome(threadId);
        if (mapped === null || mapped.homeId === OWN_HOME) return null;
        const { homeId } = mapped;
        return {
          record: (limits) => {
            if (homes.folderOf(homeId) === null) return;
            homes.setUsage(homeId, {
              ...limits,
              updatedAt: limits.updatedAt ?? Date.now(),
              checkedAt: Date.now(),
              error: null,
            });
            emitHomes();
          },
          refused: (text) => {
            if (homes.folderOf(homeId) === null || text.trim() === '') return;
            homes.refused(homeId, text.trim());
            emitHomes();
          },
          turnCompleted: () => {
            if (homes.turnCompleted(homeId)) emitHomes();
            // A tool that says its usage only when asked (Grok): asked after a turn, at most once a minute.
            readUsageIfOlder(homeId, USAGE_AFTER_TURN_MS);
          },
        };
      }) ?? (() => undefined);
    // A conversation of a removed account stays readable and says why it cannot go on.
    const offGuard = sessions.addSendGuard((thread) => {
      const mapped = homes.threadHome(thread.id);
      if (mapped === null || mapped.homeId === OWN_HOME) return null;
      if (homes.folderOf(mapped.homeId) !== null) return null;
      const name = names.get(thread.providerId) ?? thread.providerId;
      return { code: 'accounts.removed', message: words().removed(name) };
    });
    ctx.onShutdown(() => {
      offEvents();
      offContributor();
      offGuard();
      offRoute();
      offFork();
    });

    const signInCall = async (providerId: string, homeId: string): Promise<SignIn> => {
      if (homeId !== OWN_HOME) liveHome(providerId, homeId);
      try {
        return await signIns.start(providerId, homeId);
      } catch (error) {
        if (error instanceof SignInError) {
          throw new RpcError(`accounts.${error.code}`, error.message);
        }
        throw error;
      }
    };

    return {
      ways: async () => {
        const providers = await sessions.providers();
        const ways = [];
        for (const provider of providers) {
          const plan = await planOf(provider.id, OWN_HOME);
          if (plan !== null) ways.push(plan.way);
        }
        return ways;
      },
      signIns: () => signIns.list(),
      signIn: (params) => signInCall(providerIdOf(params), homeIdOf(params)),
      answer: (params) => {
        // The answer is the person's: never logged, never kept.
        signIns.answer(providerIdOf(params), text(params, 'answer'), homeIdOf(params));
      },
      cancel: (params) => signIns.cancel(providerIdOf(params), homeIdOf(params)),
      openPage: (params) => signIns.openPage(providerIdOf(params), homeIdOf(params)),
      dismiss: (params) => signIns.dismiss(providerIdOf(params), homeIdOf(params)),
      labels: () => labels.list(),
      setLabel: (params) => {
        const list = labels.set(
          providerIdOf(params),
          text(params, 'key', 128),
          text(params, 'label', 256),
        );
        ctx.emit('labelsChanged', list);
        return list;
      },

      homes: () => {
        readAllOnce();
        return homes.list();
      },
      addHome: async (params) => {
        const providerId = providerIdOf(params);
        if (!canAddAccount(providerId)) {
          throw new RpcError('accounts.oneAccount', `${providerId} keeps one account at a time`);
        }
        if (standIns?.tools[providerId] === undefined) {
          const status = await statusOf(providerId);
          if (
            status === null ||
            status.path === null ||
            status.state === 'notInstalled' ||
            !runsInHome(providerId, status.path)
          ) {
            throw new RpcError('accounts.noWay', `${providerId} cannot sign in from the app`);
          }
        }
        const home = homes.create(providerId);
        emitHomes();
        try {
          await signIns.start(providerId, home.id);
        } catch (error) {
          ctx.log.warn('accounts: the sign-in of an added account did not start', {
            provider: providerId,
            error: errorText(error),
          });
        }
        return homes.get(home.id) ?? home;
      },
      removeHome: async (params) => {
        const homeId = id(params, 'homeId');
        const home = homes.get(homeId);
        const folder = homes.folderOf(homeId);
        if (home === null || folder === null) return;
        await signIns.cancel(home.providerId, homeId);
        // The tool's own sign-out in that home first: Codex may keep the sign-in in the
        // credential store under a key made from this folder's path, which is gone after.
        const signOut = await signOutOf(home.providerId, folder);
        let signedOut = false;
        if (signOut !== null) {
          const run = startSignIn(signOut.launch, {
            env: signOut.env,
            limitMs: SIGN_OUT_LIMIT_MS,
            onView: () => undefined,
          });
          const end = await run.ended;
          signedOut = end.how === 'exit' && end.code === 0;
        }
        if (!signedOut) {
          const now = await readHome(homeId);
          if (now?.state !== 'signedOut') {
            throw new RpcError(
              'accounts.signOutFailed',
              'The tool did not sign this account out, so it was kept',
            );
          }
        }
        homes.remove(homeId);
        emitHomes();
        ctx.emit('defaultsChanged', homes.defaults());
      },
      checkHome: async (params) => {
        const homeId = id(params, 'homeId');
        const home = await readHome(homeId);
        if (home === null)
          throw new RpcError('accounts.noHome', 'That account is not there any more');
        return home;
      },
      agentHomes: () => homes.agentHomes(),
      setAgentHome: (params) => {
        const agentId = id(params, 'agentId');
        const providerId = providerIdOf(params);
        const homeId = homeIdOf(params);
        if (!canAddAccount(providerId))
          throw new RpcError('accounts.oneAccount', 'This tool keeps one account');
        if (homeId !== OWN_HOME) liveHome(providerId, homeId);
        homes.setAgentHome(agentId, providerId, homeId);
        // Its main conversation, made but not begun, starts in the account chosen.
        for (const thread of sessions.threads({
          scope: { kind: 'agent', agentId },
          archived: false,
        })) {
          if (thread.providerId === providerId) homes.choose(thread.id, providerId, homeId);
        }
        emitThreads();
        const list = homes.agentHomes();
        ctx.emit('agentHomesChanged', list);
        return list;
      },
      refreshUsage: (params) => {
        const p = (params ?? {}) as { homeId?: unknown; maxAgeMs?: unknown };
        const age =
          typeof p.maxAgeMs === 'number' && Number.isFinite(p.maxAgeMs)
            ? Math.min(Math.max(0, p.maxAgeMs), USAGE_MAX_AGE_MS)
            : USAGE_DEFAULT_AGE_MS;
        const ids =
          p.homeId === undefined || p.homeId === null
            ? homes
                .list()
                .filter((home) => !home.removed && home.state === 'ready')
                .map((home) => home.id)
            : [id(params, 'homeId')];
        for (const homeId of ids) {
          if (homes.get(homeId)?.state === 'ready') readUsageIfOlder(homeId, age);
        }
      },
      defaults: () => homes.defaults(),
      setDefault: (params) => {
        const providerId = providerIdOf(params);
        const homeId = homeIdOf(params);
        if (homeId !== OWN_HOME) liveHome(providerId, homeId);
        const list = homes.setDefault(providerId, homeId);
        ctx.emit('defaultsChanged', list);
        return list;
      },
      threadHomes: () => homes.threadHomes(),
      useHome: (params) => useHome(id(params, 'threadId'), homeIdOf(params)),
    };
  },
});
