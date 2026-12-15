/**
 * Accounts: signing in to the coding tools from the app, and the person's own names for the
 * accounts they are signed in with.
 *
 * A sign-in is the tool's own command (`codex login`, `agent login`…), run by the host in the
 * background with no terminal, exactly as a person would type it. What the tool then needs from
 * the person travels here: the page it opened (with its address, to open again or copy), a code
 * it printed, or a question it asked with its own choices. The app signs nobody in by itself and
 * reads no stored sign-in: who is in is asked of the tool afterwards, the way it always is.
 *
 * An address is half hidden wherever it is drawn (`maskAddress`): the first characters and the
 * domain, more of the beginning only when two addresses would otherwise read the same.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`.
 */

import type { ProviderLimits } from './sessions';
/** The longest name a person can give an account. */
export const ACCOUNT_LABEL_MAX = 32;

export type SignInPhase =
  /** The command is starting; nothing printed yet. */
  | 'starting'
  /** The tool waits for the person in the browser (`url`, maybe `code`). */
  | 'waiting'
  /** The tool asked something and waits for the answer (`question`). */
  | 'question'
  /** The command ended well: the tool is asked who is signed in now. */
  | 'checking'
  /** It did not end with someone signed in (`failure`). */
  | 'failed';

export interface SignInChoice {
  /** As the tool wrote it. */
  readonly label: string;
  /** What is typed back to the tool for it. */
  readonly answer: string;
}

export interface SignInQuestion {
  /** The tool's own question, as it printed it. */
  readonly text: string;
  /** Its own choices when it listed them; empty when it waits for typed text. */
  readonly choices: readonly SignInChoice[];
  /** It asks for something secret (a key, a password): typed hidden, never kept or logged. */
  readonly secret: boolean;
  /** Nothing to choose or type: the tool only waits for Enter to go on. */
  readonly enter: boolean;
}

export type SignInFailure =
  /** The command ended with an error of its own (`detail`, `exitCode`). */
  | 'exit'
  /** It ended, and the tool still says nobody is signed in. */
  | 'notSignedIn'
  /** Nobody finished in the time the tool's sign-in lasts. */
  | 'timeout'
  /** It could not be started. */
  | 'notStarted'
  /** It asked for something that can only be answered in a terminal. */
  | 'terminal';

export interface SignIn {
  readonly providerId: string;
  /** Where it signs in: `OWN_HOME`, or an account the person added (`AccountHome.id`). */
  readonly homeId: string;
  readonly phase: SignInPhase;
  readonly startedAt: number;
  /** The page the tool opened or named for the person, `https` only. */
  readonly url: string | null;
  /** A code the tool printed for the person to enter on that page. */
  readonly code: string | null;
  readonly question: SignInQuestion | null;
  readonly failure: SignInFailure | null;
  /** What the tool printed last, its addresses masked: behind Details after a failure. */
  readonly detail: string | null;
  /** Its exit code, when it ended by itself. */
  readonly exitCode: number | null;
}

/** How a tool signs in from the app. */
export interface SignInWay {
  readonly providerId: string;
  /**
   * `app`: the app runs the command in the background and shows what it needs. `terminal`: the
   * tool signs in where the app cannot answer it (`why`), so the person runs it in a terminal.
   */
  readonly kind: 'app' | 'terminal';
  /** Why a `terminal` way: the tool asks which provider and usually for a key, not an account. */
  readonly why: 'providers' | null;
  /** The sign-in command as a person types it. */
  readonly command: string;
  /** Its sign-out, as a person types it; `null` when the tool has none. */
  readonly signOut: string | null;
}

/** A name the person gave one of their accounts. */
export interface AccountLabel {
  readonly providerId: string;
  /** `accountKey()` of the account: never the address itself. */
  readonly key: string;
  readonly label: string;
}

/**
 * The tool's own home: where the person's terminal signs in and keeps its settings and history.
 * The app never moves, copies or changes it.
 */
export const OWN_HOME = 'own';

