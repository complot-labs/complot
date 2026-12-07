/**
 * Updates of the installed coding tools (not of the app: that is `updates`).
 *
 * At start, a short while after the window is up, and every six hours while the app runs, the
 * host compares each installed tool's version (as its driver read it) with the newest its maker
 * publishes, read where the tool was installed from. Nothing is contacted while the switch
 * (`toolUpdates.check`) is off. "Update" runs the tool's own update command in a terminal the
 * person can watch, then reads the version again. How each tool is checked and updated, and
 * what was verified on which version: `src/host/toolUpdates/plans.ts`.
 */
import { flag } from './setting';

export const toolUpdatesSettings = {
  /** Look for new versions of the installed coding tools. Off: nothing is contacted. */
  check: flag(true),
};

export { TOOL_UPDATE_HOSTS } from './toolUpdateHosts';

/** Why an update did not bring a new version. */
export type UpdateFailure =
  /** The command ended with this exit code (null: the shell did not say). */
  | { readonly kind: 'exit'; readonly code: number | null }
  /** It ended well, but the tool still reports the version it had. */
  | { readonly kind: 'unchanged' }
  /** The terminal could not be started. */
  | { readonly kind: 'start'; readonly message: string };

export interface ToolUpdate {
  readonly providerId: string;
  /** The installed version, as the tool writes it. */
  readonly installed: string;
  /** The newest its maker publishes, as written there; null until read. */
  readonly latest: string | null;
  /** `latest` is newer than `installed`. */
  readonly available: boolean;
  /**
   * The app can run the tool's update command. False: installed in a way the app does not
   * update (the card says how instead of offering a button).
   */
  readonly updatable: boolean;
  /**
   * The line that updates it, as a person types it (the app runs `npm.cmd` where this says
   * `npm`); null when the app cannot. After a failure the card shows it, to run by hand.
   */
  readonly command: string | null;
  /** The terminal of the update running now, or of the last one, until it is closed. */
  readonly terminalId: string | null;
  readonly running: boolean;
  /** The last update failed: why. Cleared by the next one. */
  readonly failure: UpdateFailure | null;
  /** Reading the newest version failed: what went wrong, in the reader's words. */
  readonly error: string | null;
}

export interface ToolUpdatesState {
  /** The switch: off, nothing is read and the cards say nothing about updates. */
  readonly enabled: boolean;
  readonly checking: boolean;
  readonly checkedAt: number | null;
  readonly tools: readonly ToolUpdate[];
  /**
   * Updates the person has not been told about: the window shows one notice that counts them,
   * then calls `announced` with `key`. Never told twice about the same version.
   */
  readonly unannounced: { readonly key: string; readonly count: number } | null;
}

export interface ToolUpdatesDomain {
  methods: {
    state: { params: undefined; result: ToolUpdatesState };
    /** Look now (the switch must be on). */
    check: { params: undefined; result: ToolUpdatesState };
    /** Runs the tool's own update command in a terminal; resolves once it started. */
    update: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /** Closes the terminal of a finished update. */
    dismiss: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /** The window told the person about the updates under `key`. */
    announced: { params: { readonly key: string }; result: void };
    /** The window is on screen, or no longer: a check never runs for a hidden window. */
    visible: { params: { readonly visible: boolean }; result: void };
  };
  events: {
    changed: ToolUpdatesState;
  };
}

// ── Versions ────────────────────────────────────────────────────────────────

/** A version split for comparing: numbers, then a pre-release, or a date with a build. */
interface Parsed {
  readonly parts: readonly number[];
  /** Pre-release identifiers (`alpha.2` → ['alpha', '2']); empty for a release. */
  readonly pre: readonly string[];
}

const SEMVER = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
/** A date-style version with a build after it (`2026.09.02-c22c1a3`): the build is no pre-release. */
const DATED = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-[0-9A-Za-z.-]+)?$/;

function parse(text: string): Parsed | null {
  const trimmed = text.trim();
  const dated = DATED.exec(trimmed);
  if (dated !== null) {
    return { parts: [Number(dated[1]), Number(dated[2]), Number(dated[3])], pre: [] };
  }
  const match = SEMVER.exec(trimmed);
  if (match === null) return null;
  return {
    parts: (match[1] ?? '').split('.').map((part) => Number(part)),
    pre: match[2] === undefined ? [] : match[2].split('.'),
  };
}

/**
 * `a` is newer than `b`. Numbers compare as numbers (any count of parts); a pre-release is older
 * than its release and compares part by part (numbers below words); build metadata after `+`
 * is ignored; a date-style version compares by its date only, since the build after it has no
 * order. False when either cannot be read: an update is never claimed on a guess.
 */
export function isNewerVersion(a: string, b: string): boolean {
  const x = parse(a);
  const y = parse(b);
  if (x === null || y === null) return false;
  const length = Math.max(x.parts.length, y.parts.length);
  for (let index = 0; index < length; index++) {
    const left = x.parts[index] ?? 0;
    const right = y.parts[index] ?? 0;
    if (left !== right) return left > right;
  }
  if (x.pre.length === 0) return y.pre.length > 0;
  if (y.pre.length === 0) return false;
  const count = Math.max(x.pre.length, y.pre.length);
  for (let index = 0; index < count; index++) {
    const left = x.pre[index];
    const right = y.pre[index];
    if (left === undefined) return false;
    if (right === undefined) return true;
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return Number(left) > Number(right);
    if (leftNumber !== rightNumber) return rightNumber;
    return left > right;
  }
  return false;
}

/** The first version-looking word of a tool's own output (`codex-cli 0.172.0` → `0.172.0`). */
export function versionIn(text: string): string | null {
  const dated = /\b\d{4}\.\d{1,2}\.\d{1,2}-[0-9a-f]{6,}\b/.exec(text);
  if (dated !== null) return dated[0];
  return /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/.exec(text)?.[1] ?? null;
}

/** A state from across a process boundary, or a quiet one when it is not one. */
export const EMPTY_TOOL_UPDATES: ToolUpdatesState = {
  enabled: false,
  checking: false,
  checkedAt: null,
  tools: [],
  unannounced: null,
};
