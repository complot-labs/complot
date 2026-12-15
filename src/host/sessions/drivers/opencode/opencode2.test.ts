/**
 * The OpenCode driver against OpenCode 2 (2.5.1, run in scratch homes with the
 * harness, sanitized). Its commands' answers: `v2-models.txt` (`opencode models`),
 * `v2-agents.json` (`opencode debug agents`), and the helps of `acp`, `models` and
 * `debug agents`. `v2-session.jsonl` is a first session on a fresh install that
 * chooses a model with variants. OpenCode 1's own tests are in `opencode.test.ts`.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DriverContext } from '../../driver.ts';
import type { CommandRunner, ProcessSpec } from '../acp/process.ts';
import { loadRecording, type Recorded, type Replay, replay } from '../acp/replay.ts';
import { recorder } from '../contract.test-suite.ts';
import { carefulRules, parseAgents, parseDebugAgents, parseModelList } from './catalog.ts';
import {
  inlineRules,
  listsSwitch,
  logSwitches,
  OpenCodeDriver,
  STANDALONE,
  shapeOf,
} from './index.ts';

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

function setup(recording = loadRecording(here('v2-session.jsonl')), kept?: string): Setup {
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
    run: opencode2(commands),
    candidates: () => [process.execPath],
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
