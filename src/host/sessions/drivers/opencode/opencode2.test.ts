/**
 * The OpenCode driver against OpenCode 2 (2.5.1, run in scratch homes with the
 * harness, sanitized). Its commands' answers: `v2-models.txt` (`opencode models`),
 * `v2-agents.json` (`opencode debug agents`), and the helps of `acp`, `models` and
 * `debug agents`. `v2-session.jsonl` is a first session on a fresh install that
 * chooses a model with variants; `v2-tiny-resume`, `v2-interrupt`, `v2-turn`
 * (two turns on one process), `v2-approval`, `v2-image` and `v2-fork` are turns,
 * and `v2-converted-turn` one in a conversation OpenCode 1.19.6 began, converted by 2.5.1, all
 * with its free models (opencode/big-pickle, opencode/nemotron-3.5-super-vl-free).
 * OpenCode 1's own tests are in `opencode.test.ts`.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { presentControls } from '../../../../shared/wording.ts';
import type { DriverContext } from '../../driver.ts';
import type { CommandRunner, ProcessSpec } from '../acp/process.ts';
import {
  countProcesses,
  loadRecording,
  type Recorded,
  type Replay,
  replay,
} from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { carefulRules, parseAgents, parseDebugAgents, parseModelList } from './catalog.ts';
import { buildControls } from './controls.ts';
import {
  directServers,
  inlineRules,
  listsSwitch,
  logSwitches,
  npmPrograms,
  OpenCodeDriver,
  STANDALONE,
  shapeOf,
} from './index.ts';
import { promptRefusal } from './refusal.ts';
import { openCodeWords } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const text = (name: string) => readFileSync(here(name), 'utf8');
const V2 = {
  models: text('v2-models.txt'),
  agents: text('v2-agents.json'),
  acpHelp: text('v2-acp-help.txt'),
  modelsHelp: text('v2-models-help.txt'),
  agentsHelp: text('v2-debug-agents-help.txt'),
};
const V1_ACP_HELP = text('acp-help.txt');
const V1_MODELS_HELP = text('v1-models-help.txt');
const CWD = 'C:\\work\\project';
const FREE = 'opencode/deepseek-v4.1-flash-free';

/**
 * OpenCode 2's commands, as recorded. What it does not have (`models --verbose`,
 * `agent list`) fails as it does: its usage and exit code 1.
 */
function opencode2(seen: ProcessSpec[]): CommandRunner {
  return async (spec) => {
    seen.push(spec);
    const answer = (stdout: string, code = 0) => ({ code, stdout, stderr: '', timedOut: false });
    switch (spec.args.join(' ')) {
      case 'acp --help':
        return answer(V2.acpHelp);
      case 'models --help':
        return answer(V2.modelsHelp);
      case 'debug agents --help':
        return answer(V2.agentsHelp);
      case 'models':
      case `models ${STANDALONE}`:
        return answer(V2.models);
      case 'debug agents':
      case `debug agents ${STANDALONE}`:
        return answer(V2.agents);
      default:
        return answer('', 1);
    }
  };
}

/** The recording with the version OpenCode reports set to another one. */
function reporting(version: string): Recorded[] {
  return loadRecording(here('v2-session.jsonl')).map((entry) => {
    const result = entry.msg.result as { agentInfo?: { version?: string } } | undefined;
    if (entry.dir !== 'in' || result?.agentInfo === undefined) return entry;
    return {
      ...entry,
      msg: { ...entry.msg, result: { ...result, agentInfo: { ...result.agentInfo, version } } },
    };
  });
}

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

interface Setup {
  readonly driver: OpenCodeDriver;
  readonly played: Replay;
  readonly commands: ProcessSpec[];
  readonly said: string[];
  readonly cacheDir: string;
}

