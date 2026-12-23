import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { RequestAnswer } from '../../../../shared/sessions';
import { planWindowName } from '../../../../shared/wording';
import type { DriverContext, DriverEvent, ProviderDriver, SessionOptions } from '../../driver';
import {
  DISPOSE_BOUND_MS,
  driverContract,
  harmlessTool,
  isRunning,
  recorder,
} from '../contract.test-suite';
import { settlesWithin } from '../lifecycle';
import { type ClaudeDeps, ClaudeDriver, planName } from '.';
import {
  catalogFrom,
  controlsFor,
  NO_TOOL_SETTINGS,
  parseModes,
  toolSettingsFrom,
} from './catalog';
import { readReplay, replayedClaudeDriver } from './dev-replay';
import {
  type FixtureSession,
  type ReplayLog,
  replayFactory,
  replayLog,
  sanitize,
} from './fixtures';
import { ClaudeLimits, readUsage } from './limits';
import { ClaudeMapper } from './mapper';
import { runOnce, toolEnvironment } from './process';
import { offers, type QueryFactory, userMessage } from './session';
import { claudeStrings } from './strings';
import { askedOf } from './tools';

// ------------------------------------------------------------------ fixtures

function fixture(name: string): FixtureSession[] {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as FixtureSession[];
}

const HELP = `Options:
  --permission-mode <mode>              Permission mode to use for the session
                                        (choices: "acceptEdits", "auto",
                                        "bypassPermissions", "manual",
                                        "dontAsk", "plan")
  --model <model>                       Model for the current session`;

const MODELS = [
  {
    value: 'default',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Default (recommended)',
    description: 'Opus 5.5 · Best for everyday, complex tasks',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supportsAutoMode: true,
  },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Opus 5.5',
    description: 'For complex work and everyday tasks',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supportsAutoMode: true,
  },
  {
    value: 'haiku',
    resolvedModel: 'claude-haiku-5-5',
    displayName: 'Haiku 5.5',
    description: 'Fastest for quick answers',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsAutoMode: true,
  },
  {
    value: 'claude-haiku-4-5-20251001',
    displayName: 'Haiku 4.5',
    description: 'Older',
  },
];

interface FakeTool {
  auth?: Record<string, unknown> | 'broken';
  located?: boolean;
  settings?: Record<string, unknown>;
  /** The tool's usage report; absent, the tool has no such request. */
  usage?: () => unknown;
}

