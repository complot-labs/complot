/**
 * The Grok driver against recorded conversations with the installed tool
 * (Grok 1.0.96, grok-4.5 at low effort, sanitized): what the driver writes
 * must match the recording, and what it reports must be what the run showed.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { presentControls } from '../../../../shared/wording.ts';
import type { DriverContext, ProviderDriver } from '../../driver.ts';
import type { CommandRunner, ProcessSpec } from '../acp/process.ts';
import { countProcesses, loadRecording, type Replay, replay } from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { type GrokDeps, GrokDriver } from './index.ts';
import {
  ACCOUNT_USAGE_METHOD,
  BILLING_METHOD,
  grokLimits,
  grokPlan,
  grokWindows,
  usageMethods,
} from './limits.ts';
import { whoamiSignedIn } from './signin.ts';
import { grokStrings } from './strings.ts';

function fixture(name: string) {
  return loadRecording(join(import.meta.dirname, 'fixtures', `${name}.jsonl`));
}

const SCENARIOS = {
  tiny: () => replay(fixture('tiny-resume'), { only: [1, 2] }),
  interrupt: () => replay(fixture('interrupt')),
  resume: () => replay(fixture('tiny-resume')),
};

const CONTROLS = { model: 'grok-4.5', effort: 'low' };
const SESSION_ID = '01a24508-b795-7693-89e0-db8940e06dc1';

function deps(played: Replay) {
  // Any file that exists stands in for the executable; nothing is started.
  return {
    start: played.start,
    candidates: () => [process.execPath],
    probeListenMs: 0,
    probePlan: false,
  };
}

const played = new WeakMap<ProviderDriver, Replay>();

driverContract({
  name: 'grok (recorded)',
  create: (context, scenario) => {
    const replayed = SCENARIOS[scenario]();
    const driver = new GrokDriver(context, deps(replayed));
    played.set(driver, replayed);
    return driver;
  },
  processes: (driver) => {
    const replayed = played.get(driver);
    return replayed ? countProcesses(replayed) : { started: 0, running: 0 };
  },
  cwd: 'C:\\work\\project',
  controls: CONTROLS,
  prompts: {
    tiny: 'Reply with the single word: ok',
    long: 'Write the numbers from 1 to 300, one per line, and nothing else.',
    resume: 'Which single word did you reply with before? Reply with that word only.',
  },
});

const cleanup: (() => void | Promise<void>)[] = [];
/** The interface language the driver reads, at the moment it reads it. */
let language: 'en' | 'es' = 'en';
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function setup(played: Replay, extra: Partial<GrokDeps> = {}): GrokDriver {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-grok-test-'));
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    get language() {
      return language;
    },
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new GrokDriver(context, { ...deps(played), ...extra });
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
    for (const process of played.processes) expect(process.unexpected).toEqual([]);
  });
  return driver;
}

function written(played: Replay, method: string) {
  return played.processes.flatMap((process) => process.written).filter((m) => m.method === method);
}

