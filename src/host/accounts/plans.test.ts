import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import {
  agyGeminiDir,
  homeEnvironment,
  homeSignInPlan,
  homeSignOut,
  removeStoreSignIn,
  runsInHome,
  signInPlan,
} from './plans';
import { signInStandInsOf, standInSignIn } from './test-hooks';

function tool(id: string, path: string | null, state: ProviderStatus['state'] = 'signedOut') {
  return {
    id,
    name: id,
    state,
    reason: null,
    version: '1.0.0',
    path,
    account: null,
    capabilities: [],
    missing: {},
  } satisfies ProviderStatus;
}

describe('signInPlan', () => {
  it('runs each tool’s own sign-in from the program its driver found, as a person types it', () => {
    const cases: [string, string, string[], string][] = [
      ['claude', 'C:\\Users\\a\\.local\\bin\\claude.exe', ['auth', 'login'], 'claude auth login'],
      [
        'codex',
        'C:\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe',
        ['login'],
        'codex login',
      ],
      ['grok', 'C:\\Users\\a\\.grok\\bin\\grok.exe', ['login'], 'grok login'],
      ['antigravity', 'C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe', ['login'], 'agy login'],
    ];
    for (const [id, path, args, command] of cases) {
      const plan = signInPlan(tool(id, path));
      expect(plan?.launch).toEqual({ file: path, args });
      expect(plan?.way).toMatchObject({ providerId: id, kind: 'app', command });
    }
  });

  it('starts Cursor’s own runtime on its script, with its updater off', () => {
    const node =
      'C:\\Users\\a\\AppData\\Local\\cursor-agent\\versions\\2026.09.02-c22c1a3\\node.exe';
    const plan = signInPlan(tool('cursor', node));
    expect(plan?.launch).toEqual({
      file: node,
      args: [
        'C:\\Users\\a\\AppData\\Local\\cursor-agent\\versions\\2026.09.02-c22c1a3\\index.js',
        '--disable-auto-update',
        'login',
      ],
    });
    expect(plan?.way).toMatchObject({ command: 'agent login', signOut: 'agent logout' });
    expect(plan?.env.CURSOR_INVOKED_AS).toBe('agent');
  });

  it('keeps every tool’s updater off and none of the app’s own switches', () => {
    expect(signInPlan(tool('claude', 'C:\\c.exe'))?.env.DISABLE_AUTOUPDATER).toBe('1');
    expect(signInPlan(tool('grok', 'C:\\g.exe'))?.env.GROK_DISABLE_AUTOUPDATER).toBe('1');
    expect(signInPlan(tool('antigravity', 'C:\\a.exe'))?.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe(
      'true',
    );
    const env = signInPlan(tool('codex', 'C:\\x\\node_modules\\c.exe'))?.env ?? {};
    expect(env.CODEX_MANAGED_BY_NPM).toBe('1');
    expect(Object.keys(env).some((key) => key.toUpperCase().startsWith('COMPLOT_'))).toBe(false);
  });

  it('leaves OpenCode to a terminal, saying why, and knows no sign-in of a tool it cannot start', () => {
    expect(signInPlan(tool('opencode', 'C:\\o.exe'))).toMatchObject({
      launch: null,
      way: { kind: 'terminal', why: 'providers', command: 'opencode auth login' },
    });
    expect(signInPlan(tool('codex', null))).toBeNull();
    expect(signInPlan(tool('claude', 'C:\\c.exe', 'notInstalled'))).toBeNull();
    expect(signInPlan(tool('another', 'C:\\x.exe'))).toBeNull();
  });
});

describe('the stand-ins of the sign-in', () => {
  it('read from the test switch, and refuse one without a script', () => {
    const log = { error: () => undefined };
    const standIns = signInStandInsOf(
      JSON.stringify({
        tools: { codex: { script: 'C:\\s.mjs', args: ['page', 'C:\\d'] } },
        limitMs: 500,
      }),
      log,
    );
    expect(standIns?.tools.codex).toEqual({ script: 'C:\\s.mjs', args: ['page', 'C:\\d'] });
    const plan = standInSignIn(
      'codex',
      standIns?.tools.codex ?? { script: '', args: [] },
      standIns ?? { tools: {} },
    );
    expect(plan.launch).toEqual({ file: process.execPath, args: ['C:\\s.mjs', 'page', 'C:\\d'] });
    expect(plan.limitMs).toBe(500);
    expect(signInStandInsOf(JSON.stringify({ tools: { codex: {} } }), log)).toBeNull();
    expect(signInStandInsOf(undefined, log)).toBeNull();
  });
});

describe('an added account’s sign-in and sign-out', () => {
  const HOME = 'C:\\data\\accounts\\x\\a1b2c3d4';

  it('runs the same program in the home its maker documents, and nothing else changes', () => {
    const claude = homeSignInPlan(tool('claude', 'C:\\Users\\a\\.local\\bin\\claude.exe'), HOME);
    // A claude.ai sign-in: a Console one without a key is kept outside the folder.
    expect(claude?.launch?.args).toEqual(['auth', 'login', '--claudeai']);
    expect(claude?.env.CLAUDE_CONFIG_DIR).toBe(HOME);
    expect(claude?.env.DISABLE_AUTOUPDATER).toBe('1');
    expect(claude?.way.command).toBe('claude auth login --claudeai');

    const codexPath =
      'C:\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';
    const codex = homeSignInPlan(tool('codex', codexPath), HOME);
    expect(codex?.launch).toEqual({ file: codexPath, args: ['login'] });
    expect(codex?.env.CODEX_HOME).toBe(HOME);
    expect(codex?.env.CODEX_MANAGED_BY_NPM).toBe('1');

    const grokPath = 'C:\\Users\\a\\.grok\\bin\\grok.exe';
    const grok = homeSignInPlan(tool('grok', grokPath), HOME);
    expect(grok?.launch).toEqual({ file: grokPath, args: ['login'] });
    expect(grok?.env.GROK_HOME).toBe(HOME);
    // Wherever Grok writes its sign-in, it is inside the added folder.
    expect(grok?.env.GROK_AUTH_PATH).toBe(`${HOME}\\auth.json`);
    expect(grok?.env.GROK_DISABLE_AUTOUPDATER).toBe('1');

    // The tool's own home: none of these variables.
    const own = signInPlan(tool('claude', 'C:\\Users\\a\\.local\\bin\\claude.exe'));
    expect(own?.env.CLAUDE_CONFIG_DIR).toBeUndefined();
  });

  it('signs an added Antigravity account in to its second store, in the same home', () => {
    // The file storage changes whose sign-in is read (seen on 1.5.31); nothing moves its home.
    const agyPath = 'C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe';
    const agy = homeSignInPlan(tool('antigravity', agyPath), HOME);
    expect(agy?.launch).toEqual({ file: agyPath, args: ['login'] });
    expect(agy?.way.command).toBe('agy login');
    expect(agy?.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe('1');
    expect(agy?.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true');
    for (const name of ['ANTIGRAVITY_GEMINI_DIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
      expect(agy?.env[name]).toBe(process.env[name]);
    }
    const own = signInPlan(tool('antigravity', agyPath));
    expect(own?.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
    // Its `logout` clears the credential store, where the person's own sign-in is.
    expect(homeSignOut(tool('antigravity', agyPath), HOME)).toBeNull();
  });

  it('runs a turn of an added account with only its sign-in moved', () => {
    const own = { USERPROFILE: 'C:\\Users\\a' };
    expect(homeEnvironment('claude', HOME, own)).toEqual({ CLAUDE_CONFIG_DIR: HOME });
    // One state database: the tool's own home's (or the one the person set).
    expect(homeEnvironment('codex', HOME, { CODEX_HOME: 'D:\\codex' })).toEqual({
      CODEX_HOME: HOME,
      CODEX_SQLITE_HOME: 'D:\\codex',
    });
    expect(homeEnvironment('codex', HOME, { CODEX_SQLITE_HOME: 'E:\\state' })).toEqual({
      CODEX_HOME: HOME,
      CODEX_SQLITE_HOME: 'E:\\state',
    });
    // Grok stays in its own home; only its sign-in file is the added folder's.
    expect(homeEnvironment('grok', HOME, own)).toEqual({ GROK_AUTH_PATH: `${HOME}\\auth.json` });
    // Antigravity runs in the person's own home, its sign-in read from the second store.
    expect(homeEnvironment('antigravity', HOME, own)).toEqual({
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
    });
    expect(homeEnvironment('cursor', HOME, own)).toBeNull();
  });

  it('never starts Grok’s npm launcher in a new home: it would unpack the program into it', () => {
    expect(runsInHome('grok', 'C:\\Users\\a\\.grok\\bin\\grok.exe')).toBe(true);
    expect(runsInHome('grok', 'C:\\npm\\grok.cmd')).toBe(false);
    expect(runsInHome('grok', 'C:\\npm\\node_modules\\@xai-official\\grok\\bin\\grok.exe')).toBe(
      false,
    );
    expect(homeSignInPlan(tool('grok', 'C:\\npm\\grok.cmd'), HOME)).toBeNull();
    expect(homeSignOut(tool('grok', 'C:\\npm\\grok.cmd'), HOME)).toBeNull();
  });

  it('has none for a tool that keeps one account, or one not installed', () => {
    for (const id of ['cursor', 'opencode']) {
      expect(homeSignInPlan(tool(id, 'C:\\tools\\x.exe'), HOME)).toBeNull();
      expect(homeSignOut(tool(id, 'C:\\tools\\x.exe'), HOME)).toBeNull();
    }
    expect(homeSignInPlan(tool('codex', null, 'notInstalled'), HOME)).toBeNull();
  });

  it('signs out with the tool’s own command, in that home', () => {
    const claude = homeSignOut(tool('claude', 'C:\\c\\claude.exe'), HOME);
    expect(claude?.launch.args).toEqual(['auth', 'logout']);
    expect(claude?.env.CLAUDE_CONFIG_DIR).toBe(HOME);
    const codex = homeSignOut(tool('codex', 'C:\\c\\codex.exe'), HOME);
    expect(codex?.launch.args).toEqual(['logout']);
    expect(codex?.env.CODEX_HOME).toBe(HOME);
    const grok = homeSignOut(tool('grok', 'C:\\g\\grok.exe'), HOME);
    expect(grok?.launch.args).toEqual(['logout']);
    expect(grok?.env.GROK_HOME).toBe(HOME);
  });
});

describe('removing an added Antigravity account', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  /** A scratch gemini folder like the person's: settings, conversations, the first store's flag. */
  function gemini(): string {
    const root = mkdtempSync(join(tmpdir(), 'complot-agy-store-'));
    made.push(root);
    const dir = join(root, '.gemini');
    const put = (path: string, text: string) => {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    put('settings.json', '{}');
    put('antigravity-unified-session', '');
    put('antigravity-cli/settings.json', '{"model":"own"}');
    put('antigravity-cli/conversations/c1.pb', 'own conversation');
    put('config/mcp_config.json', '{}');
    return dir;
  }
  function files(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (at: string) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) walk(path);
        else out[relative(dir, path)] = readFileSync(path, 'utf8');
      }
    };
    walk(dir);
    return out;
  }

  it('finds the gemini folder in the person’s profile', () => {
    expect(agyGeminiDir({ USERPROFILE: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\.gemini');
  });

  it('deletes exactly the second store’s file, and the rest of the home stays whole', () => {
    const dir = gemini();
    const before = files(dir);
    const store = join(dir, 'antigravity-cli', 'antigravity-oauth-token');
    writeFileSync(store, '{"label":"bruno.diaz@example.com"}');
    removeStoreSignIn(dir);
    expect(existsSync(store)).toBe(false);
    expect(files(dir)).toEqual(before);
    // Already gone: nothing to do.
    expect(() => removeStoreSignIn(dir)).not.toThrow();
    expect(files(dir)).toEqual(before);
  });

  it('keeps what is not a plain file there, or leads outside the gemini folder', () => {
    const dir = gemini();
    const store = join(dir, 'antigravity-cli', 'antigravity-oauth-token');
    mkdirSync(store);
    writeFileSync(join(store, 'inside'), 'kept');
    expect(() => removeStoreSignIn(dir)).toThrow();
    expect(readFileSync(join(store, 'inside'), 'utf8')).toBe('kept');

    // Its folder a link to another place: the file there is not this store's.
    const other = gemini();
    const elsewhere = join(other, '..', 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'antigravity-oauth-token'), 'not this one');
    rmSync(join(other, 'antigravity-cli'), { recursive: true });
    symlinkSync(elsewhere, join(other, 'antigravity-cli'), 'junction');
    expect(() => removeStoreSignIn(other)).toThrow();
    expect(readFileSync(join(elsewhere, 'antigravity-oauth-token'), 'utf8')).toBe('not this one');
  });
});
