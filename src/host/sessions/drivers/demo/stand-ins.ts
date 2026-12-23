/**
 * `COMPLOT_TEST_STAND_INS` (JSON: tool id → how it stands in) puts the demo
 * tool in place of the tools it names, for tests and pictures of what spans
 * several tools (the usage popover's row of tools). Each one is the demo tool
 * under that id and name: ready or not, reporting usage or not. No tool it
 * names is started or read. Only where the demo tool itself is switched on,
 * and never in a packaged build (the demo tool is compiled out of one).
 */
import type { DriverLoader } from '../../engine/providers';

export interface StandIn {
  /** The name the tool goes by in the app. */
  readonly name: string;
  /** It reports plan usage (the demo tool's windows); `true` unless said otherwise. */
  readonly usage?: boolean;
  /** Its 5-hour window while nothing has used it up. */
  readonly used?: number;
  /**
   * With `usage: false`: the sentence it refuses a turn with on its limit (a
   * prompt with "limit reached"), as a tool with no figure does (OpenCode).
   */
  readonly refuses?: string;
  /** Not ready: its state and the reason it gives. */
  readonly state?: 'notInstalled' | 'signedOut' | 'unsupported' | 'error';
  readonly reason?: string;
  /**
   * Who is signed in, as a file the stand-in sign-in program writes (`{ label, plan }`): while
   * it is missing the tool is signed out, with `reason`. Only test folders are named here.
   */
  readonly accountFile?: string;
  /**
   * A tool whose added account is its own home with the sign-in in a second store (Antigravity):
   * that home. The added account is the file the stand-in sign-in writes there, where the real
   * program's file storage keeps it (`antigravity-cli/antigravity-oauth-token`).
   */
  readonly storeHome?: string;
  /** The names of the models it lists, in place of the demo tool's own two. */
  readonly models?: readonly string[];
  /** The program a terminal opens for it: a stand-in too, by its path. */
  readonly program?: string;
}

export function standInsOf(raw: string | undefined): Readonly<Record<string, StandIn>> {
  if (raw === undefined || raw === '') return {};
  try {
    const table: unknown = JSON.parse(raw);
    if (typeof table !== 'object' || table === null) return {};
    const out: Record<string, StandIn> = {};
    for (const [id, spec] of Object.entries(table as Record<string, unknown>)) {
      if (typeof spec !== 'object' || spec === null) continue;
      const name = (spec as { name?: unknown }).name;
      if (typeof name !== 'string' || name === '' || id === 'demo') continue;
      out[id] = spec as StandIn;
    }
    return out;
  } catch {
    return {};
  }
}

/** A loader per tool the demo tool stands in for. */
export function standInLoaders(
  raw: string | undefined = process.env.COMPLOT_TEST_STAND_INS,
): Readonly<Record<string, DriverLoader>> {
  return Object.fromEntries(
    Object.entries(standInsOf(raw)).map(([id, spec]): [string, DriverLoader] => [
      id,
      () =>
        import('.').then((demo) => ({
          default: (context) => demo.createDemoDriver(context, { standIn: { id, ...spec } }),
          enabled: demo.enabled,
        })),
    ]),
  );
}