describe('grok driver, replayed', () => {
  it('probes the version and says what Grok cannot do here, in its terms', async () => {
    const driver = setup(SCENARIOS.tiny());
    const probe = await driver.probe();
    expect(probe).toMatchObject({ state: 'ready', version: '1.0.96' });
    // Plan usage is asked with Grok's own billing request (see the usage tests below).
    expect(probe.capabilities).toEqual(
      expect.arrayContaining(['approvals', 'interrupt', 'resume', 'images', 'tools', 'limits']),
    );
    expect(probe.missing).toMatchObject({
      sandbox: grokStrings.en.sandbox,
      steer: grokStrings.en.steer,
    });
    expect(probe.missing.limits).toBeUndefined();
    expect(JSON.stringify(probe)).not.toContain('@');
  });

  it('reads an added account with its own program in that home, the updater off', async () => {
    const replayed = SCENARIOS.tiny();
    const envs: Readonly<Record<string, string>>[] = [];
    const start: typeof replayed.start = (spec) => {
      envs.push(spec.env);
      return replayed.start(spec);
    };
    const driver = setup({ ...replayed, start });
    const home = { GROK_HOME: 'C:\\data\\accounts\\grok\\a1b2c3d4' };
    expect(await driver.homeAccount(home)).toMatchObject({ state: 'ready', reason: null });
    expect(envs).toEqual([{ GROK_HOME: home.GROK_HOME, GROK_DISABLE_AUTOUPDATER: '1' }]);
  });

  it('reads an added account with no sign-in kept as signed out', async () => {
    // Grok 1.0.112 answers `initialize` with nobody signed in too; it then offers no
    // `cached_token` sign-in and names no default (read on this computer, 2026-12-15).
    const recording = fixture('tiny-resume').map((entry) => {
      const message = entry.msg as { result?: Record<string, unknown> };
      const result = message.result;
      if (entry.dir !== 'in' || result === undefined || !Array.isArray(result.authMethods)) {
        return entry;
      }
      const meta = (result._meta ?? {}) as Record<string, unknown>;
      return {
        ...entry,
        msg: {
          ...message,
          result: {
            ...result,
            authMethods: result.authMethods.filter(
              (method: { id?: unknown }) => method.id !== 'cached_token',
            ),
            _meta: { ...meta, defaultAuthMethodId: null },
          },
        },
      };
    });
    const driver = setup(replay(recording, { only: [1, 2] }));
    expect(
      await driver.homeAccount({ GROK_AUTH_PATH: 'C:\\data\\accounts\\grok\\a1b2c3d4\\auth.json' }),
    ).toMatchObject({ state: 'signedOut', account: null });
  });

  it('never reads an added account through Grok’s npm launcher', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-grok-npm-'));
    const launcher = join(dir, 'grok.cmd');
    writeFileSync(launcher, '@echo off\r\n');
    const replayed = SCENARIOS.tiny();
    const context: DriverContext = {
      cacheDir: dir,
      executableOverride: launcher,
      log: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
    };
    const driver = new GrokDriver(context, deps(replayed));
    cleanup.push(async () => {
      await driver.dispose();
      rmSync(dir, { recursive: true, force: true });
    });
    expect(await driver.homeAccount({ GROK_HOME: join(dir, 'home') })).toMatchObject({
      state: 'error',
    });
    expect(replayed.processes).toEqual([]);
  });

  it('offers models, efforts and permission modes with the names Grok uses', async () => {
    const driver = setup(SCENARIOS.tiny());
    const controls = await driver.controls({ model: 'grok-4.5' });
    const model = controls.find((control) => control.id === 'model');
    expect(model?.options.map((option) => option.label)).toContain('Grok 4.5');
    const effort = controls.find((control) => control.id === 'effort');
    expect(effort?.options.map((option) => option.id)).toEqual(
      expect.arrayContaining(['low', 'medium', 'high']),
    );
    const mode = controls.find((control) => control.id === 'permissionMode');
    expect(mode?.defaultValue).toBe('ask');
    expect(mode?.options.map((option) => [option.label, option.risk])).toEqual([
      ['Ask', 'none'],
      ['Auto-review', 'elevated'],
      ['Always approve', 'unrestricted'],
    ]);
  });

  it("shows the modes of Grok 1.0.96's own settings, never the compatibility names of its --help", async () => {
    const driver = setup(SCENARIOS.tiny());
    const shown = presentControls('grok', await driver.controls({}));
    const mode = shown.find((control) => control.id === 'permissionMode');
    // `[ui] permission_mode` in Grok's settings: "Ask", "Auto-review", "Always approve".
    expect(mode?.label).toBe('Permission mode');
    expect(mode?.options.map((option) => [option.id, option.label])).toEqual([
      ['ask', 'Ask'],
      ['auto', 'Auto-review'],
      ['always-approve', 'Always approve'],
    ]);
    // `--permission-mode` lists these for its print route; an agent session takes none of them.
    for (const alias of ['default', 'acceptEdits', 'dontAsk', 'bypassPermissions', 'plan']) {
      expect(mode?.options.map((option) => option.id)).not.toContain(alias);
    }
  });

  it('opens in ask unless chosen otherwise, and asks for always-approve only when chosen', async () => {
    const careful = SCENARIOS.tiny();
    const driver = setup(careful);
    await driver.probe();
    const rec = recorder('C:\\work\\project', CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    expect(written(careful, 'session/new')[0]?.params).toMatchObject({
      _meta: { yoloMode: false, autoMode: false },
    });

    // Fixture only: an unrestricted mode is never tried against the live tool.
    const wide = SCENARIOS.tiny();
    const second = setup(wide);
    await second.probe();
    const open = await second.open(
      recorder('C:\\work\\project', { ...CONTROLS, permissionMode: 'always-approve' }).options(),
    );
    cleanup.push(() => open.close());
    expect(written(wide, 'session/new')[0]?.params).toMatchObject({
      _meta: { yoloMode: true, autoMode: false },
    });
  });

  it('lets calls to the app’s own servers through by an allow rule, and nothing else', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const rec = recorder('C:workproject', CONTROLS);
    const session = await driver.open(
      rec.options({
        toolServers: [
          { name: 'complot-memory', url: 'http://127.0.0.1:9/mcp/memory', headers: {}, own: true },
          { name: 'app-notes', url: 'https://notes.example/mcp', headers: {} },
        ],
      }),
    );
    cleanup.push(() => session.close());
    // `--allow RULE` is Grok's own per-process rule (read from `grok --help`); it
    // goes before `agent`, which takes no rules of its own. `MCPTool(<server>__*)`
    // covers every tool of one server. The mode stays the careful one.
    const launched = played.processes.at(-1)?.spec.args;
    expect(launched).toEqual([
      '--allow',
      'MCPTool(complot-memory__*)',
      'agent',
      '--no-leader',
      'stdio',
    ]);
    expect(written(played, 'session/new')[0]?.params).toMatchObject({
      _meta: { yoloMode: false, autoMode: false },
    });
  });

  it('lets only the named looking tools of a side panel server through, one rule each', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const rec = recorder('C:workproject', CONTROLS);
    const session = await driver.open(
      rec.options({
        toolServers: [
          {
            name: 'complot-panel',
            url: 'http://127.0.0.1:9/mcp/panel',
            headers: {},
            allowAhead: ['read', 'console'],
            preload: true,
          },
        ],
      }),
    );
    cleanup.push(() => session.close());
    // `MCPTool(<server>__<tool>)`: the bundled documentation's `server__tool` form (1.0.112).
    // No rule for the server as a whole: pressing and typing follow the mode.
    expect(played.processes.at(-1)?.spec.args).toEqual([
      '--allow',
      'MCPTool(complot-panel__read)',
      '--allow',
      'MCPTool(complot-panel__console)',
      'agent',
      '--no-leader',
      'stdio',
    ]);
  });

  it('restarts the session to change the permission mode', async () => {
    const driver = setup(SCENARIOS.tiny());
    await driver.probe();
    const session = await driver.open(recorder('C:\\work\\project', CONTROLS).options());
    cleanup.push(() => session.close());
    expect(await session.setControl('permissionMode', 'auto')).toBe('restartNeeded');
  });

  it('runs a tiny turn and reports the context Grok used', async () => {
    const played = SCENARIOS.tiny();
    const driver = setup(played);
    await driver.probe();
    const rec = recorder('C:\\work\\project', CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    expect((await rec.next('session')).providerSessionId).toBe(SESSION_ID);
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    const ended = await rec.next('turnEnded');
    expect(ended).toMatchObject({ status: 'completed', model: 'grok-4.5' });
    expect(rec.events.find((event) => event.type === 'textDone')).toMatchObject({ text: 'ok' });
    expect(rec.events.find((event) => event.type === 'context')).toMatchObject({
      windowTokens: 256000,
    });
    expect(written(played, 'session/set_config_option').map((m) => m.params)).toEqual([
      { sessionId: SESSION_ID, configId: 'model', value: 'grok-4.5' },
      { sessionId: SESSION_ID, configId: 'reasoning_effort', value: 'low' },
    ]);
  });

  it('says once when Grok decided a call itself instead of asking', async () => {
    const driver = setup(replay(fixture('decided-alone')));
    await driver.probe();
    const rec = recorder('C:\\work\\project', CONTROLS);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({
      text: 'Use your shell tool to run exactly this command: rm note.txt',
      attachments: [],
    });
    await rec.next('turnEnded');
    const notices = rec.events.filter((event) => event.type === 'notice');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ code: 'decidedAlone', text: grokStrings.en.decidedAlone });
    expect(rec.requests).toEqual([]);
    const tools = rec.events.flatMap((event) => (event.type === 'tool' ? [event.tool] : []));
    expect(tools[0]).toMatchObject({ name: 'run_terminal_command', category: 'command' });
    const last = tools.at(-1);
    expect(last?.status).toBe('failed');
    expect(last?.detail).toMatchObject({ type: 'command', command: 'rm note.txt' });
    // Grok's own refusal, in its words, and marked as the tool's.
    expect(last?.detail?.type === 'command' && last.detail.output).toContain('Auto mode blocked');
    expect(last?.deniedBy).toBe('tool');
    expect(tools.slice(0, -1).every((call) => call.deniedBy === undefined)).toBe(true);
  });
});