function fakeDeps(sessions: FixtureSession[], log?: ReplayLog, tool: FakeTool = {}): ClaudeDeps {
  const auth = tool.auth ?? {
    loggedIn: true,
    authMethod: 'claude.ai',
    apiProvider: 'firstParty',
    subscriptionType: 'max',
    planTier: 'max_20x',
    orgName: "person@example.com's Organization",
  };
  return {
    locate: () =>
      tool.located === false
        ? { found: false, overrideMissing: null }
        : { found: true, path: 'C:/tools/claude.exe' },
    run: async (_exe, args) => {
      if (args[0] === '--version')
        return { code: 0, stdout: '2.1.337 (Claude Code)\n', stderr: '' };
      if (args[0] === '--help') return { code: 0, stdout: HELP, stderr: '' };
      return { code: 0, stdout: auth === 'broken' ? 'nope' : JSON.stringify(auth), stderr: '' };
    },
    loadSdk: async () => ({
      query: replayFactory(sessions, log, MODELS, tool.usage),
      resolveSettings: async () => ({ effective: tool.settings ?? {} }),
    }),
  };
}

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function context(): DriverContext {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-claude-'));
  cleanup.push(() => rmSync(cacheDir, { recursive: true, force: true }));
  return {
    cacheDir,
    executableOverride: null,
    language: 'en',
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
}

const SCENARIOS = {
  tiny: () => fixture('tiny'),
  interrupt: () => fixture('interrupt'),
  resume: () => [...fixture('tiny'), ...fixture('resume')],
};

/** Each replayed query stands for one process of the tool: started when made, gone when closed. */
const queries = new WeakMap<ProviderDriver, { started: number; running: number }>();

function countedDeps(sessions: FixtureSession[]): {
  deps: ClaudeDeps;
  count: { started: number; running: number };
} {
  const count = { started: 0, running: 0 };
  const deps = fakeDeps(sessions);
  return {
    count,
    deps: {
      ...deps,
      loadSdk: async () => {
        const sdk = await deps.loadSdk();
        return {
          ...sdk,
          query: (params) => {
            const query = sdk.query(params);
            count.started++;
            count.running++;
            let open = true;
            return {
              ...query,
              close: () => {
                if (open) count.running--;
                open = false;
                query.close();
              },
            };
          },
        };
      },
    },
  };
}

driverContract({
  name: 'claude (recorded)',
  create: (ctx, scenario) => {
    const { deps, count } = countedDeps(SCENARIOS[scenario]());
    const driver = new ClaudeDriver(ctx, deps);
    queries.set(driver, count);
    return driver;
  },
  processes: (driver) => ({ ...(queries.get(driver) ?? { started: 0, running: 0 }) }),
  cwd: '<cwd>',
  controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
  prompts: {
    tiny: 'Reply with the single word: hello',
    long: 'Count from 1 to 300, one number per line.',
    resume: 'Which single word did you reply with in your previous answer?',
  },
});

// -------------------------------------------------------------------- driver

describe('claude driver', () => {
  it('probes version, plan and limits support without showing an email', async () => {
    const driver = new ClaudeDriver(context(), fakeDeps([]));
    const probe = await driver.probe();
    expect(probe).toMatchObject({
      state: 'ready',
      version: '2.1.337',
      path: 'C:/tools/claude.exe',
      account: { label: null, plan: 'Claude Ultra' },
    });
    expect(probe.capabilities).toContain('limits');
    expect(JSON.stringify(probe)).not.toContain('@');
  });

  it('names the account by the address its status gives, for the interface to half hide', async () => {
    // `claude auth status --json` on 2.1.347 carries `email`; the value here is invented.
    const driver = new ClaudeDriver(
      context(),
      fakeDeps([], undefined, {
        auth: {
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
          subscriptionType: 'pro',
          email: 'ana.lopez@example.com',
          orgName: "ana.lopez@example.com's Organization",
        },
      }),
    );
    expect((await driver.probe()).account).toEqual({
      label: 'ana.lopez@example.com',
      plan: 'Claude Pro',
    });
  });

  it('offers a mode switch in the words of the tool, never by its id', () => {
    // Claude Code 2.1.337, a Write in its careful mode: the request suggested this one
    // switch, and the card read "Allow and switch to acceptEdits".
    const offered = offers(
      [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
      claudeStrings.en,
      null,
    );
    expect(offered.map((offer) => offer.choice.label)).toEqual([
      'Allow and switch to Accept edits',
    ]);
    const spanish = offers(
      [{ type: 'setMode', mode: 'plan', destination: 'session' }],
      claudeStrings.es,
      null,
    );
    expect(spanish.map((offer) => offer.choice.label)).toEqual(['Permitir y cambiar a Plan']);
  });

  it('names each plan by the maker’s present name, Max and Ultra apart', () => {
    // `claude auth status --json` on 2.1.347, the 200-dollar plan: `"subscriptionType": "max"`,
    // `"planTier": "max_20x"`; its `--text` says "Claude Ultra account". The app said "Claude Max".
    expect(planName('max', 'max_20x')).toBe('Claude Ultra');
    expect(planName('max', 'max_5x')).toBe('Claude Max');
    expect(planName('pro')).toBe('Claude Pro');
    expect(planName('pro', 'pro')).toBe('Claude Pro');
    expect(planName('team')).toBe('Claude Team');
    expect(planName('enterprise')).toBe('Claude Enterprise');
  });

  it('never guesses between Max and Ultra, and draws an unknown value as the tool’s words', () => {
    // Without a tier the tool does not say which of the two it is: no name, never the wrong one.
    expect(planName('max')).toBeNull();
    expect(planName('max', '')).toBeNull();
    expect(planName('max', null)).toBeNull();
    // A tier or kind the app does not know is the tool's own words, never a neighbour's name.
    expect(planName('max', 'max_40x')).toBe('Max 40x');
    expect(planName('free')).toBe('Free');
    expect(planName('something_new')).toBe('Something new');
    expect(planName(undefined)).toBeNull();
    expect(planName(null)).toBeNull();
    expect(planName('  ')).toBeNull();
  });

  it('names the plan of an added account from the same function', async () => {
    const driver = new ClaudeDriver(
      context(),
      fakeDeps([], undefined, {
        auth: {
          loggedIn: true,
          authMethod: 'claude.ai',
          subscriptionType: 'max',
          planTier: 'max_5x',
          email: 'ana.lopez@example.com',
        },
      }),
    );
    expect(
      (await driver.homeAccount({ CLAUDE_CONFIG_DIR: 'C:/data/accounts/claude/a1' })).account,
    ).toEqual({ label: 'ana.lopez@example.com', plan: 'Claude Max' });
  });

  it('says why plan usage is missing, and when it is signed out or absent', async () => {
    const apiKey = new ClaudeDriver(
      context(),
      fakeDeps([], undefined, {
        auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' },
      }),
    );
    const probe = await apiKey.probe();
    expect(probe.capabilities).not.toContain('limits');
    expect(probe.missing.limits).toBe(claudeStrings.en.limitsApiKey);

    const out = new ClaudeDriver(context(), fakeDeps([], undefined, { auth: { loggedIn: false } }));
    expect(await out.probe()).toMatchObject({
      state: 'signedOut',
      reason: claudeStrings.en.signedOut,
    });

    const absent = new ClaudeDriver(context(), fakeDeps([], undefined, { located: false }));
    expect(await absent.probe()).toMatchObject({ state: 'notInstalled', path: null });
  });

  it('reads an added account in its own configuration folder, and only there', async () => {
    const seen: (Readonly<Record<string, string>> | undefined)[] = [];
    const home = { CLAUDE_CONFIG_DIR: 'C:/data/accounts/claude/a1b2c3d4' };
    const deps = fakeDeps([], undefined, {
      auth: {
        loggedIn: true,
        authMethod: 'claude.ai',
        subscriptionType: 'pro',
        email: 'ana.lopez@example.com',
      },
    });
    const driver = new ClaudeDriver(context(), {
      ...deps,
      run: async (exe, args, options) => {
        if (args[0] === 'auth') seen.push(options.env);
        return deps.run(exe, args, options);
      },
    });
    expect(await driver.homeAccount(home)).toEqual({
      state: 'ready',
      reason: null,
      account: { label: 'ana.lopez@example.com', plan: 'Claude Pro' },
    });
    expect(seen).toEqual([home]);
    // The tool's own probe asks in the tool's own home.
    await driver.probe();
    expect(seen[1]).toBeUndefined();

    const out = new ClaudeDriver(context(), fakeDeps([], undefined, { auth: { loggedIn: false } }));
    expect(await out.homeAccount(home)).toMatchObject({ state: 'signedOut', account: null });
  });

  it('offers the tool models, exact names, no default row, and the careful mode first', async () => {
    const driver = new ClaudeDriver(context(), fakeDeps([]));
    await driver.probe();
    const controls = await driver.controls({});
    const [model, effort, mode] = controls;
    expect(model?.options.map((o) => o.label)).toEqual(['Opus 5.5', 'Haiku 5.5', 'Haiku 4.5']);
    expect(model?.value).toBe('claude-opus-5-5');
    expect(effort).toMatchObject({ label: 'Effort', value: 'high' });
    expect(effort?.options.map((o) => o.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(mode).toMatchObject({
      label: 'Permission mode',
      value: 'manual',
      defaultValue: 'manual',
    });
    expect(mode?.options.map((o) => o.id)).toEqual([
      'acceptEdits',
      'auto',
      'manual',
      'dontAsk',
      'plan',
    ]);

    const old = await driver.controls({
      model: 'claude-haiku-4-5-20251001',
      permissionMode: 'auto',
    });
    expect(old.map((c) => c.id)).toEqual(['model', 'permissionMode']);
    expect(old[1]?.options.find((o) => o.id === 'auto')?.unavailable).toBe(
      claudeStrings.en.autoModel,
    );
    expect(old[1]?.value).toBe('manual');
  });

  it('offers bypass only when the tool settings allow it, marked unrestricted', () => {
    const catalog = catalogFrom('2.1.337', MODELS, parseModes(HELP));
    const strings = claudeStrings.en;
    const hidden = controlsFor(catalog, NO_TOOL_SETTINGS, {}, strings).at(-1);
    expect(hidden?.options.some((o) => o.id === 'bypassPermissions')).toBe(false);
    const allowed = toolSettingsFrom({ skipDangerousModePermissionPrompt: true });
    const shown = controlsFor(catalog, allowed, {}, strings).at(-1);
    expect(shown?.options.find((o) => o.id === 'bypassPermissions')?.risk).toBe('unrestricted');
    const off = toolSettingsFrom({
      skipDangerousModePermissionPrompt: true,
      permissions: { disableBypassPermissionsMode: 'disable' },
      disableAutoMode: 'disable',
      effortLevel: 'medium',
    });
    const controls = controlsFor(catalog, off, {}, strings);
    expect(controls.at(-1)?.options.some((o) => o.id === 'bypassPermissions')).toBe(false);
    expect(controls.at(-1)?.options.find((o) => o.id === 'auto')?.unavailable).toBe(
      strings.autoOff,
    );
    expect(controls.find((c) => c.id === 'effort')?.value).toBe('medium');
    expect(catalog.writerModel).toBe('claude-haiku-5-5');
  });

  it('names its controls in the interface language; the values keep the words of the tool', () => {
    const catalog = catalogFrom('2.1.337', MODELS, parseModes(HELP));
    const es = controlsFor(catalog, NO_TOOL_SETTINGS, {}, claudeStrings.es);
    expect(es.map((c) => c.label)).toEqual(['Modelo', 'Esfuerzo', 'Modo de permisos']);
    const en = controlsFor(catalog, NO_TOOL_SETTINGS, {}, claudeStrings.en);
    expect(en.map((c) => c.label)).toEqual(['Model', 'Effort', 'Permission mode']);
    expect(es.map((c) => c.options.map((o) => o.label))).toEqual(
      en.map((c) => c.options.map((o) => o.label)),
    );
  });

  it('starts the installed tool with its own prompt, settings and the asked controls', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        instructions: 'Be brief.',
        toolServers: [{ name: 'memory', url: 'http://127.0.0.1:9/mcp', headers: { 'x-key': 'k' } }],
        additionalDirectories: ['C:/shared'],
      }),
    );
    cleanup.push(() => session.close());
    const options = log.options.at(-1);
    expect(options).toMatchObject({
      pathToClaudeCodeExecutable: 'C:/tools/claude.exe',
      cwd: 'C:/work',
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code', append: 'Be brief.' },
      includePartialMessages: true,
      permissionMode: 'default',
      model: 'claude-haiku-5-5',
      effort: 'low',
      mcpServers: {
        memory: { type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { 'x-key': 'k' } },
      },
      additionalDirectories: ['C:/shared'],
    });
    expect(options?.allowDangerouslySkipPermissions).toBeUndefined();
    expect(options?.resume).toBeUndefined();

    expect(await session.setControl('model', 'claude-opus-5-5')).toBe('applied');
    expect(await session.setControl('effort', 'max')).toBe('applied');
    expect(await session.setControl('permissionMode', 'manual')).toBe('applied');
    expect(await session.setControl('permissionMode', 'bypassPermissions')).toBe('restartNeeded');
    expect(log.controls).toEqual([
      ['model', 'claude-opus-5-5'],
      ['settings', { effortLevel: 'max' }],
      ['permissionMode', 'default'],
    ]);
  });

  it('lets calls to the app’s own servers through by an allow rule, and nothing else', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        toolServers: [
          { name: 'complot-memory', url: 'http://127.0.0.1:9/mcp/memory', headers: {}, own: true },
          { name: 'complot-person', url: 'http://127.0.0.1:9/mcp/person', headers: {}, own: true },
          { name: 'app-notes', url: 'https://notes.example/mcp', headers: {} },
        ],
      }),
    );
    cleanup.push(() => session.close());
    const options = log.options.at(-1);
    // The tool's own rule syntax for every tool of one server; the mode stays the careful one.
    expect(options?.allowedTools).toEqual(['mcp__complot-memory', 'mcp__complot-person']);
    expect(options?.permissionMode).toBe('default');
    expect(Object.keys(options?.mcpServers ?? {})).toEqual([
      'complot-memory',
      'complot-person',
      'app-notes',
    ]);

    // Without the app's own servers, no rule at all.
    const plain = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        toolServers: [{ name: 'app-notes', url: 'https://notes.example/mcp', headers: {} }],
      }),
    );
    cleanup.push(() => plain.close());
    expect(log.options.at(-1)?.allowedTools).toBeUndefined();
  });

  it('lets only the named looking tools of a side panel server through, by one rule each', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        toolServers: [
          {
            name: 'complot-panel',
            url: 'http://127.0.0.1:9/mcp/panel',
            headers: {},
            allowAhead: ['read', 'screenshot', 'console'],
            preload: true,
          },
        ],
      }),
    );
    cleanup.push(() => session.close());
    const options = log.options.at(-1);
    // `mcp__server__tool_name`: the installed SDK's fully qualified form. No server-wide rule,
    // so pressing and typing keep asking as the mode says; the mode itself is untouched.
    expect(options?.allowedTools).toEqual([
      'mcp__complot-panel__read',
      'mcp__complot-panel__screenshot',
      'mcp__complot-panel__console',
    ]);
    expect(options?.permissionMode).toBe('default');
    expect(options?.mcpServers?.['complot-panel']).toMatchObject({ alwaysLoad: true });
  });

  it('offers the tools of a server marked preload up front, never behind the lookup', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        toolServers: [
          {
            name: 'complot-agents',
            url: 'http://127.0.0.1:9/mcp/agents',
            headers: {},
            own: true,
            preload: true,
          },
          {
            name: 'complot-browser',
            url: 'http://127.0.0.1:9/mcp/browser',
            headers: {},
            own: true,
          },
          { name: 'app-notes', url: 'https://notes.example/mcp', headers: {} },
        ],
      }),
    );
    cleanup.push(() => session.close());
    const servers = log.options.at(-1)?.mcpServers ?? {};
    // The installed tool's own per-server switch (its bundled documentation: "always included
    // in the prompt and never deferred behind tool search"); nothing global is touched.
    expect(servers['complot-agents']).toMatchObject({ alwaysLoad: true });
    expect(servers['complot-browser']).not.toHaveProperty('alwaysLoad');
    expect(servers['app-notes']).not.toHaveProperty('alwaysLoad');
  });

  it('gives a resumed session the instructions as they are now, never the ones recorded at its start', async () => {
    // Seen with a real turn: the tool records its prompt on a conversation's first request
    // and, by default, sends that record on every resume ("a different append passed on a
    // later launch of the same session is ignored", its bundled documentation). A chief
    // restarted because an agent joined still read "There are no other agents yet".
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const rec = recorder('C:/work');
    const agent = await driver.open(
      rec.options({
        controls: { model: 'claude-haiku-5-5', effort: 'low', permissionMode: 'manual' },
        instructions: '# Your team\n- Research (finds facts). Now: free.',
        resume: 'session-1',
      }),
    );
    cleanup.push(() => agent.close());
    expect(log.options.at(-1)?.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: '# Your team\n- Research (finds facts). Now: free.',
      snapshot: false,
    });
    // A Code thread passes no instructions of its own: the tool's default stays.
    const code = await driver.open(
      rec.options({ controls: { model: 'claude-haiku-5-5', permissionMode: 'manual' } }),
    );
    cleanup.push(() => code.close());
    expect(log.options.at(-1)?.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });

  it('starts an agent without the person’s setup, their restrictions kept; a Code thread as ever', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('tiny'), log));
    await driver.probe();
    const home = mkdtempSync(join(tmpdir(), 'complot-home-'));
    cleanup.push(async () => rmSync(home, { recursive: true, force: true }));
    const permissions = { deny: ['Bash(rm *)'], ask: ['Bash(git push *)'] };
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ permissions }), 'utf8');
    const rec = recorder('C:/work');
    const open = async (extra: Partial<SessionOptions>) => {
      const session = await driver.open(
        rec.options({ env: { CLAUDE_CONFIG_DIR: home }, instructions: 'Be brief.', ...extra }),
      );
      cleanup.push(() => session.close());
      return log.options.at(-1);
    };
    const agent = await open({ withoutPersonSetup: true });
    expect(agent?.settingSources).toEqual(['project', 'local']);
    expect(agent?.settings).toMatchObject({ permissions });
    // The switch on, and a Code thread: everything as the person has it, rules included.
    const all = await open({});
    expect(all?.settingSources).toEqual(['user', 'project', 'local']);
    expect(all).not.toHaveProperty('settings');
    expect(all?.env).not.toHaveProperty('CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD');
  });

  it('asks the person with the tool offers kept apart, and passes back only the one picked', async () => {
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps(fixture('approval'), log));
    await driver.probe();
    const rec = recorder('<cwd>');
    const session = await driver.open(
      rec.options({
        onRequest: async (request) => {
          rec.requests.push(request);
          return { choiceId: 'always', text: null, picks: {} };
        },
      }),
    );
    cleanup.push(() => session.close());
    await session.send({ text: 'Run the shell command: mkdir complot-check', attachments: [] });
    const ended = await rec.next('turnEnded');
    expect(ended.status).toBe('completed');
    const [request] = rec.requests;
    expect(request).toMatchObject({
      type: 'approval',
      detail: { type: 'command', command: 'mkdir complot-check' },
    });
    expect(request?.choices.map((c) => [c.id, c.role])).toEqual([
      ['allow', 'allow'],
      ['always', 'allowAlways'],
      ['folders', 'allowAlways'],
      ['mode:2', 'other'],
      ['deny', 'deny'],
    ]);
    expect(request?.choices[1]?.label).toBe('Always allow Bash(mkdir complot-check *)');
    expect(log.permissions[0]).toMatchObject({
      behavior: 'allow',
      updatedPermissions: [{ type: 'addRules' }],
    });
    expect(
      (log.permissions[0] as { updatedPermissions: unknown[] }).updatedPermissions,
    ).toHaveLength(1);
    const tools = rec.events.filter(
      (e): e is Extract<DriverEvent, { type: 'tool' }> => e.type === 'tool',
    );
    // The request names its call, so the engine can tell when the person refused it.
    expect(request).toMatchObject({ toolId: tools.at(-1)?.id });
    expect(tools.at(-1)?.tool).toMatchObject({
      name: 'Bash',
      category: 'command',
      title: 'mkdir complot-check',
      status: 'done',
      detail: { exitCode: 0 },
    });
  });

  it('records denials and answers questions with the picked labels', async () => {
    const question: FixtureSession = {
      version: 'test',
      resumed: false,
      turns: [
        {
          input: 'x',
          steps: [
            {
              kind: 'permission',
              toolName: 'AskUserQuestion',
              input: {
                questions: [
                  {
                    question: 'Which color?',
                    header: 'Color',
                    multiSelect: false,
                    options: [
                      { label: 'Red', description: 'Warm' },
                      { label: 'Blue', description: 'Cool' },
                    ],
                  },
                ],
              },
              options: { toolUseID: 'q1' },
            },
            {
              kind: 'permission',
              toolName: 'Bash',
              input: { command: 'rm -rf build' },
              options: { toolUseID: 'b1', suggestions: [] },
            },
          ],
        },
      ],
    };
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps([question], log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        onRequest: async (request): Promise<RequestAnswer> => {
          rec.requests.push(request);
          return request.type === 'question'
            ? { choiceId: null, text: null, picks: { q0: ['o1'] } }
            : { choiceId: 'deny', text: null, picks: {}, note: 'Not that folder.' };
        },
      }),
    );
    cleanup.push(() => session.close());
    await session.send({ text: 'x', attachments: [] });
    await expect.poll(() => log.permissions.length).toBe(2);
    expect(rec.requests[0]).toMatchObject({
      type: 'question',
      title: 'Color',
      questions: [
        { prompt: 'Which color?', multiple: false, options: [{ label: 'Red' }, { label: 'Blue' }] },
      ],
    });
    expect(rec.requests[1]?.choices.map((c) => c.id)).toEqual(['allow', 'deny']);
    expect(log.permissions[0]).toMatchObject({
      behavior: 'allow',
      updatedInput: { answers: { 'Which color?': 'Blue' } },
    });
    expect(log.permissions[1]).toEqual({ behavior: 'deny', message: 'Not that folder.' });
  });

  it('names a plan in words, never by the tool call that offers it', async () => {
    const plans: FixtureSession = {
      version: 'test',
      resumed: false,
      turns: [
        {
          input: 'x',
          steps: [
            {
              kind: 'permission',
              toolName: 'ExitPlanMode',
              input: { plan: '# Plan: Add notes.txt\n\n**Step 1:** Write it' },
              options: { toolUseID: 'p1', suggestions: [] },
            },
            {
              kind: 'permission',
              toolName: 'ExitPlanMode',
              input: { plan: '1. Write notes.txt\n2. Check it' },
              options: { toolUseID: 'p2', suggestions: [] },
            },
          ],
        },
      ],
    };
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps([plans], log));
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        onRequest: async (request): Promise<RequestAnswer> => {
          rec.requests.push(request);
          return { choiceId: 'deny', text: null, picks: {} };
        },
      }),
    );
    cleanup.push(() => session.close());
    await session.send({ text: 'x', attachments: [] });
    await expect.poll(() => log.permissions.length).toBe(2);
    // Its own heading names it, and is not drawn again above the plan.
    expect(rec.requests[0]).toMatchObject({
      type: 'plan',
      title: 'Plan: Add notes.txt',
      detail: { type: 'generic', input: '**Step 1:** Write it' },
    });
    // A plan without a heading is named with the app's word.
    expect(rec.requests[1]).toMatchObject({
      type: 'plan',
      title: 'Plan',
      detail: { type: 'generic', input: '1. Write notes.txt\n2. Check it' },
    });
    expect(rec.requests.map((request) => request.title)).not.toContain('ExitPlanMode');
  });

  it('plays a recording in a development build in place of the tool, a plan named in words', async () => {
    const file = join(import.meta.dirname, 'fixtures', 'constructed-plan.json');
    expect(readReplay(file).models.length).toBeGreaterThan(0);
    expect(readReplay(join(import.meta.dirname, 'fixtures', 'tiny.json')).models).toEqual([]);
    const driver = replayedClaudeDriver(ClaudeDriver, context(), file);
    cleanup.push(() => driver.dispose());
    // Nothing writes titles: that would start the tool.
    expect(driver.generate).toBeUndefined();
    expect(await driver.probe()).toMatchObject({ state: 'ready', version: '2.1.337' });
    const rec = recorder('C:/work');
    const session = await driver.open(
      rec.options({
        onRequest: async (request): Promise<RequestAnswer> => {
          rec.requests.push(request);
          return { choiceId: 'allow', text: null, picks: {} };
        },
      }),
    );
    cleanup.push(() => session.close());
    await session.send({ text: 'Plan a notes file for this project', attachments: [] });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    expect(rec.requests[0]).toMatchObject({
      type: 'plan',
      title: 'Plan: Add a notes file',
      choices: [
        { id: 'allow', label: 'Start' },
        { id: 'deny', label: 'Keep planning' },
      ],
    });
    const said = rec.events.flatMap((e) => (e.type === 'textDone' ? [e.text] : []));
    expect(said).toEqual(['Starting with notes.md, then the link from the README.']);
  });

  it('sends images as image blocks and other attachments as notes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-img-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const image = join(dir, 'shot.png');
    writeFileSync(image, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const message = await userMessage({
      text: 'Look',
      attachments: [
        { kind: 'image', path: image, name: 'shot.png' },
        { kind: 'file', path: 'C:/a.txt', name: 'a.txt' },
      ],
    });
    expect(message.message.content).toEqual([
      { type: 'text', text: 'Look\n\nAttached file: C:/a.txt' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw==' } },
    ]);
  });
});