/**
 * The tools that can keep a second account apart: a home of its own, moved with one variable
 * (Claude Code's `CLAUDE_CONFIG_DIR`, Codex's `CODEX_HOME`, Grok's `GROK_HOME`), the sign-in
 * kept inside it; or, for the tools in `STORE_TOOLS`, the same home with the sign-in in another
 * store. The search behind this list is in the lanes' reports.
 */
export const HOME_TOOLS: readonly string[] = ['claude', 'codex', 'grok', 'antigravity'];

/**
 * Tools whose added account is the tool's own home, settings and conversations, with its sign-in
 * in a second store: Antigravity keeps the person's own in the credential store and, with
 * `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`, another in a file. Two stores, so one added account; it is
 * removed by deleting that file, never with the tool's sign-out (which clears the credential store).
 */
export const STORE_TOOLS: readonly string[] = ['antigravity'];

export function canAddAccount(providerId: string): boolean {
  return HOME_TOOLS.includes(providerId);
}

/** Whether another account of the tool can be added, beside the ones already added. */
export function canAddAnother(providerId: string, homes: readonly AccountHome[]): boolean {
  if (!canAddAccount(providerId)) return false;
  if (!STORE_TOOLS.includes(providerId)) return true;
  return !homes.some((home) => home.providerId === providerId && !home.removed);
}

/** An account the person added: a home of its own inside the app's data folder. */
export interface AccountHome {
  readonly id: string;
  readonly providerId: string;
  readonly createdAt: number;
  /**
   * Removed: signed out and its folder deleted. Kept so its conversations can say why they cannot
   * go on.
   */
  readonly removed: boolean;
  /** Who is signed in there, as the tool said when last asked. */
  readonly state: 'checking' | 'ready' | 'signedOut' | 'error';
  /** The account as the tool names it (an address is drawn half hidden). */
  readonly account: string | null;
  /** The plan, in the tool's own words. */
  readonly plan: string | null;
  /** Why it is not ready, in the tool's or the app's words. */
  readonly reason: string | null;
  /**
   * Its plan usage, as the tool reports it for this account alone (never the tool's own
   * account's figure); `null` until it is read. Its usage key is `${providerId}:${id}`.
   */
  readonly limits: ProviderLimits | null;
}

/** The key an account's usage is kept under: the tool's id for its own, `tool:home` for one added. */
export function usageKey(providerId: string, homeId: string = OWN_HOME): string {
  return homeId === OWN_HOME ? providerId : `${providerId}:${homeId}`;
}

/** The account in use of each tool, by tool id; a tool not listed uses its own. */
export type AccountDefaults = Readonly<Record<string, string>>;

export interface AccountsDomain {
  methods: {
    /** How each loaded tool signs in from the app. */
    ways: { params: undefined; result: readonly SignInWay[] };
    /** The sign-ins under way. */
    signIns: { params: undefined; result: readonly SignIn[] };
    /**
     * Starts the tool's sign-in, in its own home or in an added account's (`homeId`, own when
     * left out); the one already under way there when there is one.
     */
    signIn: { params: { providerId: string; homeId?: string }; result: SignIn };
    /** Types the person's answer to the tool's question (never logged). */
    answer: { params: { providerId: string; homeId?: string; answer: string }; result: void };
    /** Stops the sign-in with everything it started. */
    cancel: { params: { providerId: string; homeId?: string }; result: void };
    /** Opens the page the tool named in the system's browser. */
    openPage: { params: { providerId: string; homeId?: string }; result: void };
    /** Puts a failed sign-in away. */
    dismiss: { params: { providerId: string; homeId?: string }; result: void };
    labels: { params: undefined; result: readonly AccountLabel[] };
    /** Names an account; an empty name takes the name away. */
    setLabel: {
      params: { providerId: string; key: string; label: string };
      result: readonly AccountLabel[];
    };
    /** The accounts the person added, removed ones too. */
    homes: { params: undefined; result: readonly AccountHome[] };
    /** Makes a home for another account of a tool in `HOME_TOOLS` and starts its sign-in there. */
    addHome: { params: { providerId: string }; result: AccountHome };
    /**
     * Signs an added account out with the tool's own command in its home, then deletes that home:
     * only the folder the app made. Its conversations stay readable.
     */
    removeHome: { params: { homeId: string }; result: void };
    /** Asks the tool again who is signed in to an added account. */
    checkHome: { params: { homeId: string }; result: AccountHome };
    /** The account in use of each tool with added accounts. */
    defaults: { params: undefined; result: AccountDefaults };
    /**
     * Uses this account of the tool (`OWN_HOME` or an added one) for every new turn, in every
     * conversation, agent and routine; a turn already running ends on the one it began with.
     */
    setDefault: { params: { providerId: string; homeId: string }; result: AccountDefaults };
    /**
     * Asks the tools again for the usage of the added accounts (one, or every one) whose last ask
     * is older than `maxAgeMs` (a minute when left out), each in its own home and never by a
     * turn. The answer arrives as `homesChanged`. The window asks only while it shows.
     */
    refreshUsage: {
      params: { homeId?: string; maxAgeMs?: number } | undefined;
      result: void;
    };
  };
  events: {
    /** A sign-in moved on. */
    signInChanged: SignIn;
    /** A sign-in is over: someone is signed in, or it was cancelled or put away. */
    signInEnded: {
      readonly providerId: string;
      readonly homeId: string;
      readonly signedIn: boolean;
    };
    labelsChanged: readonly AccountLabel[];
    homesChanged: readonly AccountHome[];
    defaultsChanged: AccountDefaults;
  };
}

