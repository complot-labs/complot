/**
 * Updates of the installed coding tools (not of the app: that is `updates`).
 *
 * At start, a short while after the window is up, and every six hours while the app runs, the
 * host compares each installed tool's version (as its driver read it) with the newest its maker
 * publishes, read where the tool was installed from. Nothing is contacted while the switch
 * (`toolUpdates.check`) is off. "Update" runs the tool's own update command in the background,
 * with no terminal and no window, one tool at a time; it waits while the tool's own threads and
 * agents are working, then reads the tool again. How each tool is checked and updated, and what
 * was verified on which version: `src/host/toolUpdates/plans.ts`.
 */
import { flag } from './setting';

export const toolUpdatesSettings = {
  /** Look for new versions of the installed coding tools. Off: nothing is contacted. */
  check: flag(true),
};

export { TOOL_UPDATE_HOSTS } from './toolUpdateHosts';

/**
 * Why an update did not bring the new version, as the card says it in words. Each kind has one
 * thing to do: try again (in use, network, time, exit, unchanged) or run the command by hand
 * (administrator rights, a missing program, a question, a start that failed).
 */
export type UpdateFailure =
  /** The command ended with this exit code, for no reason the app recognises. */
  | { readonly kind: 'exit'; readonly code: number | null }
  /** It ended well, but the tool still reports the version it had. */
  | { readonly kind: 'unchanged' }
  /** The command could not be started. */
  | { readonly kind: 'start'; readonly message: string }
  /** It needs administrator rights (Windows asked for elevation, or the folder is not writable). */
  | { readonly kind: 'elevation'; readonly code: number | null }
  /** A file of the tool is held by another program. */
  | { readonly kind: 'inUse'; readonly code: number | null }
  /** It could not reach the network. */
  | { readonly kind: 'network'; readonly code: number | null }
  /** A program the command needs (`npm`) is not on this computer. */
  | { readonly kind: 'missing'; readonly program: string }
  /** It stopped to ask something only a person at a terminal can answer. */
  | { readonly kind: 'question' }
  /** It was stopped after running this long. */
  | { readonly kind: 'timeout'; readonly afterMs: number };

/**
 * A move to a newer major whose install failed (`updateMajor`): the app then puts the version
 * that was installed back.
 */
export interface PutBack {
  /** The version that was installed before, and is put back. */
  readonly version: string;
  /** It is back. False: putting it back failed too, and the tool is not installed now. */
  readonly done: boolean;
  /** The line that puts it back, as a person types it in PowerShell. */
  readonly command: string;
}

/** A major version the tool's maker publishes that Complot has not been checked with. */
export interface NewMajor {
  /** The newest version of that major, as the maker writes it. */
  readonly version: string;
  /** The maker's own command for it, to copy; null when the maker gives none. */
  readonly command: string | null;
  /** Its first start converts the tool's saved data for the new major (OpenCode 2 does). */
  readonly convertsData: boolean;
  /** Complot was checked with this major (its driver works with it). */
  readonly checked: boolean;
  /**
   * The app can move this install to it (`updateMajor`), behind a confirmation: checked, and the
   * app knows the steps (OpenCode's npm install: the old package out, the new one in).
   */
  readonly updatable: boolean;
}

/**
 * Where an update the person asked for stands.
 *
 * - `waiting`: threads or agents are working with the tool; it starts when they finish.
 * - `queued`: asked for, not yet started (for an instant: updates run together, none waits for
 *   another tool's).
 * - `running`: the tool's own command runs in the background.
 * - `done`: the tool reports the new version (`updatedTo`).
 * - `failed`: see `failure`.
 */
export type UpdatePhase = 'waiting' | 'queued' | 'running' | 'done' | 'failed';

/** What an update waits for: the tool's threads and agents that are working now. */
export interface UpdateHold {
  /** The titles of the threads that are not an agent's (the Code section's), one each. */
  readonly threads: readonly string[];
  /** The names of the agents, one each. */
  readonly agents: readonly string[];
}

export interface ToolUpdate {
  readonly providerId: string;
  /** The tool's product name, as its driver gives it. */
  readonly name: string;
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
   * The line that updates it, as a person types it in PowerShell (the app starts the same
   * program with the same arguments, with no window); null when the app cannot. After a
   * failure the card offers it to copy.
   */
  readonly command: string | null;
  /** The update the person asked for, until it is dismissed; null when none was asked for. */
  readonly phase: UpdatePhase | null;
  /** While `waiting`: what it waits for. */
  readonly hold: UpdateHold | null;
  /** While `queued`: the provider id of the tool that updates first. */
  readonly after: string | null;
  /** While `running`: the percent the command itself reported last; null when it says none. */
  readonly progress: number | null;
  /** Once `done`: the version the tool reports now. */
  readonly updatedTo: string | null;
  /** Once `failed`: why. Cleared by the next update. */
  readonly failure: UpdateFailure | null;
  /** Reading the newest version failed: what went wrong, in the reader's words. */
  readonly error: string | null;
  /**
   * A newer major version than the one Complot has been checked with: told, never offered as
   * Update. Null when there is none, or with the switch off.
   */
  readonly major: NewMajor | null;
  /** Once a move to a newer major `failed`: whether the old version was put back. */
  readonly putBack: PutBack | null;
  /** Once `failed`: the tool's own last line, masked; null when it printed nothing. */
  readonly said: string | null;
}

export interface ToolUpdatesState {
  /** The switch: off, nothing is read and the cards say nothing about updates. */
  readonly enabled: boolean;
  readonly checking: boolean;
  readonly checkedAt: number | null;
  readonly tools: readonly ToolUpdate[];
}

export interface ToolUpdatesDomain {
  methods: {
    state: { params: undefined; result: ToolUpdatesState };
    /** Look now (the switch must be on). */
    check: { params: undefined; result: ToolUpdatesState };
    /** Asks for the tool's update; it runs in the background as soon as it can. */
    update: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /**
     * Asks for the move to the tool's newer major (`ToolUpdate.major.updatable`): never part of
     * Update all, only after the person confirmed it.
     */
    updateMajor: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /** Asks for the update of every tool with one the app can run; they run one after another. */
    updateAll: { params: undefined; result: ToolUpdatesState };
    /** Takes back an update that has not started (`waiting` or `queued`). */
    cancel: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /** Forgets what came of a finished update (`done` or `failed`). */
    dismiss: { params: { readonly providerId: string }; result: ToolUpdatesState };
    /** What the last update of the tool printed: plain text, its end kept when long. */
    output: { params: { readonly providerId: string }; result: string };
    /** The window is on screen, or no longer: a check never runs for a hidden window. */
    visible: { params: { readonly visible: boolean }; result: void };
  };
  events: {
    changed: ToolUpdatesState;
  };
}

/** An update that has not ended: it waits, waits its turn or runs. */
export function pending(update: { readonly phase: UpdatePhase | null }): boolean {
  return update.phase === 'waiting' || update.phase === 'queued' || update.phase === 'running';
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
/** The major of a version (its first number); null for a dated version or one not read. */
export function majorOf(version: string): number | null {
  const parsed = parse(version);
  if (parsed === null || DATED.test(version.trim())) return null;
  return parsed.parts[0] ?? null;
}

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
};