// ---------------------------------------------------------------------- stop

/**
 * A query whose tool is a harmless real process that never answers. Like the
 * real one, its close only stops the process after a grace of about 2 s.
 */
function hangingQuery(tool: ReturnType<typeof harmlessTool>): QueryFactory {
  return ({ options }) => {
    const controller = new AbortController();
    options.spawnClaudeCodeProcess?.({
      command: tool.command,
      args: tool.args(),
      env: process.env,
      signal: controller.signal,
    });
    const never = () => new Promise<never>(() => undefined);
    return {
      [Symbol.asyncIterator]: () => ({ next: never }),
      interrupt: async () => undefined,
      setModel: async () => undefined,
      setPermissionMode: async () => undefined,
      applyFlagSettings: async () => undefined,
      initializationResult: never,
      close: () => {
        setTimeout(() => controller.abort(), 2_000).unref();
      },
    };
  };
}

describe('claude driver: a message on its way into the turn', () => {
  it('is refused when the turn ends while its picture is read, not handed over late', async () => {
    const handed: SDKUserMessage[] = [];
    const wakes: (() => void)[] = [];
    const results: SDKMessage[] = [];
    let open = true;
    const query: QueryFactory = ({ prompt }) => {
      void (async () => {
        for await (const message of prompt as AsyncIterable<SDKUserMessage>) handed.push(message);
      })();
      return {
        async *[Symbol.asyncIterator]() {
          while (open) {
            const next = results.shift();
            if (next !== undefined) yield next;
            else await new Promise<void>((resolve) => wakes.push(resolve));
          }
        },
        interrupt: async () => undefined,
        setModel: async () => undefined,
        setPermissionMode: async () => undefined,
        applyFlagSettings: async () => undefined,
        initializationResult: async () => ({ models: [] }),
        close: () => {
          open = false;
          for (const wake of wakes.splice(0)) wake();
        },
      };
    };
    const driver = new ClaudeDriver(context(), {
      ...fakeDeps([]),
      loadSdk: async () => ({ query, resolveSettings: async () => ({ effective: {} }) }),
    });
    cleanup.push(() => driver.dispose());
    const session = await driver.open(recorder('C:/work').options());
    await session.send({ text: 'first', attachments: [] });

    const dir = mkdtempSync(join(tmpdir(), 'complot-claude-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'shot.png');
    writeFileSync(path, 'not really a picture');
    const shot = { kind: 'image', path, name: 'shot.png' } as const;

    await session.steer?.({ text: 'joins', attachments: [shot] });
    await expect.poll(() => handed.length).toBe(2);

    const late = session.steer?.({ text: 'too late', attachments: [shot] });
    results.push({ type: 'result', subtype: 'success', is_error: false } as unknown as SDKMessage);
    for (const wake of wakes.splice(0)) wake();
    await expect(late).rejects.toThrow('ended first');
    expect(handed).toHaveLength(2);
  });
});

describe('claude driver: stop', () => {
  function stand(deps: Partial<ClaudeDeps> = {}) {
    const tool = harmlessTool();
    cleanup.push(() => tool.cleanup());
    const driver = new ClaudeDriver(context(), {
      ...fakeDeps([]),
      loadSdk: async () => ({
        query: hangingQuery(tool),
        resolveSettings: async () => ({ effective: {} }),
      }),
      ...deps,
    });
    cleanup.push(() => driver.dispose());
    return { tool, driver };
  }

  async function onePid(tool: ReturnType<typeof harmlessTool>): Promise<number> {
    await expect.poll(() => tool.pids().length, { timeout: 15_000 }).toBe(1);
    const [pid] = tool.pids();
    if (pid === undefined) throw new Error('no stand-in started');
    return pid;
  }

  async function disposeWithin(driver: ClaudeDriver): Promise<void> {
    const started = performance.now();
    await driver.dispose();
    expect(performance.now() - started).toBeLessThan(DISPOSE_BOUND_MS);
  }

  it('stops the model listing a probe started, by PID, before dispose resolves', async () => {
    const { tool, driver } = stand();
    const probing = driver.probe();
    // Dispose rejects the probe; it is read further down, so mark it as handled now.
    probing.catch(() => undefined);
    const pid = await onePid(tool);
    await disposeWithin(driver);
    expect(isRunning(pid)).toBe(false);
    expect(await settlesWithin(probing, DISPOSE_BOUND_MS)).toBe(true);
    expect(tool.pids()).toHaveLength(1);
  });

  it('stops a version check in flight, by PID, before dispose resolves', async () => {
    const holder: { tool: ReturnType<typeof harmlessTool> | null } = { tool: null };
    const { tool, driver } = stand({
      run: (_executable, _args, options) =>
        runOnce(holder.tool?.command ?? '', holder.tool?.args() ?? [], options),
    });
    holder.tool = tool;
    const probing = driver.probe();
    // Dispose rejects the probe; it is read further down, so mark it as handled now.
    probing.catch(() => undefined);
    const pid = await onePid(tool);
    await disposeWithin(driver);
    expect(isRunning(pid)).toBe(false);
    expect(await settlesWithin(probing, DISPOSE_BOUND_MS)).toBe(true);
  });

  it('stops a generation in flight, by PID, before dispose resolves', async () => {
    const { tool, driver } = stand();
    const generating = driver.generate({ purpose: 'threadTitle', input: 'Hello', cwd: null }).then(
      () => 'written',
      () => 'stopped',
    );
    const pid = await onePid(tool);
    await disposeWithin(driver);
    expect(isRunning(pid)).toBe(false);
    expect(await generating).toBe('stopped');
  });

  it('stops an open session, by PID, before dispose resolves', async () => {
    const { tool, driver } = stand();
    const rec = recorder('<cwd>');
    const session = await driver.open(rec.options());
    const pid = await onePid(tool);
    await disposeWithin(driver);
    expect(isRunning(pid)).toBe(false);
    await session.close();
  });
});

// -------------------------------------------------------------------- mapper

function mapperFor(modes = ['acceptEdits', 'manual', 'plan']) {
  const limits = new ClaudeLimits();
  const mapper = new ClaudeMapper({
    cwd: 'C:/work',
    limits,
    strings: () => claudeStrings.en,
    modeName: (mode) => (mode === 'default' && modes.includes('manual') ? 'manual' : mode),
    ownTools: ['mcp__complot-agents', 'mcp__complot-memory'],
    now: () => 1000,
  });
  return { mapper, limits };
}

function play(mapper: ClaudeMapper, messages: unknown[]): DriverEvent[] {
  return messages.flatMap((message) => mapper.map(message));
}

function recordedMessages(name: string): unknown[] {
  return (fixture(name)[0]?.turns ?? []).flatMap((turn) =>
    turn.steps.flatMap((step) => (step.kind === 'message' ? [step.message] : [])),
  );
}

describe('claude stream mapping', () => {
  it('maps a recorded turn without repeating streamed text', () => {
    const { mapper } = mapperFor();
    const events = play(mapper, recordedMessages('tiny'));
    const texts = events.filter((e) => e.type === 'textDone');
    expect(texts.map((e) => e.text)).toEqual(['hello']);
    expect(events.filter((e) => e.type === 'turnStarted')).toHaveLength(1);
    expect(events.at(-1)).toEqual({
      type: 'turnEnded',
      status: 'completed',
      model: 'claude-haiku-5-5',
      error: null,
    });
    const context = events.find((e) => e.type === 'context');
    expect(context).toMatchObject({ windowTokens: 1_000_000 });
    const limits = events.find((e) => e.type === 'limits');
    expect(limits).toMatchObject({
      limits: { state: 'ok', windows: [{ id: 'seven_day', label: '', usedPercent: 43 }] },
    });
    expect(events.find((e) => e.type === 'control')).toEqual({
      type: 'control',
      id: 'permissionMode',
      value: 'manual',
    });
  });

  it('offers the commands the session names, less the ones bound to its own terminal', () => {
    const recorded = JSON.parse(
      readFileSync(join(import.meta.dirname, 'fixtures', 'commands.json'), 'utf8'),
    ) as {
      init: { slash_commands: string[]; terminal_slash_commands: string[] };
      initializationResult: { commands: { name: string; description: string }[] };
    };
    const { mapper } = mapperFor();
    const lists = (events: DriverEvent[]) =>
      events.flatMap((e) => (e.type === 'commands' ? [e.commands] : []));
    const [first] = lists(mapper.map({ ...recorded.init, session_id: 's' }));
    const names = first?.map((command) => command.name) ?? [];
    expect(names).toEqual(
      recorded.init.slash_commands.filter(
        (name) => !recorded.init.terminal_slash_commands.includes(name),
      ),
    );
    expect(names).toEqual(expect.arrayContaining(['compact', 'context', 'model']));
    expect(names).not.toContain('doctor');
    // Before the answer at start arrives, nothing is described.
    expect(first?.every((command) => command.description === null)).toBe(true);
    const [described] = lists(mapper.described(recorded.initializationResult.commands));
    expect(described?.find((c) => c.name === 'compact')?.description).toBe(
      'Free up context by summarizing the conversation so far',
    );
    expect(described?.some((c) => c.name === 'doctor')).toBe(false);

    // A change mid-session sends the whole list again: it replaces the last one.
    const [changed] = lists(
      mapper.map({
        type: 'system',
        subtype: 'commands_changed',
        commands: [
          { name: 'compact', description: 'Free up context', argumentHint: '' },
          { name: 'doctor', description: 'Diagnose' },
          { name: 'my-skill', description: '' },
        ],
      }),
    );
    expect(changed).toEqual([
      { name: 'compact', description: 'Free up context' },
      { name: 'my-skill', description: null },
    ]);
  });

  it('reports no commands from a session start that names none', () => {
    const { mapper } = mapperFor();
    const events = play(mapper, recordedMessages('tiny'));
    expect(events.some((e) => e.type === 'commands')).toBe(false);
    expect(mapper.described([{ name: 'compact', description: 'x' }])).toEqual([]);
  });

  it('ends an interrupted turn as interrupted', () => {
    const { mapper } = mapperFor();
    const messages = recordedMessages('interrupt');
    const result = messages.findIndex((m) => (m as { type?: string }).type === 'result');
    const before = play(mapper, messages.slice(0, result));
    expect(before.some((e) => e.type === 'text')).toBe(true);
    mapper.markInterrupting();
    const after = play(mapper, messages.slice(result));
    expect(after.at(-1)).toMatchObject({ type: 'turnEnded', status: 'interrupted', error: null });
  });

  it('keeps the turn open while the tool has queued sends, and reports failures', () => {
    const { mapper } = mapperFor();
    const start = {
      type: 'stream_event',
      parent_tool_use_id: null,
      event: {
        type: 'message_start',
        message: { id: 'm1', model: 'x', usage: { input_tokens: 10 } },
      },
    };
    expect(
      play(mapper, [
        start,
        { type: 'result', subtype: 'success', is_error: false, queued_turn_count: 1 },
      ]).some((e) => e.type === 'turnEnded'),
    ).toBe(false);
    const failed = play(mapper, [
      {
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['boom'],
        queued_turn_count: 0,
      },
    ]);
    expect(failed.at(-1)).toMatchObject({ type: 'turnEnded', status: 'failed', error: 'boom' });
  });

  it('shows sub-agent calls under their agent, to-do lists as a plan, and compaction', () => {
    const { mapper } = mapperFor();
    const events = play(mapper, [
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'm1',
          model: 'x',
          content: [
            {
              type: 'tool_use',
              id: 'a1',
              name: 'Agent',
              input: { description: 'Check callers', prompt: 'p' },
            },
            {
              type: 'tool_use',
              id: 't1',
              name: 'TodoWrite',
              input: {
                todos: [
                  { content: 'One', status: 'in_progress' },
                  { content: 'Two', status: 'pending' },
                ],
              },
            },
          ],
        },
      },
      {
        type: 'assistant',
        parent_tool_use_id: 'a1',
        message: {
          id: 'm2',
          content: [
            { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'C:/work/a.ts' } },
            { type: 'text', text: 'inner' },
          ],
        },
      },
      {
        type: 'user',
        parent_tool_use_id: 'a1',
        message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'file text' }] },
      },
      {
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 1 },
      },
      { type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits' },
    ]);
    const tools = events.filter(
      (e): e is Extract<DriverEvent, { type: 'tool' }> => e.type === 'tool',
    );
    expect(tools.map((e) => [e.id, e.tool.category, e.tool.status, e.tool.parentItemId])).toEqual([
      ['a1', 'agent', 'running', null],
      ['r1', 'read', 'running', 'a1'],
      ['r1', 'read', 'done', 'a1'],
    ]);
    expect(events.find((e) => e.type === 'plan')).toEqual({
      type: 'plan',
      steps: [
        { text: 'One', status: 'active' },
        { text: 'Two', status: 'pending' },
      ],
    });
    expect(events.some((e) => e.type === 'text')).toBe(false);
    expect(events.find((e) => e.type === 'notice')).toMatchObject({ code: 'compacted' });
    expect(events.at(-1)).toEqual({ type: 'control', id: 'permissionMode', value: 'acceptEdits' });
  });

  it('reads edits with their patch and line counts, and marks denied calls', () => {
    const { mapper } = mapperFor();
    mapper.markDenied('e2');
    const events = play(mapper, [
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'm1',
          content: [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: 'a.ts', old_string: 'a', new_string: 'b\nc' },
            },
            {
              type: 'tool_use',
              id: 'e2',
              name: 'Write',
              input: { file_path: 'b.ts', content: 'x' },
            },
          ],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'ok' }] },
        tool_use_result: {
          filePath: 'a.ts',
          structuredPatch: [
            { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'e2', content: 'denied', is_error: true }],
        },
      },
    ]);
    const done = events.filter(
      (e): e is Extract<DriverEvent, { type: 'tool' }> =>
        e.type === 'tool' && e.tool.status !== 'running',
    );
    expect(done[0]?.tool.detail).toEqual({
      type: 'edit',
      path: 'a.ts',
      added: 2,
      removed: 1,
      patch: '--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n-a\n+b\n+c\n',
    });
    expect(done[1]?.tool.status).toBe('denied');
  });

  it('draws no lookup that only selects the app’s own tools, and keeps any other', () => {
    const { mapper } = mapperFor();
    const lookup = (id: string, query: string) => [
      {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'message_start', message: { id: `m-${id}`, model: 'x' } },
      },
      {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id, name: 'ToolSearch', input: {} },
        },
      },
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: `m-${id}`,
          model: 'x',
          content: [{ type: 'tool_use', id, name: 'ToolSearch', input: { query } }],
        },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'found' }] },
      },
    ];
    const rows = (events: DriverEvent[]) =>
      events.flatMap((e) =>
        e.type === 'tool' ? [`${e.id} ${e.tool.title} ${e.tool.status}`] : [],
      );
    // The app's own tools, one or several: plumbing, never a step (nor while it runs).
    expect(rows(play(mapper, lookup('s1', 'select:mcp__complot-agents__list_agents')))).toEqual([]);
    // Recorded: a model left the prefix out on its first try, and looked again.
    expect(rows(play(mapper, lookup('s0', 'select:complot-agents__list_agents')))).toEqual([]);
    expect(
      rows(
        play(
          mapper,
          lookup('s2', 'select:mcp__complot-agents__send_message, mcp__complot-memory__remember'),
        ),
      ),
    ).toEqual([]);
    // Anything else stays as the tool writes it: another server, a mix, a search by words.
    expect(rows(play(mapper, lookup('s3', 'select:mcp__notes__read')))).toEqual([
      's3 select:mcp__notes__read running',
      's3 select:mcp__notes__read done',
    ]);
    expect(
      rows(play(mapper, lookup('s4', 'select:mcp__complot-agents__assign,mcp__notes__read'))),
    ).toHaveLength(2);
    expect(rows(play(mapper, lookup('s5', 'complot agents')))).toHaveLength(2);
  });

  it('turns a refused request into a limit notice with its reset time', () => {
    const { mapper } = mapperFor();
    const events = play(mapper, [
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt: 1_800_000_000,
          rateLimitType: 'five_hour',
          utilization: 1,
        },
      },
    ]);
    expect(events[0]).toMatchObject({
      limits: {
        state: 'reached',
        windows: [{ id: 'five_hour', usedPercent: 100, resetsAt: 1_800_000_000_000 }],
      },
    });
    expect(events[1]).toMatchObject({
      type: 'notice',
      code: 'limitReached',
      resetsAt: 1_800_000_000_000,
    });
  });
});