// ------------------------------------------------------------------ addresses

const ADDRESS = /^([^\s@]+)@([^\s@]+\.[^\s@]+)$/;

export function isAddress(text: string): boolean {
  return ADDRESS.test(text.trim());
}

function parts(text: string): { local: string; domain: string } | null {
  const match = ADDRESS.exec(text.trim());
  if (match === null) return null;
  return { local: match[1] ?? '', domain: match[2] ?? '' };
}

function sharedStart(a: string, b: string): number {
  let at = 0;
  while (at < a.length && at < b.length && a[at]?.toLowerCase() === b[at]?.toLowerCase()) at++;
  return at;
}

/**
 * `ju…@example.com`: the first characters and the domain, enough to tell two accounts apart and
 * not enough to read over a shoulder. A third of the name is kept (one to three characters);
 * more of its beginning only when another of `others` on the same domain would otherwise read
 * the same, and never the whole name. Text that is not an address is returned as it is.
 */
export function maskAddress(text: string, others: readonly string[] = []): string {
  const own = parts(text);
  if (own === null) return text;
  const { local, domain } = own;
  let shown = Math.min(3, Math.max(1, Math.floor(local.length / 3)));
  for (const other of others) {
    const them = parts(other);
    if (them === null || them.domain.toLowerCase() !== domain.toLowerCase()) continue;
    if (them.local.toLowerCase() === local.toLowerCase()) continue;
    shown = Math.max(shown, sharedStart(local, them.local) + 1);
  }
  shown = Math.min(shown, local.length - 1);
  return `${local.slice(0, Math.max(0, shown))}…@${domain}`;
}

// ----------------------------------------------------------------------- keys

/** FNV-1a over UTF-16 units, 32 bits, from a given start. */
function fnv(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The key an account's name is kept under: the same for the same account after a restart and
 * after it signs out and in again. An account the tool names by its address is keyed by a hash
 * of the tool and the address (the address itself is never stored); an account the tool does
 * not name is keyed by its home: the tool's own, or the one the app made for it.
 */
export function accountKey(
  providerId: string,
  label: string | null,
  homeId: string = OWN_HOME,
): string {
  const own = label === null ? null : parts(label);
  // An added account the tool does not name is that home's own.
  if (own === null) return homeId === OWN_HOME ? 'home' : `home:${homeId}`;
  const text = `${providerId}\n${own.local.toLowerCase()}@${own.domain.toLowerCase()}`;
  return `mail:${fnv(text, 0x811c9dc5)}${fnv(text, 0x050c5d1f)}`;
}

/** A name as it is kept: trimmed, one line, at most `ACCOUNT_LABEL_MAX` characters. */
export function cleanLabel(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, ACCOUNT_LABEL_MAX)
    .trim();
}
