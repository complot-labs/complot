/**
 * The Cursor driver. `signed-out.jsonl` is a real exchange with the installed
 * agent (2026.09.02-c22c1a3) on a machine where it is not signed in: it
 * answers `initialize` and refuses a session. Nothing else could be recorded
 * there, so the `constructed-*` files are built by hand in the shapes the
 * installed agent's own protocol code sends (its session reply with modes,
 * models and config options; `session/load` replaying the conversation before
 * it answers; a cancelled prompt answering `cancelled`), and
 * `constructed-models.txt` in the format of its `agent models`. They prove
 * the driver against the protocol, not against a live account.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { presentControls } from '../../../../shared/wording.ts';
import type { DriverContext, ProviderDriver } from '../../driver.ts';
import type { CommandRunner } from '../acp/process.ts';
import { countProcesses, loadRecording, type Replay, replay } from '../acp/replay.ts';
import { driverContract, recorder } from '../contract.test-suite.ts';
import { accountOfStatus } from './account.ts';
import { launchArgs, parseModels } from './controls.ts';
import {
  CursorDriver,
  cursorCandidates,
  entryOf,
  NO_UPDATE,
  newestVersion,
  withoutAhead,
} from './index.ts';
import { cursorStrings } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const fixture = (name: string) => loadRecording(here(`${name}.jsonl`));
const MODELS = readFileSync(here('constructed-models.txt'), 'utf8');
const SIGNED_OUT_LIST =
  "Error: Authentication required. Run 'agent login', pass --api-key/--auth-token, or set CURSOR_API_KEY/CURSOR_AUTH_TOKEN.\n";

/** A fake install: a version folder with a `node.exe` and an `index.js` (empty files). */
function install(versions: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'complot-cursor-root-'));
  for (const version of versions) {
    const folder = join(root, 'versions', version);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'node.exe'), '');
    writeFileSync(join(folder, 'index.js'), '');
  }
  return root;
}

const roots: string[] = [];
const ROOT = install(['2026.09.02-c22c1a3']);
roots.push(ROOT);

const listing =
  (stdout: string, code = 0): CommandRunner =>
  async () => ({ code, stdout, stderr: '', timedOut: false });

const SCENARIOS = {
  tiny: () => replay(fixture('constructed-tiny-resume'), { only: [1, 2] }),
  interrupt: () => replay(fixture('constructed-interrupt')),
  resume: () => replay(fixture('constructed-tiny-resume')),
};

const CWD = 'C:\\work\\project';

function deps(played: Replay, run: CommandRunner = listing(MODELS)) {
  return { start: played.start, run, roots: () => [ROOT] };
}

const played = new WeakMap<ProviderDriver, Replay>();

driverContract({
  name: 'cursor (constructed from the protocol)',
  create: (context, scenario) => {
    const replayed = SCENARIOS[scenario]();
    const driver = new CursorDriver(context, deps(replayed));
    played.set(driver, replayed);
    return driver;
  },
  processes: (driver) => {
    const replayed = played.get(driver);
    return replayed ? countProcesses(replayed) : { started: 0, running: 0 };
  },
  cwd: CWD,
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

function setup(replayed: Replay, run?: CommandRunner): CursorDriver {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-cursor-test-'));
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
  const driver = new CursorDriver(context, deps(replayed, run));
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
    for (const process of replayed.processes) expect(process.unexpected).toEqual([]);
  });
  return driver;
}