// --------------------------------------------------------------- the rest

describe('claude helpers', () => {
  it('reads the permission modes as the installed version spells them', () => {
    expect(parseModes(HELP)).toEqual([
      'acceptEdits',
      'auto',
      'bypassPermissions',
      'manual',
      'dontAsk',
      'plan',
    ]);
    expect(parseModes('no such option')).toEqual([]);
  });

  it('keeps another session’s markers and the app’s own variables out of the tool', () => {
    process.env.CLAUDECODE = '1';
    process.env.COMPLOT_SOMETHING = 'x';
    try {
      const env = toolEnvironment({ EXTRA: 'y' });
      expect(env.CLAUDECODE).toBeUndefined();
      expect(env.COMPLOT_SOMETHING).toBeUndefined();
      expect(env.EXTRA).toBe('y');
    } finally {
      delete process.env.CLAUDECODE;
      delete process.env.COMPLOT_SOMETHING;
    }
  });

  it('starts every Claude Code with its own updater off, whatever the caller passes', async () => {
    // Claude Code 2.1.346 ships a native updater; DISABLE_AUTOUPDATER is its switch.
    expect(toolEnvironment({ DISABLE_AUTOUPDATER: '0' }).DISABLE_AUTOUPDATER).toBe('1');
    const log = replayLog();
    const driver = new ClaudeDriver(context(), fakeDeps([], log, { usage: () => usageFixture() }));
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const session = await driver.open(recorder('C:/work').options());
    await session.close();
    await driver.limits();
    // The model list, the session and the usage read: each one started the tool.
    expect(log.options.length).toBeGreaterThanOrEqual(3);
    for (const options of log.options) expect(options.env?.DISABLE_AUTOUPDATER).toBe('1');
  });

  it('keeps nothing personal in a recording', () => {
    const session: FixtureSession = {
      version: '1',
      resumed: false,
      turns: [
        {
          input: 'hi',
          steps: [
            {
              kind: 'message',
              message: { type: 'system', subtype: 'hook_response', output: 'secret context' },
            },
            {
              kind: 'message',
              message: {
                type: 'system',
                subtype: 'init',
                session_id: 's',
                tools: ['Mine'],
                cwd: 'C:\\Users\\me\\p',
              },
            },
            {
              kind: 'message',
              message: {
                type: 'rate_limit_event',
                rate_limit_info: { status: 'allowed', overageDisabledReason: 'out_of_credits' },
              },
            },
            {
              kind: 'message',
              message: {
                type: 'assistant',
                message: {
                  content: [{ type: 'text', text: 'mail me@example.org at C:\\Users\\me\\p' }],
                },
              },
            },
          ],
        },
      ],
    };
    const clean = JSON.stringify(sanitize(session, { 'C:\\Users\\me\\p': '<cwd>' }));
    expect(clean).not.toContain('secret context');
    expect(clean).not.toContain('Mine');
    expect(clean).not.toContain('out_of_credits');
    expect(clean).not.toContain('me@example.org');
    expect(clean).not.toContain('Users');
    expect(clean).toContain('mail person@example.com at <cwd>');
  });
});

