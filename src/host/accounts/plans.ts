/**
 * How each coding tool signs in, and signs out, from the app: its own command, exactly as a
 * person types it, started from the executable the driver found (`ProviderStatus.path`) with the
 * environment its driver uses (each tool's switch for its own updater on: a sign-in never
 * updates a tool).
 *
 * Read on this computer on 2026-12-14 from each tool's help at its installed version, the text
 * in its installed files, and its maker's pages (the table below).
 *
 * Then run, on 2026-12-15: each sign-in below was started as the app starts it (this plan, the
 * runner's start line and pipes; `scripts/signin-real.ts`) in a scratch home, recorded up to the
 * address it prints, and stopped by its process id with its children; no sign-in was finished,
 * so what a tool prints once signed in is still the documented line. What they printed is in
 * `scripts/lib/signin-shapes.json`, and the stand-ins print it. Seen:
 *  - Claude Code 2.1.347: opens the browser itself (a loopback port), prints "If the browser
 *    didn't open, visit:" and a claude.ai address whose page ends on a code to paste back, then
 *    "Paste code here if prompted > ". It reads that code from its input a line at a time; a
 *    line it does not take gets "That doesn't look like the full code…" on its error stream, and
 *    it reads the next. `--claudeai` prints the same.
 *  - Codex 0.177.4: opens the browser itself, all on its error stream; listens on
 *    `localhost:1455`; a second `codex login` while one runs cancels the first ("Error logging
 *    in: Login cancelled", exit 1), so one runs at a time (`alone`).
 *  - Grok 1.0.112: "Open this URL to sign in:" and an auth.x.ai address on its error stream,
 *    opens the browser itself, a loopback port of its choice; asks nothing.
 *  - Cursor 2026.09.02: "Open a browser and navigate to this link: …" (with `NO_OPEN_BROWSER`,
 *    its own switch; without it the address follows "If your browser didn't open, use this
 *    link:"), then polls; no port.
 *  - Antigravity 1.5.31: "Opening your browser to sign in with Google…", the address, "Waiting
 *    for sign-in to complete…", a loopback port of its choice; asks nothing through a pipe (its
 *    "Select login method" belongs to its full-screen interface).
 * Every address answered its maker's sign-in page (HTTP 200). Every port was free after the stop.
 *
 * | Tool | Version | Sign-in | What it does, as documented | Sign-out |
 * |---|---|---|---|---|
 * | Claude Code | 2.1.347 | `claude auth login` ("Sign in to your Anthropic account"; `--claudeai` is the default, `--console`, `--sso`, `--email`) | opens the browser; "If your browser didn't open, visit:" and the address; may ask "Paste code here if prompted >" when the browser shows a code; "Login successful." (code.claude.com/docs/en/authentication, read 2026-12-14; the installed binary's text) | `claude auth logout` |
 * | Codex | 0.177.4 | `codex login` | starts a local server for the browser's return (`localhost:1455`), opens the browser, prints "If your browser did not open, navigate to this URL to authenticate:" and the address, then "Successfully logged in" (learn.chatgpt.com/docs/auth, read 2026-12-14; the installed binary's text). `--device-auth` prints an address and "Enter this one-time code (expires in 15 minutes)" | `codex logout` |
 * | Grok | 1.0.112 | `grok login` ("Sign in to Grok"; `--oauth` forces the browser, `--device-auth` a code) | browser by default where there is one; with a code, "prints a URL and a short user code" and polls until confirmed (docs.grok.com/build/enterprise, read 2026-12-14); "Signed in as …" | `grok logout` ("Sign out and clear cached credentials") |
 * | Cursor | 2026.09.02-c22c1a3 | `agent login` ("Authenticate with Cursor. Set NO_OPEN_BROWSER to disable browser opening") | "Authenticating with Cursor..." with the address, polls, then "Logged in as …" (its installed files) | `agent logout` |
 * | Antigravity | 1.5.30 | `agy login` ("Sign in to your account"; `--no-browser` prints the address and asks for the code instead) | "Opening browser for Google sign-in:" and the address; may first ask "Select login method:"; "Signed in." (its installed binary's text). `agy login --status` exits 0 when signed in | `agy logout` |
 * | OpenCode | 1.19.6 | `opencode auth login` ("log in to a provider") | asks which provider, then the method, and most providers ask for a key | `opencode auth logout` |
 *
 * OpenCode is the one the app does not drive: it signs in to a provider of the person's choice,
 * from a list read with the arrows, and most providers ask for a key rather than an account. It
 * keeps the way that works: its command, run in a terminal (`kind: 'terminal'`). Any tool whose
 * sign-in turns out to read a terminal of its own ends with the same offer.
 *
 * How long a sign-in may wait for the person: fifteen minutes, the life of Codex's one-time code
 * (the only one a maker states); the browser flows state none. A choice of the app.
 */
import { lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { SignInWay } from '../../shared/accounts';
import type { ProviderStatus } from '../../shared/sessions';
import { toolEnvironment } from '../sessions/drivers/claude/process';
import type { Launch } from '../toolUpdates/plans';
import {
  claudeIdentityFile,
  giveBackOnce,
  LINK_SPECS,
  linkHome,
  ownHomeOf,
  shareMcpServers,
} from './links';

export const SIGN_IN_LIMIT_MS = 15 * 60_000;

export interface SignInPlan {
  readonly way: SignInWay;
  /** What runs; `null` for a way the person takes in a terminal. */
  readonly launch: Launch | null;
  readonly env: Readonly<Record<string, string>>;
  readonly limitMs: number;
  /**
   * Its sign-in listens on a fixed port, so one runs at a time across the tool's accounts:
   * Codex on `localhost:1455`, where a second start cancels the first (seen 2026-12-15).
   */
  readonly alone?: boolean;
}

/** Each tool's own switch for its updater, as its driver sets it. */
const NO_UPDATE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  claude: { DISABLE_AUTOUPDATER: '1' },
  grok: { GROK_DISABLE_AUTOUPDATER: '1' },
  antigravity: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  opencode: { OPENCODE_DISABLE_AUTOUPDATE: 'true' },
};

function underNodeModules(path: string): boolean {
  return /[\\/]node_modules[\\/]/i.test(path);
}

function app(
  providerId: string,
  launch: Launch,
  typed: { command: string; signOut: string | null },
  extra: Readonly<Record<string, string>> = {},
): SignInPlan {
  return {
    way: { providerId, kind: 'app', why: null, ...typed },
    launch,
    env: toolEnvironment({ ...(NO_UPDATE[providerId] ?? {}), ...extra }),
    limitMs: SIGN_IN_LIMIT_MS,
  };
}

/**
 * How a loaded tool signs in from the app; `null` for a tool the app knows no sign-in of, or one
 * it cannot start (not installed, no path).
 */
export function signInPlan(provider: ProviderStatus): SignInPlan | null {
  const id = provider.id;
  if (id === 'opencode') {
    return {
      way: {
        providerId: id,
        kind: 'terminal',
        why: 'providers',
        command: 'opencode auth login',
        signOut: 'opencode auth logout',
      },
      launch: null,
      env: {},
      limitMs: SIGN_IN_LIMIT_MS,
    };
  }
  const path = provider.path;
  if (path === null || provider.state === 'notInstalled') return null;
  switch (id) {
    case 'claude':
      return app(
        id,
        { file: path, args: ['auth', 'login'] },
        { command: 'claude auth login', signOut: 'claude auth logout' },
      );
    case 'codex':
      return {
        ...app(
          id,
          { file: path, args: ['login'] },
          { command: 'codex login', signOut: 'codex logout' },
          // What its npm launcher tells the native program.
          underNodeModules(path) ? { CODEX_MANAGED_BY_NPM: '1' } : {},
        ),
        alone: true,
      };
    case 'grok':
      return app(
        id,
        { file: path, args: ['login'] },
        { command: 'grok login', signOut: 'grok logout' },
      );
    case 'cursor':
      // The version's own `node.exe` on its `index.js`, as its launcher starts it.
      return app(
        id,
        { file: path, args: [join(dirname(path), 'index.js'), '--disable-auto-update', 'login'] },
        { command: 'agent login', signOut: 'agent logout' },
        { CURSOR_INVOKED_AS: 'agent' },
      );
    case 'antigravity':
      return app(
        id,
        { file: path, args: ['login'] },
        { command: 'agy login', signOut: 'agy logout' },
      );
    default:
      return null;
  }
}

