/**
 * How each coding tool signs in, and signs out, from the app: its own command, exactly as a
 * person types it, started from the executable the driver found (`ProviderStatus.path`) with the
 * environment its driver uses (each tool's switch for its own updater on: a sign-in never
 * updates a tool).
 *
 * Read on this computer on 2026-12-14 from each tool's help at its installed version, the text
 * in its installed files, and its maker's pages. No sign-in or sign-out was run: every flow the
 * app drives is proven against the stand-ins of `test-hooks.ts`, which print these shapes.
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
import { dirname, join } from 'node:path';
import type { SignInWay } from '../../shared/accounts';
import type { ProviderStatus } from '../../shared/sessions';
import { toolEnvironment } from '../sessions/drivers/claude/process';
import type { Launch } from '../toolUpdates/plans';

export const SIGN_IN_LIMIT_MS = 15 * 60_000;

export interface SignInPlan {
  readonly way: SignInWay;
  /** What runs; `null` for a way the person takes in a terminal. */
  readonly launch: Launch | null;
  readonly env: Readonly<Record<string, string>>;
  readonly limitMs: number;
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
      return app(
        id,
        { file: path, args: ['login'] },
        { command: 'codex login', signOut: 'codex logout' },
        // What its npm launcher tells the native program.
        underNodeModules(path) ? { CODEX_MANAGED_BY_NPM: '1' } : {},
      );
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