describe('finding the cursor agent', () => {
  it('picks the newest version by the date in its name, as its own launcher does', () => {
    const root = install(['2026.08.30-aaaaaaa', '2026.09.02-c22c1a3', '2026.9.1-bbbbbbb', 'junk']);
    roots.push(root);
    expect(newestVersion(root)).toBe(join(root, 'versions', '2026.09.02-c22c1a3'));
    expect(cursorCandidates([root])).toEqual([
      join(root, 'versions', '2026.09.02-c22c1a3', 'node.exe'),
    ]);
    expect(newestVersion(join(root, 'missing'))).toBeNull();
  });

  it('runs a version’s own node on the index.js beside it; a launcher stands for the newest version', () => {
    const node = join(ROOT, 'versions', '2026.09.02-c22c1a3', 'node.exe');
    expect(entryOf(node)).toEqual({
      node,
      script: join(ROOT, 'versions', '2026.09.02-c22c1a3', 'index.js'),
      version: '2026.09.02-c22c1a3',
    });
    expect(entryOf(join(ROOT, 'agent.cmd')).node).toBe(node);
  });

  it('never lets the agent update itself, and starts a session with its model and permission', () => {
    expect(NO_UPDATE).toBe('--disable-auto-update');
    expect(launchArgs({ model: 'cheap-1', permissionMode: 'ask' })).toEqual(['--model', 'cheap-1']);
    expect(launchArgs({ model: 'cheap-1', permissionMode: 'force' })).toEqual([
      '--model',
      'cheap-1',
      '--force',
    ]);
  });
});

describe('the app’s tool servers on Cursor', () => {
  it('leaves out a server whose looking tools would need letting through by name', () => {
    const memory = { name: 'complot-memory', url: 'http://127.0.0.1:9/m', headers: {}, own: true };
    const panel = {
      name: 'complot-panel',
      url: 'http://127.0.0.1:9/p',
      headers: {},
      allowAhead: ['read'],
    };
    expect(withoutAhead([memory, panel])).toEqual([memory]);
  });
});

describe('cursor models', () => {
  it('reads the list its agent models prints, with the current and the default one', () => {
    const read = parseModels(MODELS);
    expect(read).toEqual({
      kind: 'models',
      models: [
        { id: 'auto', name: 'Auto', current: true, isDefault: true },
        { id: 'cheap-1', name: 'Cheap One', current: false, isDefault: false },
      ],
    });
    // Colors from a terminal do not get in the way.
    expect(parseModels('\u001b[36mcheap-1\u001b[39m \u001b[2m- Cheap One\u001b[22m')).toMatchObject(
      {
        kind: 'models',
        models: [{ id: 'cheap-1', name: 'Cheap One' }],
      },
    );
  });

  it('tells a signed-out account from a failure', () => {
    expect(parseModels('', SIGNED_OUT_LIST, 1)).toEqual({ kind: 'signedOut' });
    expect(parseModels('', 'Failed to load models: offline', 1)).toEqual({
      kind: 'failed',
      detail: 'Failed to load models: offline',
    });
  });
});