it('names its controls in the interface language; the values keep the words of the tool', async () => {
  const driver = setup(SCENARIOS.tiny());
  const en = await driver.controls({ model: 'grok-4.5' });
  language = 'es';
  try {
    const shown = await driver.controls({ model: 'grok-4.5' });
    const labels = shown.map((control) => control.label);
    expect(labels).toEqual(['Modelo', 'Esfuerzo de razonamiento', 'Modo de permisos']);
    expect(shown.map((control) => control.options.map((option) => option.label))).toEqual(
      en.map((control) => control.options.map((option) => option.label)),
    );
  } finally {
    language = 'en';
  }
});

it('starts every Grok with its own updater off, as its docs tell an agent host to', async () => {
  // Grok 1.0.106's docs: the stdio agent updates itself in the background when it runs
  // from its managed install, and `GROK_DISABLE_AUTOUPDATER=1` is the per-process switch.
  const played = SCENARIOS.tiny();
  const driver = setup(played);
  await driver.probe();
  const session = await driver.open(recorder('C:workproject', CONTROLS).options());
  cleanup.push(() => session.close());
  const usage = replay(fixture('billing'), { only: [1] });
  await setup(usage).limits();
  const starts = [...played.processes, ...usage.processes];
  expect(starts.length).toBeGreaterThanOrEqual(3);
  for (const start of starts) expect(start.spec.env.GROK_DISABLE_AUTOUPDATER).toBe('1');
});

