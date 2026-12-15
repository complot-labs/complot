/**
 * `COMPLOT_TEST_SIGN_IN` puts stand-in programs in place of the tools' sign-in commands (JSON):
 * `{ tools: { <providerId>: { script, args? } }, limitMs?, quietMs?, deafMs? }`. Each `script`
 * is a Node program the host runs with its own runtime (`ELECTRON_RUN_AS_NODE`); it prints what
 * a tool's sign-in prints and, when it "signs in", writes the account file the demo tool's
 * stand-in reads (`drivers/demo/stand-ins.ts`). The limits shorten the runner's so a test sees a
 * sign-in that never ends. Nothing real is started, read or signed in to. Main never forwards
 * `COMPLOT_TEST_*` to a packaged build.
 */
import type { SignInWay } from '../../shared/accounts';
import type { SignInPlan } from './plans';
import { SIGN_IN_LIMIT_MS } from './plans';

export interface SignInStandIn {
  readonly script: string;
  readonly args: readonly string[];
}

export interface SignInStandIns {
  readonly tools: Readonly<Record<string, SignInStandIn>>;
  readonly limitMs?: number;
  readonly quietMs?: number;
  readonly deafMs?: number;
}

function ms(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 ? value : undefined;
}

export function signInStandInsOf(
  raw: string | undefined,
  log: { error(message: string, data?: Record<string, unknown>): void },
): SignInStandIns | null {
  if (raw === undefined || raw === '') return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const tools: Record<string, SignInStandIn> = {};
    const table = (value.tools ?? {}) as Record<string, unknown>;
    for (const [id, spec] of Object.entries(table)) {
      const { script, args } = (spec ?? {}) as { script?: unknown; args?: unknown };
      if (typeof script !== 'string' || script === '') throw new Error(`${id}: script is needed`);
      const list = Array.isArray(args) ? args.filter((arg) => typeof arg === 'string') : [];
      tools[id] = { script, args: list };
    }
    const limitMs = ms(value.limitMs);
    const quietMs = ms(value.quietMs);
    const deafMs = ms(value.deafMs);
    return {
      tools,
      ...(limitMs === undefined ? {} : { limitMs }),
      ...(quietMs === undefined ? {} : { quietMs }),
      ...(deafMs === undefined ? {} : { deafMs }),
    };
  } catch (error) {
    log.error('invalid COMPLOT_TEST_SIGN_IN', { error });
    return null;
  }
}

/** The stand-in's plan: the host's own runtime on the script, its command named as typed. */
export function standInSignIn(
  providerId: string,
  standIn: SignInStandIn,
  standIns: SignInStandIns,
): SignInPlan {
  const way: SignInWay = {
    providerId,
    kind: 'app',
    why: null,
    command: `${providerId} login`,
    signOut: `${providerId} logout`,
  };
  return {
    way,
    launch: { file: process.execPath, args: [standIn.script, ...standIn.args] },
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } as Record<string, string>,
    limitMs: standIns.limitMs ?? SIGN_IN_LIMIT_MS,
  };
}