function setup(
  recording = loadRecording(here('v2-session.jsonl')),
  kept?: string,
  deps: {
    readonly now?: () => number;
    readonly before?: (spec: ProcessSpec) => Promise<void>;
  } = {},
): Setup {
  const cacheDir = kept ?? mkdtempSync(join(tmpdir(), 'complot-opencode2-test-'));
  const commands: ProcessSpec[] = [];
  const said: string[] = [];
  const played = replay(recording);
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    language: 'en',
    log: {
      debug: () => undefined,
      info: (message) => void said.push(message),
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new OpenCodeDriver(context, {
    start: played.start,
    run: async (spec, ...rest) => {
      await deps.before?.(spec);
      return opencode2(commands)(spec, ...rest);
    },
    candidates: () => [process.execPath],
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });
  cleanup.push(async () => {
    await driver.dispose();
    if (kept === undefined) rmSync(cacheDir, { recursive: true, force: true });
    for (const process of played.processes) expect(process.unexpected).toEqual([]);
  });
  return { driver, played, commands, said, cacheDir };
}

describe('OpenCode 2 catalog', () => {
  it('reads the model ids alone, and the agents from their JSON with their rules and names', () => {
    const models = parseModelList(V2.models);
    expect(models).toHaveLength(11);
    expect(models[0]).toMatchObject({
      id: 'opencode/big-pickle',
      providerId: 'opencode',
      name: 'big-pickle',
      variants: [],
      idOnly: true,
    });
    // OpenCode 1's parser finds nothing in it, as OpenCode 2's finds nothing in OpenCode 1's.
    expect(parseAgents(V2.agents)).toEqual([]);
    const agents = parseDebugAgents(V2.agents);
    expect(agents.map((agent) => [agent.name, agent.label, agent.kind, agent.hidden])).toEqual([
      ['build', 'Build', 'primary', false],
      ['compaction', 'Compaction', 'primary', true],
      ['explore', 'Explore', 'subagent', false],
      ['general', 'General', 'subagent', false],
      ['plan', 'Plan', 'primary', false],
      ['summary', 'Summary', 'primary', true],
      ['title', 'Title', 'primary', true],
    ]);
    expect(parseDebugAgents('Unexpected positional argument')).toEqual([]);
  });

  it('writes each listed id properly until a session names it', () => {
    const catalog = {
      models: parseModelList(V2.models),
      agents: [],
      currentModel: null,
      providers: {},
      agentHints: {},
      offeredAgents: null,
    };
    const shown = presentControls('opencode', buildControls(catalog, {}, openCodeWords('en')));
    const labels = shown.find((control) => control.role === 'model')?.options;
    expect(labels?.map((option) => [option.id, option.label])).toEqual([
      ['opencode/big-pickle', 'Big Pickle'],
      ['opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash Free'],
      ['opencode/flint-v1.1-free', 'Flint V1.1 Free'],
      ['opencode/hy4-flash-free', 'Hy4 Flash Free'],
      ['opencode/iceman-free', 'Iceman Free'],
      ['opencode/mimo-v2.6-flash-free', 'MiMo V2.6 Flash Free'],
      ['opencode/muse-ember-1.1-free', 'Muse Ember 1.1 Free'],
      ['opencode/nemotron-3.5-lightning-free', 'Nemotron 3.5 Lightning Free'],
      ['opencode/nemotron-3.5-super-vl-free', 'Nemotron 3.5 Super VL Free'],
      ['opencode/subq-savant-1.4-free', 'SubQ Savant 1.4 Free'],
      ['opencode/tidepool-alpha-free', 'Tidepool Alpha Free'],
    ]);
    // The names a session showed win (2.5.1 wrote these for the same ids).
    const named = { ...catalog, names: { 'opencode/hy4-flash-free': 'Hy4 flash Free' } };
    const after = presentControls('opencode', buildControls(named, {}, openCodeWords('en')));
    expect(after.find((control) => control.role === 'model')?.options[3]?.label).toBe(
      'Hy4 flash Free',
    );
  });

  it('asks before edits, commands and outside work, and never widens plan’s refusal', () => {
    const agents = parseDebugAgents(V2.agents);
    const build = agents.find((agent) => agent.name === 'build') ?? null;
    const plan = agents.find((agent) => agent.name === 'plan') ?? null;
    // OpenCode 2 allows everything to build, its outside work included.
    expect(carefulRules(build)).toEqual({ edit: 'ask', bash: 'ask', external_directory: 'ask' });
    expect(carefulRules(plan)).toEqual({ bash: 'ask', external_directory: 'ask' });
    // Its command permission is `shell`: a refusal of it is a refusal of `bash`.
    const refused = parseDebugAgents(
      JSON.stringify([
        {
          id: 'careful',
          mode: 'primary',
          permissions: [
            { action: '*', resource: '*', effect: 'allow' },
            { action: 'shell', resource: '*', effect: 'deny' },
          ],
        },
      ]),
    );
    expect(carefulRules(refused[0] ?? null)).toEqual({ edit: 'ask', external_directory: 'ask' });
  });
});

describe('OpenCode 2 switches', () => {
  it('sets the log to its error lines in the spelling each help lists', () => {
    expect(logSwitches(V2.acpHelp)).toEqual(['--print-logs', '--log-level', 'error']);
    expect(logSwitches(V1_ACP_HELP)).toEqual(['--print-logs', '--log-level', 'ERROR']);
    expect(logSwitches('opencode acp\n  --port  port to listen on')).toEqual([]);
  });

  it('finds --standalone only where a command’s help lists it', () => {
    expect(listsSwitch(V2.modelsHelp, STANDALONE)).toBe(true);
    expect(listsSwitch(V2.agentsHelp, STANDALONE)).toBe(true);
    expect(listsSwitch(V2.acpHelp, STANDALONE)).toBe(false);
    expect(listsSwitch(V1_MODELS_HELP, STANDALONE)).toBe(false);
  });

  it('knows each version’s way; one it does not know is read as the newest', () => {
    expect(shapeOf('1.19.6')).toEqual({ shape: 1, known: true });
    expect(shapeOf('1.19.0')).toEqual({ shape: 1, known: true });
    expect(shapeOf('2.5.1')).toEqual({ shape: 2, known: true });
    expect(shapeOf('3.0.0')).toEqual({ shape: 2, known: false });
    expect(shapeOf('dev')).toEqual({ shape: 2, known: false });
    // Not probed yet: what this driver always did.
    expect(shapeOf(null)).toEqual({ shape: 1, known: true });
  });

  it('adds the rules to an inline configuration, and never widens what it refuses', () => {
    const rules = { edit: 'ask', bash: 'ask', external_directory: 'ask' };
    expect(inlineRules(undefined, {})).toEqual({});
    const merged = JSON.parse(
      inlineRules(JSON.stringify({ theme: 'x', permission: { bash: 'deny' } }), rules)
        .OPENCODE_CONFIG_CONTENT ?? '{}',
    );
    expect(merged).toEqual({
      theme: 'x',
      permission: { bash: 'deny', edit: 'ask', external_directory: 'ask' },
    });
    const everything = JSON.parse(
      inlineRules(JSON.stringify({ permission: 'deny' }), rules).OPENCODE_CONFIG_CONTENT ?? '{}',
    );
    expect(everything.permission).toEqual({ '*': 'deny' });
  });

  it('lists the app’s own up-front servers in the configuration with Code Mode off', () => {
    const memory = {
      name: 'complot-memory',
      url: 'http://127.0.0.1:1/mcp/memory',
      headers: { Authorization: 'Bearer t' },
      own: true,
      preload: true,
    };
    expect(directServers(undefined, [])).toEqual({});
    const config = JSON.parse(
      directServers(
        JSON.stringify({ permission: { bash: 'ask' }, mcp: { mine: { type: 'local' } } }),
        [memory],
      ).OPENCODE_CONFIG_CONTENT ?? '{}',
    );
    expect(config).toEqual({
      permission: { bash: 'ask' },
      mcp: {
        mine: { type: 'local' },
        'complot-memory': {
          type: 'remote',
          url: 'http://127.0.0.1:1/mcp/memory',
          headers: { Authorization: 'Bearer t' },
          oauth: false,
          codemode: false,
        },
      },
    });
  });
});

describe('opencode driver, OpenCode 2 (replayed)', () => {
  it('lists models and agents with OpenCode 2’s own commands, each on a private server', async () => {
    const { driver, commands } = setup();
    const probe = await driver.probe();
    expect(probe).toMatchObject({ state: 'ready', version: '2.5.1' });
    const controls = await driver.controls({});
    const ran = commands.map((spec) => spec.args.join(' '));
    expect(ran).toEqual(
      expect.arrayContaining([`models ${STANDALONE}`, `debug agents ${STANDALONE}`]),
    );
    expect(ran.some((args) => args.includes('--verbose') || args.startsWith('agent '))).toBe(false);
    // Every command but `acp` starts OpenCode 2's background service unless it runs on its own.
    for (const args of ran.filter((entry) => !entry.endsWith('--help'))) {
      expect(args.startsWith('acp') || args.endsWith(STANDALONE)).toBe(true);
    }
    const model = controls.find((control) => control.id === 'model');
    expect(model?.options).toHaveLength(11);
    expect(model?.options[0]).toMatchObject({ id: 'opencode/big-pickle', group: 'OpenCode' });
    expect(model?.value).toBe('opencode/big-pickle');
    const agent = controls.find((control) => control.id === 'agent');
    // Its own names; the agents it hides are not offered.
    expect(agent?.options.map((option) => [option.id, option.label])).toEqual([
      ['build', 'Build'],
      ['plan', 'Plan'],
    ]);
  });

  it('has its models for whoever asks before the first look ended, or before it began', async () => {
    // The window asks as it opens; on a busy computer the look takes a while longer.
    const during = setup();
    const looking = during.driver.probe();
    const asked = await during.driver.controls({});
    await looking;
    expect(asked.find((control) => control.id === 'model')?.options).toHaveLength(11);

    // Asked with no look at all, OpenCode 1's commands fail; what is asked next is not theirs.
    const before = setup();
    const early = before.driver.controls({});
    await before.driver.probe();
    const after = await before.driver.controls({});
    expect((await early).find((control) => control.id === 'model')).toBeUndefined();
    expect(after.find((control) => control.id === 'model')?.options).toHaveLength(11);
  });

  it('answers at once with the lists it knows, however old, and reads them again behind', async () => {
    const slow = Promise.withResolvers<void>();
    let now = 0;
    let holds = false;
    let listings = 0;
    const { driver } = setup(undefined, undefined, {
      now: () => now,
      before: async (spec) => {
        if (spec.args[0] !== 'models' || spec.args.includes('--help')) return;
        listings++;
        if (holds) await slow.promise;
      },
    });
    await driver.probe();
    await driver.controls({});
    expect(listings).toBe(1);

    // Eleven minutes later the tool takes its time: a thread, a step of a plan, a menu do not.
    holds = true;
    now = 11 * 60_000;
    const old = await driver.controls({});
    expect(old.find((control) => control.id === 'model')?.options).toHaveLength(11);
    await expect.poll(() => listings).toBe(2);
    await driver.controls({});
    expect(listings).toBe(2);

    // After an update what is known may not be true: that one is waited for.
    await driver.release();
    let answered = false;
    const after = driver.controls({}).then(() => {
      answered = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answered).toBe(false);
    slow.resolve();
    await after;
  });

  it('applies the chosen model, then shows the names and variants the session showed', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'complot-opencode2-test-'));
    cleanup.push(() => rmSync(cacheDir, { recursive: true, force: true }));
    const { driver, played } = setup(undefined, cacheDir);
    await driver.probe();
    const session = await driver.open(recorder(CWD, { model: FREE }).options());
    const written = played.processes[1]?.written ?? [];
    expect(written).toContainEqual(
      expect.objectContaining({
        method: 'session/set_config_option',
        params: expect.objectContaining({ configId: 'model', value: FREE }),
      }),
    );
    await session.close();
    const controls = await driver.controls({ model: FREE });
    const model = controls.find((control) => control.id === 'model');
    expect(model?.options.slice(0, 2).map((option) => option.label)).toEqual([
      'Big Pickle',
      'DeepSeek V4.1 Flash Free',
    ]);
    const variant = controls.find((control) => control.id === 'effort');
    expect(variant?.options.map((option) => option.id)).toEqual(['low', 'high', 'max', 'default']);
    // The next start shows them before any session of its own.
    const again = setup(loadRecording(here('v2-session.jsonl')), cacheDir);
    await again.driver.probe();
    const shown = await again.driver.controls({ model: FREE });
    expect(shown.find((control) => control.id === 'model')?.options[1]?.label).toBe(
      'DeepSeek V4.1 Flash Free',
    );
    expect(shown.some((control) => control.id === 'effort')).toBe(true);
  });

  it('keeps its error stream to error lines: the switch, and the variable its server reads', async () => {
    const { driver, played } = setup();
    await driver.probe();
    const session = await driver.open(recorder(CWD, { model: FREE }).options());
    cleanup.push(() => session.close());
    const spec = played.processes[1]?.spec;
    expect(spec?.args).toEqual(['acp', '--print-logs', '--log-level', 'error']);
    expect(spec?.env.OPENCODE_LOG_LEVEL).toBe('ERROR');
    expect(spec?.env.OPENCODE_DISABLE_AUTOUPDATE).toBe('true');
  });

  it('asks first through its inline configuration, beside the instructions', async () => {
    const { driver, played } = setup();
    await driver.probe();
    const own = [{ name: 'complot-memory', url: 'http://127.0.0.1:9/mcp', headers: {}, own: true }];
    const session = await driver.open(
      recorder(CWD, { model: FREE }).options({
        instructions: 'You are Research.',
        toolServers: own,
      }),
    );
    cleanup.push(() => session.close());
    const env = played.processes[1]?.spec.env ?? {};
    // OpenCode 2 does not read this variable: rules there would leave the session unguarded.
    expect(env.OPENCODE_PERMISSION).toBeUndefined();
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as {
      permission?: Record<string, string>;
      instructions?: string[];
    };
    expect(config.permission).toEqual({
      edit: 'ask',
      bash: 'ask',
      external_directory: 'ask',
      'complot-memory_*': 'allow',
    });
    expect(config.instructions).toHaveLength(1);
    expect(readFileSync(config.instructions?.[0] ?? '', 'utf8')).toBe('You are Research.');
    // Plan refuses edits: changing to it changes the rules, so the process restarts.
    expect(await session.setControl('agent', 'plan')).toBe('restartNeeded');
  });

  it('lets the side panel’s looking tools through by name, asks before its acts under Ask first', async () => {
    const { driver, played } = setup();
    await driver.probe();
    const panel = {
      name: 'complot-panel',
      url: 'http://127.0.0.1:9/mcp/panel',
      headers: { Authorization: 'Bearer t' },
      allowAhead: ['read', 'screenshot', 'console'],
      preload: true,
    };
    const session = await driver.open(
      recorder(CWD, { model: FREE, permissionMode: 'ask' }).options({ toolServers: [panel] }),
    );
    cleanup.push(() => session.close());
    const env = played.processes[1]?.spec.env ?? {};
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as {
      permission?: Record<string, string>;
      mcp?: Record<string, Record<string, unknown>>;
    };
    // `<server>_<tool>`, OpenCode's own name for a server's tool; the last matching rule wins,
    // so the server's other tools ask and the named ones go through.
    expect(Object.entries(config.permission ?? {})).toEqual([
      ['edit', 'ask'],
      ['bash', 'ask'],
      ['external_directory', 'ask'],
      ['complot-panel_*', 'ask'],
      ['complot-panel_read', 'allow'],
      ['complot-panel_screenshot', 'allow'],
      ['complot-panel_console', 'allow'],
    ]);
    // Called directly, as 0.2.11 does for the app's servers: Code Mode off.
    expect(config.mcp?.['complot-panel']).toMatchObject({ codemode: false, oauth: false });
    const listed = played.processes[1]?.written.find((m) => m.method === 'session/new');
    expect(JSON.stringify(listed?.params ?? {})).not.toContain('complot-panel');
  });

  it('leaves the side panel’s acts to OpenCode’s own settings under As configured', async () => {
    const { driver, played } = setup();
    await driver.probe();
    const panel = {
      name: 'complot-panel',
      url: 'http://127.0.0.1:9/mcp/panel',
      headers: {},
      allowAhead: ['read'],
      preload: true,
    };
    const session = await driver.open(
      recorder(CWD, { model: FREE, permissionMode: 'config' }).options({ toolServers: [panel] }),
    );
    cleanup.push(() => session.close());
    const env = played.processes[1]?.spec.env ?? {};
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as {
      permission?: Record<string, string>;
    };
    expect(config.permission).toEqual({ 'complot-panel_read': 'allow' });
  });

  it('reads a version it does not know as the newest, and says so once', async () => {
    const { driver, commands, said } = setup(reporting('3.0.0'));
    const probe = await driver.probe();
    expect(probe.version).toBe('3.0.0');
    await driver.controls({});
    await driver.release();
    await driver.controls({});
    expect(commands.map((spec) => spec.args.join(' '))).toContain(`models ${STANDALONE}`);
    expect(said.filter((line) => line.includes('not known'))).toHaveLength(1);
  });
});

