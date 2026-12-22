/**
 * Accounts: signing in to the coding tools from the app (`signins.ts`, each tool's command in
 * `plans.ts`, run by `runner.ts`), the person's own names for their accounts (`labels.ts`), and
 * the accounts they add to a tool that can keep more than one (`homes.ts`): each in a home of its
 * own, which the tool is started in for that account's conversations. The app signs in to
 * nothing by itself, reads no stored sign-in and writes nothing into a tool's own home: the
 * tool's own command does all of it, and who is in is asked of the tool afterwards.
 */
import {
  type AccountHome,
  canAddAccount,
  canAddAnother,
  OWN_HOME,
  type SignIn,
  STORE_TOOLS,
} from '../../shared/accounts';
import { RpcError } from '../../shared/rpc/errors';
import { ownStatusOf, type ProviderStatus } from '../../shared/sessions';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { limitsStrings } from '../limits/strings';
import { HomeStore } from './homes';
import { accountsMigrations, LabelStore } from './labels';
import {
  agyGeminiDir,
  homeEnvironment,
  homeSignInEnvironment,
  homeSignInPlan,
  homeSignOut,
  prepareHome,
  removeStoreSignIn,
  runsInHome,
  type SignInPlan,
  signInPlan,
} from './plans';
import { startSignIn } from './runner';
import { SignInError, SignIns } from './signins';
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

    const statusOf = async (providerId: string) =>
      (await sessions.providers()).find((provider) => provider.id === providerId) ?? null;

    /** Other domains hear that an account in use, or its usage, changed (`onInUseChanged`). */
    const inUseListeners = new Set<() => void>();
    const inUseChanged = () => {
      for (const listener of inUseListeners) {
        try {
          listener();
        } catch (error) {
          ctx.log.warn('account listener failed', { error });
        }
      }
    };
    const emitHomes = () => {
      ctx.emit('homesChanged', homes.list());
      inUseChanged();
    };

    /** A live home of this tool, or a refusal. */
    const liveHome = (providerId: string, homeId: string): string => {
      const folder = homes.folderOf(homeId);
      if (folder === null || homes.providerOf(homeId) !== providerId) {
        throw new RpcError('accounts.noHome', 'That account is not there any more');
      }
      return folder;
    };

    /**
     * Before each start of a tool in an added account: its folder linked to the tool's own home
     * again. A failure is logged and the start goes on: the account still works, with what it has.
     */
    const prepare = (providerId: string, folder: string): void => {
      try {
        prepareHome(providerId, folder);
      } catch (error) {
        ctx.log.warn("accounts: an added account's links could not be made", {
          provider: providerId,
          error: errorText(error),
        });
      }
    };
    const envFor = (providerId: string, folder: string): Readonly<Record<string, string>> => {
      prepare(providerId, folder);
      return homeEnvironment(providerId, folder) ?? {};
    };
    const signInEnvFor = (providerId: string, folder: string) => {
      prepare(providerId, folder);
      return homeSignInEnvironment(providerId, folder);
    };

    const planOf = async (providerId: string, homeId: string): Promise<SignInPlan | null> => {
      const folder = homeId === OWN_HOME ? null : homes.folderOf(homeId);
      if (homeId !== OWN_HOME && folder === null) return null;
      const home = folder === null ? {} : (signInEnvFor(providerId, folder) ?? null);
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
      const home = homeSignInEnvironment(providerId, folder);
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
     * The gemini folder whose second store holds an added Antigravity account's sign-in: the
     * person's own; a stand-in's own home (its sixth argument) in a test, never the real one.
     */
    const storeGeminiOf = (providerId: string): string => {
      const standIn = standIns?.tools[providerId];
      if (standIns === null || standIn === undefined) return agyGeminiDir();
      const own = standIn.args[5];
      if (own === undefined || own === '') throw new Error('The stand-in names no home');
      return own;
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
        const env = envFor(providerId, folder);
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
        const env = envFor(providerId, folder);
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
        // Signed out while in use, with another signed in: that one is used from now on.
        settle(providerId);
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
      // Each starts its tool: once the window shows, one after another, the ones in use first.
      ctx.afterLaunch(() => {
        const inUse = new Set(Object.values(homes.defaults()));
        const live = homes.list().filter((home) => !home.removed);
        live.sort((a, b) => Number(inUse.has(b.id)) - Number(inUse.has(a.id)));
        void (async () => {
          for (const home of live) await readHome(home.id);
        })();
      }, 600);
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
          // The tool's own account, even while another account of it makes the tool signed in.
          const status = (await sessions.refreshProviders()).find(
            (provider) => provider.id === providerId,
          );
          return status === undefined ? null : ownStatusOf(status);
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

    // ------------------------------------------------------- the account in use

    /** Each tool's name as its maker writes it, and whether its own account is signed in. */
    const names = new Map<string, string>();
    const ownStates = new Map<string, string>();
    const learn = (list: readonly ProviderStatus[]) => {
      for (const provider of list) {
        names.set(provider.id, provider.name);
        ownStates.set(provider.id, ownStatusOf(provider).state);
      }
    };
    void sessions
      .providers()
      .then((list) => {
        learn(list);
        for (const provider of list) settle(provider.id);
      })
      .catch(() => undefined);

    /** The account each open session of a tool with added accounts was started in. */
    const opened = new Map<string, string>();
    /** Every new turn of the tool runs on the account now in use: open sessions start again. */
    const restartOthers = (providerId: string, homeId: string) => {
      for (const [threadId, started] of opened) {
        if (started === homeId) continue;
        const thread = sessions.thread({ id: threadId });
        if (thread === null || thread.providerId !== providerId) continue;
        // A running turn ends on the account it began with; the next opens on this one.
        sessions.restartSession(threadId);
      }
    };
    const signedIn = (providerId: string, homeId: string): boolean | null => {
      if (homeId === OWN_HOME) {
        const state = ownStates.get(providerId);
        // Still being looked at: not known, so the account in use stays as it is.
        return state === undefined || state === 'checking' ? null : state === 'ready';
      }
      const home = homes.get(homeId);
      if (home === null || home.removed || home.providerId !== providerId) return false;
      return home.state === 'ready' ? true : home.state === 'signedOut' ? false : null;
    };
    const use = (providerId: string, homeId: string) => {
      homes.setDefault(providerId, homeId);
      ctx.emit('defaultsChanged', homes.defaults());
      restartOthers(providerId, homeId);
      inUseChanged();
    };
    /**
     * Is any account of this tool signed in, and which one runs: the account in use, never one
     * signed out while another is signed in (that other becomes the one in use by itself). The
     * sessions are told when it is an added account that is signed in: the tool then counts as
     * signed in everywhere (the composer, the welcome, its models, opening a session), also while
     * its own account is signed out.
     */
    const settle = (providerId: string): string => {
      const homeId = pick(providerId);
      sessions.setSignedInElsewhere?.(
        providerId,
        homeId !== OWN_HOME && signedIn(providerId, homeId) === true,
      );
      return homeId;
    };
    const pick = (providerId: string): string => {
      const current = homes.defaultOf(providerId);
      if (!canAddAccount(providerId) || signedIn(providerId, current) !== false) return current;
      const others = [
        OWN_HOME,
        ...homes
          .list()
          .filter((home) => home.providerId === providerId && !home.removed)
          .map((home) => home.id),
      ];
      const ready = others.find((homeId) => signedIn(providerId, homeId) === true);
      if (ready === undefined) return current;
      use(providerId, ready);
      return ready;
    };
    ctx.provide('accounts', {
      check: (providerId, homeId) => {
        if (homeId !== OWN_HOME) liveHome(providerId, homeId);
      },
      // A conversation no longer keeps an account of its own: the one in use is used.
      choose: () => undefined,
      environment: (providerId) => {
        if (!canAddAccount(providerId)) return {};
        const homeId = settle(providerId);
        const folder = homeId === OWN_HOME ? null : homes.folderOf(homeId);
        return folder === null ? {} : envFor(providerId, folder);
      },
      limitsInUse: (providerId) => {
        if (!canAddAccount(providerId)) return undefined;
        const homeId = homes.defaultOf(providerId);
        if (homeId === OWN_HOME) return undefined;
        const home = homes.get(homeId);
        return home === null || home.removed ? undefined : (home.limits ?? null);
      },
      onInUseChanged: (listener) => {
        inUseListeners.add(listener);
        return () => inUseListeners.delete(listener);
      },
    });
    const offEvents = sessions.subscribe((event) => {
      if (event.type === 'providersChanged') {
        learn(event.providers);
        for (const provider of event.providers) settle(provider.id);
        return;
      }
      if (event.type === 'threadRemoved') opened.delete(event.threadId);
    });
    // Each time the tool starts for a conversation: the account in use, its folder linked again.
    const offContributor = sessions.addContributor((thread) => {
      if (!canAddAccount(thread.providerId)) return null;
      const homeId = settle(thread.providerId);
      const folder = homeId === OWN_HOME ? null : homes.folderOf(homeId);
      const now = folder === null ? OWN_HOME : homeId;
      opened.set(thread.id, now);
      // A conversation (an agent's or a Code thread) says, once, that it goes on with another
      // account from here (never which one: nothing of an account shows on the chat screen).
      const before = homes.ranOn(thread.id, thread.providerId, now);
      if (before !== null && before !== now) {
        try {
          sessions.note(thread.id, {
            level: 'info',
            code: 'accountChanged',
            text: limitsStrings[ctx.settings.get('general.language')].otherAccount,
            resetsAt: null,
          });
        } catch (error) {
          ctx.log.warn('account line not written', { error });
        }
      }
      if (folder === null) return null;
      return { env: envFor(thread.providerId, folder) };
    });
    // What a thread on an added account reports of its usage is that account's, never the tool's
    // own: it is kept with the account (usage key `tool:home`).
    const offRoute =
      sessions.addLimitsRoute?.((threadId) => {
        const homeId = opened.get(threadId);
        if (homeId === undefined || homeId === OWN_HOME) return null;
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
    ctx.onShutdown(() => {
      offEvents();
      offContributor();
      offRoute();
    });

    /**
     * The tool's own sign-out in an added account's home, before its folder goes: Codex may keep
     * the sign-in in the credential store under a key made from this folder's path, which is gone
     * after. Refused while the tool still says someone is signed in there.
     */
    const signOutHome = async (providerId: string, homeId: string, folder: string) => {
      const signOut = await signOutOf(providerId, folder);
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
    };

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
        // What is known now: a screen never waits for the tools (the window asks again as each
        // tool's look lands).
        const providers = sessions.knownProviders?.() ?? (await sessions.providers());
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
        // A tool with a second store (Antigravity) holds one added account.
        if (!canAddAnother(providerId, homes.list())) {
          throw new RpcError('accounts.oneAccount', `${providerId} keeps no more accounts`);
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
        if (STORE_TOOLS.includes(home.providerId)) {
          // A second store's account (Antigravity): its one file is deleted. Never the tool's
          // sign-out, which clears the credential store where the person's own sign-in is.
          try {
            removeStoreSignIn(storeGeminiOf(home.providerId));
          } catch (error) {
            throw new RpcError('accounts.signOutFailed', errorText(error));
          }
        } else {
          await signOutHome(home.providerId, homeId, folder);
        }
        homes.remove(homeId);
        emitHomes();
        ctx.emit('defaultsChanged', homes.defaults());
        // What ran on it goes on with the account now in use.
        restartOthers(home.providerId, settle(home.providerId));
      },
      checkHome: async (params) => {
        const homeId = id(params, 'homeId');
        const home = await readHome(homeId);
        if (home === null)
          throw new RpcError('accounts.noHome', 'That account is not there any more');
        return home;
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
        if (homes.defaultOf(providerId) !== homeId) use(providerId, homeId);
        settle(providerId);
        return homes.defaults();
      },
    };
  },
});