// -------------------------------------------------------------------- usage

function usageFixture(): Record<string, unknown> {
  const recorded = JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'usage-report.json'), 'utf8'),
  ) as { report: Record<string, unknown> };
  return recorded.report;
}

const WEEK_RESET = Date.parse('2026-12-18T21:00:00Z');

describe('claude usage, as its own /usage reports it', () => {
  it('reads every window of the report under its own reset, a model’s window by its name', () => {
    const reading = readUsage(usageFixture());
    expect(reading).toEqual({
      kind: 'windows',
      reached: false,
      windows: [
        {
          id: 'seven_day',
          label: '',
          usedPercent: 37,
          resetsAt: WEEK_RESET,
          durationMs: 7 * 24 * 3_600_000,
        },
        {
          id: 'seven_day_fable',
          label: 'Weekly Fable',
          usedPercent: 5,
          resetsAt: WEEK_RESET,
          durationMs: 7 * 24 * 3_600_000,
        },
      ],
    });
    if (reading?.kind !== 'windows') throw new Error('no windows');
    // "Weekly" and "Weekly · Fable" on screen, as words.md names them.
    expect(reading.windows.map((window) => planWindowName(window))).toMatchObject([
      { span: { unit: 'weekly' }, scope: null },
      { span: { unit: 'weekly' }, scope: 'Fable' },
    ]);
  });

  it('shows the whole percent the tool itself writes, not its own rounding of the exact share', () => {
    // Claude Code 2.1.346 wrote "22% used" for an exact 21.2: the whole percent is the tool's.
    const report = usageFixture();
    const limits = { ...(report.rate_limits as Record<string, unknown>) };
    limits.limits = [
      {
        kind: 'weekly_all',
        group: 'weekly',
        percent: 22,
        percent_precise: 21.2,
        severity: 'normal',
        resets_at: '2026-12-19T14:59:59.679982+00:00',
        scope: null,
        is_active: true,
      },
    ];
    const reading = readUsage({ ...report, rate_limits: limits });
    if (reading?.kind !== 'windows') throw new Error('no windows');
    expect(reading.windows.map((window) => window.usedPercent)).toEqual([22]);
  });

  it('takes a reset to the minute, as the tool writes it', () => {
    // Claude Code 2.1.346 gave 14:59:59.68 for a week it wrote as resetting at "12pm" (UTC-3).
    const report = usageFixture();
    const limits = { ...(report.rate_limits as Record<string, unknown>) };
    limits.limits = [
      {
        kind: 'weekly_all',
        group: 'weekly',
        percent: 22,
        percent_precise: 21.2,
        severity: 'normal',
        resets_at: '2026-12-19T14:59:59.679982+00:00',
        scope: null,
        is_active: true,
      },
    ];
    const reading = readUsage({ ...report, rate_limits: limits });
    if (reading?.kind !== 'windows') throw new Error('no windows');
    expect(reading.windows[0]?.resetsAt).toBe(Date.parse('2026-12-19T15:00:00Z'));
  });

  it('reads a report without the rows from its named windows', () => {
    const report = usageFixture();
    const limits = { ...(report.rate_limits as Record<string, unknown>) };
    delete limits.limits;
    limits.five_hour = {
      utilization: 1,
      utilization_precise: 1,
      resets_at: '2026-12-13T20:00:00+00:00',
    };
    const reading = readUsage({ ...report, rate_limits: limits });
    if (reading?.kind !== 'windows') throw new Error('no windows');
    expect(reading.windows.map((window) => [window.id, window.label, window.usedPercent])).toEqual([
      // A report counts in percents: 1 is 1 %, never 100 %.
      ['five_hour', '', 1],
      ['seven_day', '', 37],
      ['seven_day_fable', 'Weekly Fable', 5],
    ]);
  });

  it('says so when the account has no plan limits, and nothing when the answer is not a report', () => {
    expect(readUsage({ rate_limits_available: false, rate_limits: null })).toEqual({
      kind: 'none',
    });
    expect(readUsage('nope')).toBeNull();
    expect(readUsage({ rate_limits_available: true })).toBeNull();
  });

  it('reads usage without a turn: the tool starts for it alone and is stopped', async () => {
    const { deps, count } = countedDeps([]);
    const log = replayLog();
    const tool = fakeDeps([], log, { usage: () => usageFixture() });
    const driver = new ClaudeDriver(context(), {
      ...deps,
      loadSdk: async () => {
        const sdk = await tool.loadSdk();
        return {
          ...sdk,
          query: (params) => {
            const query = sdk.query(params);
            count.started++;
            count.running++;
            return {
              ...query,
              close: () => {
                count.running--;
                query.close();
              },
            };
          },
        };
      },
    });
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const startedBefore = count.started;
    const limits = await driver.limits();
    expect(limits?.windows.map((window) => [window.id, window.usedPercent])).toEqual([
      ['seven_day', 37],
      ['seven_day_fable', 5],
    ]);
    expect(limits?.state).toBe('ok');
    expect(limits?.unavailable).toBeNull();
    expect(count.started).toBe(startedBefore + 1);
    expect(count.running).toBe(0);
    expect(log.usageAsks).toBe(1);
    // No prompt was sent: nothing but the start-up options was asked of the tool.
    expect(log.options.at(-1)?.persistSession).toBe(false);
  });

  it('asks a running session before it starts the tool again', async () => {
    const { deps, count } = countedDeps([]);
    const log = replayLog();
    const tool = fakeDeps([], log, { usage: () => usageFixture() });
    const driver = new ClaudeDriver(context(), {
      ...deps,
      loadSdk: async () => {
        const sdk = await tool.loadSdk();
        return {
          ...sdk,
          query: (params) => {
            count.started++;
            return sdk.query(params);
          },
        };
      },
    });
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const rec = recorder('C:/work');
    const session = await driver.open(rec.options());
    const started = count.started;
    await driver.limits();
    expect(count.started).toBe(started);
    expect(log.usageAsks).toBe(1);
    await session.close();
  });

  it("asks an added account's usage in its own folder, never on the own account's session", async () => {
    const { deps, count } = countedDeps([]);
    const log = replayLog();
    const tool = fakeDeps([], log, { usage: () => usageFixture() });
    const driver = new ClaudeDriver(context(), {
      ...deps,
      loadSdk: async () => {
        const sdk = await tool.loadSdk();
        return {
          ...sdk,
          query: (params) => {
            count.started++;
            return sdk.query(params);
          },
        };
      },
    });
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const rec = recorder('C:/work');
    // A session of the tool's own account is running: it must not answer for the added one.
    const session = await driver.open(rec.options());
    const started = count.started;
    const folder = 'C:/data/accounts/claude/a1b2c3d4';
    const limits = await driver.homeLimits({ CLAUDE_CONFIG_DIR: folder });
    expect(limits?.windows.length).toBeGreaterThan(0);
    expect(count.started).toBe(started + 1);
    expect(log.options.at(-1)?.env?.CLAUDE_CONFIG_DIR).toBe(folder);
    await session.close();
  });

  it('a tool without the report says it could not give one', async () => {
    const driver = new ClaudeDriver(context(), fakeDeps([]));
    cleanup.push(() => driver.dispose());
    await driver.probe();
    await expect(driver.limits()).rejects.toThrow(claudeStrings.en.usageUnread);
  });

  it('an account without plan limits gets the tool’s reason, not a zero', async () => {
    const driver = new ClaudeDriver(
      context(),
      fakeDeps([], undefined, { usage: () => ({ rate_limits_available: false }) }),
    );
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const limits = await driver.limits();
    expect(limits?.windows).toEqual([]);
    expect(limits?.unavailable).toBe(claudeStrings.en.limitsNone);
  });

  it('an event of a turn moves the windows it names and keeps the others', () => {
    const { mapper, limits } = mapperFor();
    const reading = readUsage(usageFixture());
    if (reading === null) throw new Error('no reading');
    limits.fromReport(reading, 500);
    // Claude Code 2.1.346 during a turn: one window, as a fraction.
    const events = play(mapper, [
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: WEEK_RESET / 1000,
          rateLimitType: 'seven_day',
          overageStatus: 'rejected',
          overageDisabledReason: 'out_of_credits',
          isUsingOverage: false,
          unifiedWindows: {
            seven_day: { utilization: 0.38, resetsAt: WEEK_RESET / 1000, status: 'allowed' },
          },
        },
      },
    ]);
    const sent = events.find((event) => event.type === 'limits');
    expect(sent).toMatchObject({
      limits: {
        state: 'ok',
        windows: [
          { id: 'seven_day', usedPercent: 38, resetsAt: WEEK_RESET },
          { id: 'seven_day_fable', label: 'Weekly Fable', usedPercent: 5 },
        ],
      },
    });
  });

  it('a refusal reaches the limit, and a later allowed event lifts it', () => {
    const { mapper } = mapperFor();
    const [reached] = play(mapper, [
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt: 1_800_000_000,
          rateLimitType: 'five_hour',
        },
      },
    ]);
    expect(reached).toMatchObject({
      limits: { state: 'reached', windows: [{ id: 'five_hour', usedPercent: 100 }] },
    });
    const [lifted] = play(mapper, [
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: 1_800_018_000,
          rateLimitType: 'five_hour',
          utilization: 0.02,
        },
      },
    ]);
    expect(lifted).toMatchObject({
      limits: { state: 'ok', windows: [{ id: 'five_hour', usedPercent: 2 }] },
    });
  });
});