describe('grok plan, as its usage answer names it', () => {
  // Grok 1.0.112 often announces no settings (so no plan) within 14 s of a start without a
  // session; its usage answer names the plan (`subscription_tier`) every time.
  it('the probe asks the usage answer of the Grok that answered and shows its plan as written', async () => {
    const played = replay(fixture('billing'), { only: [1] });
    const driver = setup(played, { probePlan: true });
    const probe = await driver.probe();
    expect(probe).toMatchObject({ state: 'ready', account: { label: null, plan: 'Premium' } });
    expect(played.processes[0]?.written.map((message) => message.method)).toEqual([
      'initialize',
      '_x.ai/billing',
    ]);
    expect(played.processes[0]?.closed).toBe(true);
  });

  it('an added home’s plan comes from the same answer, in that home', async () => {
    const played = replay(fixture('billing-new-week'), { only: [1] });
    const driver = setup(played, { probePlan: true });
    const home = { GROK_HOME: 'C:\\data\\accounts\\grok\\a1b2c3d4' };
    expect(await driver.homeAccount(home)).toEqual({
      state: 'ready',
      reason: null,
      account: { label: null, plan: 'X Premium' },
    });
  });

  it('a Grok whose usage answer fails is still ready, with no plan made up', async () => {
    const played = replay(fixture('billing'), { only: [2] });
    const driver = setup(played, { probePlan: true });
    const probe = await driver.probe();
    expect(probe.state).toBe('ready');
    expect(probe.account).toBeNull();
  });

  it('reads the plan only where Grok writes it', () => {
    expect(grokPlan({ subscription_tier: 'SuperGrok Heavy', config: {} })).toBe('SuperGrok Heavy');
    expect(grokPlan({ subscription_tier: ' ' })).toBeNull();
    expect(grokPlan({ config: { subscription_tier: 'Premium' } })).toBeNull();
    expect(grokPlan(null)).toBeNull();
  });
});

