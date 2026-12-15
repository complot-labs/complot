import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import { signInPlan } from './plans';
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