describe('claude usage, a report with no window', () => {
  it('is a reason, not a tool waiting for a figure', async () => {
    const report = usageFixture();
    const limits = { ...(report.rate_limits as Record<string, unknown>) };
    limits.limits = [];
    limits.seven_day = null;
    limits.model_scoped = [];
    const driver = new ClaudeDriver(
      context(),
      fakeDeps([], undefined, { usage: () => ({ ...report, rate_limits: limits }) }),
    );
    cleanup.push(() => driver.dispose());
    await driver.probe();
    const read = await driver.limits();
    expect(read?.windows).toEqual([]);
    expect(read?.unavailable).toBe(claudeStrings.en.limitsNone);
  });
});

describe('what an edit asks to write', () => {
  const asked = (name: string, input: Record<string, unknown>) => {
    const detail = askedOf(name, input, 'C:\\work', 'Everywhere it appears');
    return detail?.type === 'edit' ? detail : null;
  };

  it('is all of a new file', () => {
    expect(asked('Write', { file_path: 'a.sh', content: 'one\ntwo\n' })?.patch).toBe(
      '--- /dev/null\n+++ b/a.sh\n@@ -0,0 +1,2 @@\n+one\n+two',
    );
  });

  it('is what goes and what comes, with no place where none is known', () => {
    const edit = { old_string: 'a\nb', new_string: 'a\nc' };
    expect(asked('Edit', { file_path: 'a.ts', ...edit })?.patch).toBe(
      '--- a/a.ts\n+++ b/a.ts\n@@ -0,2 +0,2 @@\n a\n-b\n+c',
    );
    expect(asked('Edit', { file_path: 'a.ts', ...edit, replace_all: true })?.patch).toContain(
      '@@ -0,2 +0,2 @@ Everywhere it appears',
    );
    const edits = [edit, { old_string: 'x', new_string: '' }];
    expect(asked('MultiEdit', { file_path: 'a.ts', edits })?.patch?.split('@@ -0').length).toBe(3);
  });

  it('is not shown at all where a part of it cannot be', () => {
    const edits = [
      { old_string: 'x', new_string: 'y' },
      { old_string: 'a', new_string: 'z'.repeat(200_000) },
    ];
    expect(asked('MultiEdit', { file_path: 'a.ts', edits })).toMatchObject({ patch: null });
  });
});
