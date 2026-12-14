/**
 * Accounts: signing in to the coding tools from the app (`signins.ts`, each tool's command in
 * `plans.ts`, run by `runner.ts`), and the person's own names for their accounts (`labels.ts`).
 * The app signs in to nothing by itself, reads no stored sign-in and writes nothing into a tool's
 * home: the tool's own command does all of it, and who is in is asked of the tool afterwards.
 */
import type { SignIn } from '../../shared/accounts';
import { RpcError } from '../../shared/rpc/errors';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { accountsMigrations, LabelStore } from './labels';
import { signInPlan } from './plans';
import { startSignIn } from './runner';
import { SignInError, SignIns } from './signins';
import { signInStandInsOf, standInSignIn } from './test-hooks';

export { accountsMigrations };

function text(params: unknown, name: string, max = 4096): string {
  const value = (params as Record<string, unknown> | undefined)?.[name];
  if (typeof value !== 'string' || value.length > max) {
    throw new RpcError('invalid_params', `${name} is needed`);
  }
  return value;
}

function providerIdOf(params: unknown): string {
  const id = text(params, 'providerId', 64);
  if (id === '') throw new RpcError('invalid_params', 'providerId is needed');
  return id;
}

export default defineDomain('accounts', {
  migrations: accountsMigrations,
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const labels = new LabelStore(ctx.db);
    const standIns = signInStandInsOf(process.env.COMPLOT_TEST_SIGN_IN, ctx.log);

    const statusOf = async (providerId: string) =>
      (await sessions.providers()).find((provider) => provider.id === providerId) ?? null;

    const planOf = async (providerId: string) => {
      const standIn = standIns?.tools[providerId];
      if (standIns !== null && standIn !== undefined) {
        return standInSignIn(providerId, standIn, standIns);
      }
      const status = await statusOf(providerId);
      return status === null ? null : signInPlan(status);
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
      refresh: async (providerId) =>
        (await sessions.refreshProviders()).find((provider) => provider.id === providerId) ?? null,
      openUrl: async (url) => {
        const bridge = parentPortBridge();
        if (bridge?.openUrl === undefined) throw new Error('The browser cannot be opened here');
        await bridge.openUrl(url);
      },
      emit: (signIn: SignIn) => ctx.emit('signInChanged', signIn),
      ended: (providerId, signedIn) => ctx.emit('signInEnded', { providerId, signedIn }),
      log: ctx.log,
    });
    ctx.onShutdown(() => signIns.stop());

    return {
      ways: async () => {
        const providers = await sessions.providers();
        const ways = [];
        for (const provider of providers) {
          const plan = await planOf(provider.id);
          if (plan !== null) ways.push(plan.way);
        }
        return ways;
      },
      signIns: () => signIns.list(),
      signIn: async (params) => {
        try {
          return await signIns.start(providerIdOf(params));
        } catch (error) {
          if (error instanceof SignInError) {
            throw new RpcError(`accounts.${error.code}`, error.message);
          }
          throw error;
        }
      },
      answer: (params) => {
        // The answer is the person's: never logged, never kept.
        signIns.answer(providerIdOf(params), text(params, 'answer'));
      },
      cancel: (params) => signIns.cancel(providerIdOf(params)),
      openPage: (params) => signIns.openPage(providerIdOf(params)),
      dismiss: (params) => signIns.dismiss(providerIdOf(params)),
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
    };
  },
});