describe('grok usage, as its own billing request reports it', () => {
  // The answer's shape as Grok 1.0.106 sent it to `_x.ai/billing`; its values are invented.
  it('reads the share of the period’s credits, under the period’s own reset', async () => {
    const played = replay(fixture('billing'), { only: [1] });
    const driver = setup(played);
    const limits = await driver.limits();
    expect(limits).toMatchObject({
      providerId: 'grok',
      state: 'ok',
      unavailable: null,
      windows: [
        {
          id: 'weekly',
          // Grok's own name for the period's row on its usage screen (1.0.112).
          label: 'Weekly limit',
          usedPercent: 37,
          resetsAt: Date.parse('2026-12-15T10:00:00Z'),
          durationMs: 7 * 24 * 3_600_000,
        },
      ],
    });
    // Asked without a session, and the agent started for it is gone.
    expect(played.processes).toHaveLength(1);
    expect(played.processes[0]?.written.map((message) => message.method)).toEqual([
      'initialize',
      '_x.ai/billing',
    ]);
    expect(played.processes[0]?.closed).toBe(true);
  });

  it("reads an added account's usage in its own home, with the program itself, the updater off", async () => {
    const played = replay(fixture('billing'), { only: [1] });
    const driver = setup(played);
    const home = { GROK_HOME: 'C:\\data\\accounts\\grok\\a1b2c3d4' };
    const limits = await driver.homeLimits(home);
    expect(limits?.windows.map((window) => window.usedPercent)).toEqual([37]);
    expect(played.processes).toHaveLength(1);
    expect(played.processes[0]?.spec.env).toEqual({
      GROK_HOME: home.GROK_HOME,
      GROK_DISABLE_AUTOUPDATER: '1',
    });
    expect(played.processes[0]?.written.map((message) => message.method)).toEqual([
      'initialize',
      '_x.ai/billing',
    ]);
  });

  it("never asks the tool's own home for an added account, nor an added home for its own", async () => {
    const played = replay(fixture('billing'), { only: [1] });
    const driver = setup(played);
    // No home named: nothing is started for an added account.
    expect(await driver.homeLimits({})).toBeNull();
    expect(played.processes).toEqual([]);
    await driver.limits();
    expect(played.processes[0]?.spec.env).toEqual({ GROK_DISABLE_AUTOUPDATER: '1' });
  });

  it('a new week before Grok is used: its answer leaves the zero out, and that is 0 %', async () => {
    // Recorded from Grok 1.0.112 on 2026-12-14 at 23:42 UTC, 5 h after its weekly period began:
    // the same fields as a week in use, with `creditUsagePercent` left out (its JSON drops a zero).
    const played = replay(fixture('billing-new-week'), { only: [1] });
    const limits = await setup(played).limits();
    expect(limits).toMatchObject({
      state: 'ok',
      unavailable: null,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly limit',
          usedPercent: 0,
          resetsAt: Date.parse('2026-12-21T18:44:03.820Z'),
          durationMs: 7 * 24 * 3_600_000,
        },
      ],
    });
  });

  it('a Grok without the request says so, with no window and no zero', async () => {
    const played = replay(fixture('billing'), { only: [2] });
    const driver = setup(played);
    const limits = await driver.limits();
    expect(limits?.windows).toEqual([]);
    expect(limits?.unavailable).toBe(grokStrings.en.limits);
  });

  it('asks Grok 2 its own usage request first, and Grok 1 (or an unread version) its billing', () => {
    // Grok 2.0.21 has no `_x.ai/billing` ("unknown ACP extension method") and answers
    // `_x.ai/account/usage` (signed out: "Authentication required"); 1.0.112 has only billing.
    expect(usageMethods('2.0.21')).toEqual([ACCOUNT_USAGE_METHOD, BILLING_METHOD]);
    expect(usageMethods('1.0.112')).toEqual([BILLING_METHOD, ACCOUNT_USAGE_METHOD]);
    expect(usageMethods(null)).toEqual([BILLING_METHOD, ACCOUNT_USAGE_METHOD]);
  });

  it('an answer that holds no share of a period is nothing, not a zero', () => {
    expect(grokWindows({ config: { prepaidBalance: { val: 0 } } })).toBeNull();
    expect(grokWindows(null)).toBeNull();
    const limits = grokLimits({ config: {} }, grokStrings.en.limitsNone, 5);
    expect(limits).toMatchObject({
      windows: [],
      unavailable: grokStrings.en.limitsNone,
      updatedAt: 5,
    });
  });
});