const fixture = (name: string) => loadRecording(here(`${name}.jsonl`));
const PICKLE = { model: 'opencode/big-pickle' };
const V2_SCENARIOS = {
  tiny: () => replay(fixture('v2-tiny-resume'), { only: [1, 2] }),
  interrupt: () => replay(fixture('v2-interrupt')),
  resume: () => replay(fixture('v2-tiny-resume')),
};
const contractPlayed = new WeakMap<object, Replay>();

driverContract({
  name: 'opencode 2 (recorded)',
  create: (context, scenario) => {
    const replayed = V2_SCENARIOS[scenario]();
    const driver = new OpenCodeDriver(context, {
      start: replayed.start,
      run: opencode2([]),
      candidates: () => [process.execPath],
    });
    contractPlayed.set(driver, replayed);
    return driver;
  },
  processes: (driver) => {
    const replayed = contractPlayed.get(driver);
    return replayed ? countProcesses(replayed) : { started: 0, running: 0 };
  },
  cwd: CWD,
  controls: PICKLE,
  prompts: {
    tiny: 'Reply with the single word: ok',
    long: 'Write the numbers from 1 to 300, one per line, and nothing else.',
    resume: 'Which single word did you reply with before? Reply with that word only.',
  },
});

/** OpenCode 2's sentence when its free allowance is spent (2.5.1, its program text). */
const FREE_LIMIT =
  'Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.';