describe('cursor driver', () => {
  it('says it is signed out, as the installed agent reports it, and how to sign in', async () => {
    const driver = setup(replay(fixture('signed-out'), { only: [1] }), listing(SIGNED_OUT_LIST, 1));
    const probe = await driver.probe();
    expect(probe).toMatchObject({ state: 'signedOut', reason: cursorStrings.en.signedOut });
    expect(probe.version).toBe('2026.09.02-c22c1a3');
  });

  it('refuses a session while signed out, in words that say what to do', async () => {
    const driver = setup(replay(fixture('signed-out')), listing(SIGNED_OUT_LIST, 1));
    const rec = recorder(CWD);
    await expect(driver.open(rec.options())).rejects.toThrow(cursorStrings.en.signedOut);
  });

  it('names who is signed in as `agent status --format json` says it, and nothing it cannot say', async () => {
    // The shape is read from the installed agent's files (2026.09.02-c22c1a3); the values are
    // invented. Signed out it says `isAuthenticated: false` and no `userInfo`.
    const status = (stdout: string, code = 0): CommandRunner => {
      const models = listing(MODELS);
      return async (spec, timeoutMs) =>
        spec.args.includes('status')
          ? { code, stdout, stderr: '', timedOut: false }
          : models(spec, timeoutMs);
    };
    const signedIn = JSON.stringify({
      status: 'authenticated',
      isAuthenticated: true,
      hasAccessToken: true,
      hasRefreshToken: true,
      userInfo: { email: 'ana.lopez@example.com', userId: 1, firstName: 'Ana' },
    });
    const probe = await setup(SCENARIOS.tiny(), status(signedIn)).probe();
    expect(probe).toMatchObject({
      state: 'ready',
      account: { label: 'ana.lopez@example.com', plan: null },
    });
    expect(accountOfStatus(JSON.stringify({ isAuthenticated: false }))).toBeNull();
    expect(accountOfStatus('not json')).toBeNull();
    const failed = await setup(SCENARIOS.tiny(), status('', 1)).probe();
    expect(failed).toMatchObject({ state: 'ready', account: null });
  });

  it('reports what the installed agent can do, and what it cannot', async () => {
    const probe = await setup(SCENARIOS.tiny()).probe();
    expect(probe.state).toBe('ready');
    expect([...probe.capabilities].sort()).toEqual(
      ['approvals', 'images', 'interrupt', 'resume', 'tools'].sort(),
    );
    expect(probe.missing).toMatchObject({
      instructions: cursorStrings.en.instructions,
      fork: cursorStrings.en.fork,
    });
  });

  it("offers its models, its modes and its permissions in Cursor's words", async () => {
    const driver = setup(SCENARIOS.tiny());
    const shown = presentControls('cursor', await driver.controls({}));
    expect(shown.map((control) => [control.id, control.label])).toEqual([
      ['model', 'Model'],
      ['mode', 'Mode'],
      ['permissionMode', 'Permissions'],
    ]);
    const [model, mode, permission] = shown;
    expect(model?.options.map((option) => [option.id, option.label])).toEqual([
      ['auto', 'Auto'],
      ['cheap-1', 'Cheap One'],
    ]);
    expect(model?.defaultValue).toBe('auto');
    expect(mode?.options.map((option) => option.label)).toEqual(['Agent', 'Plan', 'Ask']);
    expect(permission?.options.map((option) => [option.id, option.label, option.risk])).toEqual([
      ['ask', 'Ask first', 'none'],
      ['force', 'Run everything', 'unrestricted'],
    ]);
  });

  it('starts every Cursor agent with its own updater off', async () => {
    const commands: Parameters<CommandRunner>[0][] = [];
    const replayed = SCENARIOS.tiny();
    const driver = setup(replayed, async (spec, timeoutMs) => {
      commands.push(spec);
      return listing(MODELS)(spec, timeoutMs);
    });
    await driver.probe();
    const session = await driver.open(recorder(CWD, { model: 'cheap-1' }).options());
    cleanup.push(() => session.close());
    // The model list, the probe's agent and the session's agent.
    const starts = [...commands, ...replayed.processes.map((process) => process.spec)];
    expect(starts.length).toBeGreaterThanOrEqual(3);
    for (const spec of starts) expect(spec.args[1]).toBe(NO_UPDATE);
  });

  it('starts the chosen model and permission with the process, and a change needs a new one', async () => {
    const replayed = SCENARIOS.tiny();
    const driver = setup(replayed);
    await driver.probe();
    const rec = recorder(CWD, { model: 'cheap-1' });
    const session = await driver.open(rec.options());
    cleanup.push(() => session.close());
    expect(replayed.processes[1]?.spec.args.slice(1)).toEqual([
      NO_UPDATE,
      '--model',
      'cheap-1',
      'acp',
    ]);
    expect(await session.setControl('permissionMode', 'force')).toBe('restartNeeded');
    expect(await session.setControl('model', 'auto')).toBe('restartNeeded');
  });
});

afterEach(() => undefined);
process.on('exit', () => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it('names its controls in the interface language; the values keep the words of the tool', async () => {
  const driver = setup(SCENARIOS.tiny());
  const en = await driver.controls({});
  language = 'es';
  try {
    const shown = await driver.controls({});
    const labels = shown.map((control) => control.label);
    expect(labels).toEqual(['Modelo', 'Modo', 'Permisos']);
    // Its permissions are the app's words over the tool's settings: they follow the language too.
    const tools = (controls: typeof en) =>
      controls
        .filter((control) => control.id !== 'permissionMode')
        .map((control) => control.options.map((option) => option.label));
    expect(tools(shown)).toEqual(tools(en));
  } finally {
    language = 'en';
  }
});