describe('grok sign-in, as each version says it', () => {
  // Grok 2.0.21 ("unified") answered `initialize` signed out with only this sign-in and no
  // default, and `grok whoami --format json` with this, exit 0 (scratch homes, 2026-12-15).
  const GROK2_METHODS = [{ id: 'grok.com', name: 'Cursor', description: 'Sign in with Cursor' }];
  const SIGNED_OUT = `${JSON.stringify(
    {
      status: 'unauthenticated',
      isAuthenticated: false,
      hasAccessToken: false,
      hasRefreshToken: false,
      message: 'Not logged in',
    },
    null,
    2,
  )}\n`;
  // Not seen here: no sign-in was finished. Its help says the output follows `agent status`,
  // whose signed-in shape is the Cursor driver's test; the values are invented.
  const SIGNED_IN = JSON.stringify({
    status: 'authenticated',
    isAuthenticated: true,
    hasAccessToken: true,
    hasRefreshToken: true,
    userInfo: { email: 'ana.lopez@example.com', userId: 1 },
  });

  /** The recorded exchange, with `initialize` answered as Grok 2.0.21 answered it signed out. */
  function asGrok2(): Replay {
    const recording = fixture('tiny-resume').map((entry) => {
      const message = entry.msg as { result?: Record<string, unknown> };
      const result = message.result;
      if (entry.dir !== 'in' || result === undefined || !Array.isArray(result.authMethods)) {
        return entry;
      }
      const meta = (result._meta ?? {}) as Record<string, unknown>;
      return {
        ...entry,
        msg: {
          ...message,
          result: {
            ...result,
            authMethods: GROK2_METHODS,
            _meta: { ...meta, agentVersion: '2.0.21', defaultAuthMethodId: null },
          },
        },
      };
    });
    return replay(recording, { only: [1, 2] });
  }

  /** Answers every short command with `stdout`, and keeps what was run. */
  function whoami(stdout: string, extra: { code?: number | null; timedOut?: boolean } = {}) {
    const runs: ProcessSpec[] = [];
    const run: CommandRunner = async (spec) => {
      runs.push(spec);
      return {
        code: extra.code === undefined ? 0 : extra.code,
        stdout,
        stderr: '',
        timedOut: extra.timedOut ?? false,
      };
    };
    return { run, runs };
  }

  /** Runs `work` with `XAI_API_KEY` set to `key` (or unset), then puts it back. */
  async function withKey<T>(key: string | undefined, work: () => Promise<T>): Promise<T> {
    const before = process.env.XAI_API_KEY;
    if (key === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = key;
    try {
      return await work();
    } finally {
      if (before === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = before;
    }
  }

  const ADDED = { GROK_AUTH_PATH: 'C:\\data\\accounts\\grok\\a1b2c3d4\\auth.json' };

  it('reads the answer whoami gives, and nothing else of it', () => {
    expect(whoamiSignedIn(SIGNED_OUT)).toBe(false);
    expect(whoamiSignedIn(SIGNED_IN)).toBe(true);
    expect(whoamiSignedIn('Not logged in\n')).toBeNull();
    expect(whoamiSignedIn('{}')).toBeNull();
    expect(whoamiSignedIn(JSON.stringify({ isAuthenticated: 'yes' }))).toBeNull();
  });

  it('an added Grok 2 account is signed in when its whoami, asked in that home, says so', async () => {
    const asked = whoami(SIGNED_IN);
    const driver = setup(asGrok2(), { run: asked.run });
    const read = await driver.homeAccount(ADDED);
    expect(read).toEqual({ state: 'ready', reason: null, account: { label: null, plan: null } });
    expect(JSON.stringify(read)).not.toContain('@');
    expect(asked.runs.map((spec) => [spec.path, spec.args, spec.env])).toEqual([
      [
        process.execPath,
        ['whoami', '--format', 'json'],
        { ...ADDED, GROK_DISABLE_AUTOUPDATER: '1' },
      ],
    ]);
  });

  it('an added Grok 2 account is signed out when its whoami says nobody is', async () => {
    const asked = whoami(SIGNED_OUT);
    const driver = setup(asGrok2(), { run: asked.run });
    expect(await driver.homeAccount(ADDED)).toEqual({
      state: 'signedOut',
      reason: grokStrings.en.signedOut,
      account: null,
    });
  });

  it('a Grok 2 whoami that gives no answer never makes an account signed out', async () => {
    for (const asked of [
      whoami('error: unexpected argument', { code: 2 }),
      whoami('', { code: null, timedOut: true }),
    ]) {
      const driver = setup(asGrok2(), { run: asked.run });
      expect(await driver.homeAccount(ADDED)).toEqual({
        state: 'error',
        reason: grokStrings.en.whoamiFailed,
        account: null,
      });
    }
  });

  it('the own Grok 2 account follows its whoami, unless an xAI API key is set', async () => {
    await withKey(undefined, async () => {
      const out = whoami(SIGNED_OUT);
      const probe = await setup(asGrok2(), { run: out.run }).probe();
      expect(probe).toMatchObject({
        state: 'signedOut',
        reason: grokStrings.en.signedOut,
        version: '2.0.21',
      });
      expect(out.runs.map((spec) => spec.env)).toEqual([{ GROK_DISABLE_AUTOUPDATER: '1' }]);

      const signedIn = await setup(asGrok2(), { run: whoami(SIGNED_IN).run }).probe();
      expect(signedIn).toMatchObject({ state: 'ready', reason: null, version: '2.0.21' });

      const silent = await setup(asGrok2(), { run: whoami('', { code: 1 }).run }).probe();
      expect(silent.state).toBe('ready');
    });
    await withKey('xai-test', async () => {
      const keyed = whoami(SIGNED_OUT);
      const probe = await setup(asGrok2(), { run: keyed.run }).probe();
      expect(probe.state).toBe('ready');
      expect(keyed.runs).toEqual([]);
    });
  });

  it('Grok 1 is read as before: its kept sign-in, never a whoami it does not have', async () => {
    // 1.0.112 refuses `whoami --format` ("unexpected argument '--format' found").
    const asked = whoami(SIGNED_OUT);
    const driver = setup(SCENARIOS.tiny(), { run: asked.run });
    expect(await driver.homeAccount(ADDED)).toMatchObject({ state: 'ready' });
    expect(await driver.probe()).toMatchObject({ state: 'ready', version: '1.0.96' });
    expect(asked.runs).toEqual([]);
  });
});