/**
 * `v2-turn` with its first prompt refused the way 2.5.1's agent protocol answers one
 * (hand-written from its program text, marked `handWritten`): no update, then an
 * internal error whose message is the sentence and whose data names the kind.
 */
function refusedFirst(): Recorded[] {
  const entries = fixture('v2-turn');
  const prompt = entries.find(
    (entry) => entry.conn === 2 && entry.dir === 'out' && entry.msg.method === 'session/prompt',
  );
  const id = prompt?.msg.id;
  const at = prompt ? entries.indexOf(prompt) : -1;
  const answer = entries.findIndex(
    (entry, index) => index > at && entry.dir === 'in' && entry.msg.id === id && !entry.msg.method,
  );
  return entries.flatMap((entry, index): Recorded[] => {
    if (index <= at || index > answer) return [entry];
    if (index < answer) return [];
    return [
      {
        conn: 2,
        dir: 'in',
        msg: {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: FREE_LIMIT,
            data: { service: 'session', errorName: 'provider.free-limit' },
          },
          handWritten: true,
        },
      },
    ];
  });
}

describe('opencode driver, OpenCode 2 turns (replayed)', () => {
  it('ends a refused prompt at once with the sentence alone, says the limit, and goes on', async () => {
    const { driver, played } = setup(refusedFirst());
    await driver.probe();
    const rec = recorder(CWD, PICKLE);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({ text: 'Reply with the single word: ok', attachments: [] });
    expect(await rec.next('turnEnded')).toMatchObject({
      status: 'failed',
      error: 'Free usage limit reached.',
    });
    expect(rec.events.filter((event) => event.type === 'notice')).toEqual([
      {
        type: 'notice',
        level: 'error',
        code: 'limitReached',
        text: 'Free usage limit reached.',
        resetsAt: null,
      },
    ]);
    // The prompt was answered: nothing to cancel, and never the offer.
    const written = played.processes[1]?.written ?? [];
    expect(written.some((message) => message.method === 'session/cancel')).toBe(false);
    expect(JSON.stringify(rec.events)).not.toMatch(/subscribe|Connect a provider/);
    const from = rec.events.length;
    await session.send({ text: 'Reply with the single word: yes', attachments: [] });
    expect(await rec.next('turnEnded', from)).toMatchObject({ status: 'completed', error: null });
    expect(rec.events).toContainEqual(expect.objectContaining({ type: 'textDone', text: 'yes' }));
  });

  it('reads a refusal only from an error that names a provider’s kind', () => {
    expect(promptRefusal(FREE_LIMIT, { errorName: 'provider.free-limit' })).toEqual({
      reason: 'Free usage limit reached.',
      limit: true,
    });
    expect(
      promptRefusal('Workspace usage limit reached. Model use is paused until the limit resets.', {
        errorName: 'provider.go-limit',
      }),
    ).toEqual({ reason: 'Workspace usage limit reached.', limit: true });
    expect(promptRefusal('Invalid API key.', { errorName: 'provider.auth' })).toEqual({
      reason: 'Invalid API key.',
      limit: false,
    });
    expect(promptRefusal('Internal service failure', { errorName: 'TypeError' })).toBeNull();
    expect(promptRefusal('Session already has an active ACP prompt', null)).toBeNull();
  });

  it('asks before a command, which OpenCode 2 calls shell, with its own choices', async () => {
    const { driver, played } = setup(fixture('v2-approval'));
    await driver.probe();
    const rec = recorder(CWD, PICKLE);
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({
      text: 'Use your bash tool to run exactly this command: echo hi > note.txt',
      attachments: [],
    });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    expect(rec.requests[0]?.choices).toEqual([
      { id: 'once', label: 'Allow once', role: 'allow' },
      { id: 'always', label: 'Always allow', role: 'allowAlways' },
      { id: 'reject', label: 'Reject', role: 'deny', dismisses: true },
    ]);
    const tools = rec.events.flatMap((event) => (event.type === 'tool' ? [event.tool] : []));
    expect(tools.at(-1)).toMatchObject({
      name: 'shell',
      category: 'command',
      status: 'done',
      detail: { command: 'echo hi > note.txt', exitCode: 0 },
    });
    expect(played.processes[1]?.spec.env.OPENCODE_PERMISSION).toBeUndefined();
  });

  it('sends a picture and reads the answer', async () => {
    const { driver } = setup(fixture('v2-image'));
    const probe = await driver.probe();
    expect(probe.capabilities).toContain('images');
    const rec = recorder(CWD, { model: 'opencode/nemotron-3.5-super-vl-free' });
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    await session.send({
      text: 'What color is this picture? Reply with one word.',
      attachments: [{ kind: 'image', path: here('v2-red.png'), name: 'red.png' }],
    });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    expect(rec.events).toContainEqual(expect.objectContaining({ type: 'textDone', text: 'Red' }));
  });

  it('forks a closed conversation into a new one', async () => {
    const { driver, played } = setup(fixture('v2-fork'));
    const probe = await driver.probe();
    expect(probe.capabilities).toContain('fork');
    const rec = recorder(CWD, PICKLE);
    const session = await driver.open(
      rec.options({ resume: 'ses_d88c0ee10ffeTMr3rxRWieVMdW', fork: true }),
    );
    cleanup.push(() => session.close());
    const id = (await rec.next('session')).providerSessionId;
    expect(id).not.toBe('ses_d88c0ee10ffeTMr3rxRWieVMdW');
    const written = played.processes[1]?.written ?? [];
    expect(written.some((message) => message.method === 'session/fork')).toBe(true);
  });
});

describe('opencode driver, after the move from OpenCode 1', () => {
  it('finds OpenCode 2’s program in an npm prefix, beside where OpenCode 1’s was', () => {
    expect(npmPrograms('C:\\npm')).toEqual([
      join('C:\\npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
      join('C:\\npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
    ]);
  });

  it('resumes a conversation OpenCode 1 began, and its earlier turns are still known', async () => {
    const { driver, played } = setup(fixture('v2-converted-turn'));
    await driver.probe();
    const rec = recorder(CWD, PICKLE);
    const session = await driver.open(rec.options({ resume: 'ses_d88bd2cedffevAnnSUZn5TnUkr' }));
    cleanup.push(() => session.close());
    await session.send({
      text: 'Which two single words did you reply with before, in order? Reply with those two words only.',
      attachments: [],
    });
    expect((await rec.next('turnEnded')).status).toBe('completed');
    expect(rec.events).toContainEqual(
      expect.objectContaining({ type: 'textDone', text: 'ok yes' }),
    );
    expect((await rec.next('session')).providerSessionId).toBe('ses_d88bd2cedffevAnnSUZn5TnUkr');
    const written = played.processes[1]?.written ?? [];
    expect(written.some((message) => message.method === 'session/resume')).toBe(true);
  });
});