// ------------------------------------------------------------------ added accounts

/**
 * The variable each tool's maker documents for moving its home, and so for keeping a second
 * account apart (read 2026-12-14; the quotes are in the lane's report):
 *  - Claude Code: `CLAUDE_CONFIG_DIR` — "give each account its own configuration directory";
 *    on Windows its `.credentials.json` is kept "under that directory instead". A Console
 *    sign-in without a key is kept outside it, so an added account signs in with `--claudeai`.
 *  - Codex: `CODEX_HOME`, "the root for Codex state, including config, auth…"; its sign-in is
 *    `auth.json` there, or the credential store under a key made from that folder's path. The
 *    folder must exist first and never changes once made.
 *  - Grok: `GROK_HOME`, "Home for config, auth, sessions, skills, plugins, and logs". Its own
 *    program file runs there, never its npm launcher (which would unpack a copy into it).
 *
 * Everything but the sign-in is the tool's own home, linked (`links.ts`). Codex's state databases
 * follow `CODEX_SQLITE_HOME`, set to its own home so there is one. Grok 1.0.112 reads its sign-in
 * from `GROK_AUTH_PATH` (undocumented): with its own home and that variable pointing at a missing
 * file, its agent offers no `cached_token` sign-in (and `defaultAuthMethodId` is null), as in an
 * empty home, where its own sign-in offers it (read on this computer, 2026-12-15). So an added
 * Grok account runs in Grok's own home with only that variable; its sign-in and sign-out also move
 * `GROK_HOME` into the added folder, so they can only ever write there.
 *
 * Antigravity has no home of a second account (`STORE_TOOLS`): its added account is the person's
 * own home with the sign-in in its second store (`AGY_FILE_STORAGE`).
 */
export const HOME_VARIABLE: Readonly<Record<string, string>> = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
  grok: 'GROK_HOME',
};

/**
 * Antigravity's second store. It keeps the person's sign-in in Windows Credential Manager (one
 * entry, `gemini:antigravity-unified`); `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` ("Using file-based
 * token storage because %s is set", its program's own line) makes it read and write a file
 * instead, in the same home: `<profile>/.gemini/antigravity-cli/antigravity-oauth-token`
 * (`AGY_STORE_FILE`). Seen on 1.5.31 (2026-12-15), in a profile made of scratch folders: a forced
 * `agy login --status` opened that file and no other (its access time; a file that is not a
 * sign-in there turns "not signed in" into "failed to load saved credentials"); with no file it
 * says nobody is in, while unforced it names the person's own account. Its whole home (settings,
 * conversations, logs) follows `USERPROFILE`; no variable moves it alone, and the app never moves
 * `USERPROFILE` (an agent's own commands would lose their homes).
 */
const AGY_FILE_STORAGE: Readonly<Record<string, string>> = {
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
};

/** Where Antigravity's second store keeps a sign-in, inside its gemini folder. */
export const AGY_STORE_FILE = ['antigravity-cli', 'antigravity-oauth-token'] as const;

/** Antigravity's gemini folder: `.gemini` in the person's profile (`USERPROFILE`). */
export function agyGeminiDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return join(env.USERPROFILE?.trim() || homedir(), '.gemini');
}

/** Where an added Grok account keeps its sign-in. */
export function grokAuthFile(folder: string): string {
  return join(folder, 'auth.json');
}

/**
 * The environment a tool runs in for an added account (its turns, who is signed in, its usage);
 * `null` for a tool with none.
 */
export function homeEnvironment(
  providerId: string,
  folder: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Readonly<Record<string, string>> | null {
  switch (providerId) {
    case 'claude':
      return { CLAUDE_CONFIG_DIR: folder };
    case 'codex': {
      const own = env.CODEX_SQLITE_HOME?.trim() || ownHomeOf(LINK_SPECS.codex ?? CODEX_SPEC, env);
      return { CODEX_HOME: folder, CODEX_SQLITE_HOME: own };
    }
    case 'grok':
      return { GROK_AUTH_PATH: grokAuthFile(folder) };
    case 'antigravity':
      // The person's own home, the sign-in in its second store (`AGY_FILE_STORAGE`).
      return { ...AGY_FILE_STORAGE };
    default:
      return null;
  }
}

/** The environment of an added account's sign-in and sign-out: only ever writes in its folder. */
export function homeSignInEnvironment(
  providerId: string,
  folder: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Readonly<Record<string, string>> | null {
  if (providerId === 'grok') return { GROK_HOME: folder, GROK_AUTH_PATH: grokAuthFile(folder) };
  return homeEnvironment(providerId, folder, env);
}

const CODEX_SPEC = { variable: 'CODEX_HOME', defaultHome: '.codex' };

/**
 * Before each start of a tool in an added account: its folder linked to the tool's own home again
 * (Claude Code also gets the person's own MCP servers), or, for Grok, a folder from before the
 * links giving its conversations back once.
 */
export function prepareHome(
  providerId: string,
  folder: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const spec = LINK_SPECS[providerId];
  if (spec !== undefined) {
    linkHome(spec, ownHomeOf(spec, env), folder);
    if (providerId === 'claude') {
      shareMcpServers(claudeIdentityFile(env), join(folder, '.claude.json'));
    }
    return;
  }
  if (providerId === 'grok') {
    giveBackOnce(
      ['sessions'],
      ownHomeOf({ variable: 'GROK_HOME', defaultHome: '.grok' }, env),
      folder,
    );
  }
}

/** A program the app can start in a moved home as it is (Grok: its own `.exe`, not npm's). */
export function runsInHome(providerId: string, path: string): boolean {
  if (providerId !== 'grok') return true;
  return /\.exe$/i.test(path) && !underNodeModules(path);
}

/**
 * The sign-in of an added account: the tool's own command, as for its own home, with the home
 * moved to `folder`. `null` when the tool keeps one account, or cannot be started as it is.
 */
export function homeSignInPlan(provider: ProviderStatus, folder: string): SignInPlan | null {
  const home = homeSignInEnvironment(provider.id, folder);
  const path = provider.path;
  if (home === null || path === null || provider.state === 'notInstalled') return null;
  if (!runsInHome(provider.id, path)) return null;
  const own = signInPlan(provider);
  if (own === null || own.launch === null) return null;
  const launch =
    provider.id === 'claude' ? { file: path, args: ['auth', 'login', '--claudeai'] } : own.launch;
  return {
    ...own,
    way:
      provider.id === 'claude' ? { ...own.way, command: 'claude auth login --claudeai' } : own.way,
    launch,
    env: { ...own.env, ...home },
  };
}

/** The sign-out of an added account: the tool's own command, in that home. */
export function homeSignOut(
  provider: ProviderStatus,
  folder: string,
): { launch: Launch; env: Readonly<Record<string, string>> } | null {
  const home = homeSignInEnvironment(provider.id, folder);
  const path = provider.path;
  if (home === null || path === null || provider.state === 'notInstalled') return null;
  if (!runsInHome(provider.id, path)) return null;
  // Antigravity's `logout` "clear[s] saved credentials from the keyring", where the person's own
  // sign-in is: never run. Its added account is removed by deleting its store's file.
  if (provider.id === 'antigravity') return null;
  const own = signInPlan(provider);
  if (own === null) return null;
  const args = provider.id === 'claude' ? ['auth', 'logout'] : ['logout'];
  return { launch: { file: path, args }, env: { ...own.env, ...home } };
}

/**
 * Removes the sign-in of a tool's second store (`STORE_TOOLS`): exactly the one file the store
 * keeps it in (`AGY_STORE_FILE`), inside `gemini` (the tool's gemini folder), never anything
 * else and never by the tool's sign-out. A file that is not there is already removed. Refused when
 * the file, by its real path, is not inside the real gemini folder, or is not a plain file.
 */
export function removeStoreSignIn(gemini: string): void {
  const file = join(gemini, ...AGY_STORE_FILE);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (!stat.isFile()) throw new Error('The sign-in to remove is not a plain file, so it was kept');
  const root = realpathSync.native(gemini);
  const real = realpathSync.native(file);
  const path = relative(root, real);
  if (path.toLowerCase() !== join(...AGY_STORE_FILE).toLowerCase() || isAbsolute(path)) {
    throw new Error('The sign-in to remove is not where the tool keeps it, so it was kept');
  }
  unlinkSync(file);
}
