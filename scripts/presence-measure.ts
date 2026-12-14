/**
 * What the chief speaking first costs, on this machine.
 *
 * `gather`: the facts a greeting is made from, read with no model, the way the
 * host reads them, over a large team: 20 agents, 50 routines, 200 Code threads
 * in 10 real repositories (the changes ready to ship are read with git for at
 * most 6 of them). Each reading is timed; the greeting itself is one demo turn.
 *
 * `memory`: the built app at rest in the chief's conversation, this build with
 * a greeting and its card on screen against another build (`--base <folder>`,
 * a folder with its package.json and out/, e.g. main built in `.tmp/`): the
 * working set and private memory of every process, read five times.
 *
 *   node scripts/presence-measure.ts [--part gather,memory] [--base <folder>] [--no-build]
 *                                    [--out file.json]
 *
 * Throwaway data in `.tmp/`; the scripted tool only.
 */
import './lib/ts-hooks.ts';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { buildApp, launchApp, processMemory, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    part: { type: 'string', default: 'gather,memory' },
    base: { type: 'string' },
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const PARTS = new Set(values.part.split(','));
const say = (text: string) => process.stdout.write(`${text}\n`);
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const run = promisify(execFile);
const result: Record<string, unknown> = {};

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
const round = (value: number): number => Math.round(value * 10) / 10;

// ── Gathering ───────────────────────────────────────────────────────────────

async function gather(): Promise<void> {
  const { makeCore } = await import('../src/host/agents/testing.ts');
  const work = mkdtempSync(join(ROOT, '.tmp', 'presence-measure-'));
  const config = join(work, 'gitconfig');
  writeFileSync(
    config,
    '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n',
  );
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' };
  const projects = Array.from({ length: 10 }, (_, i) => {
    const path = join(work, `project-${i + 1}`);
    mkdirSync(path, { recursive: true });
    execFileSync('git', ['init', '--quiet'], { cwd: path, env, windowsHide: true });
    writeFileSync(join(path, 'README.md'), `# project ${i + 1}\n`);
    execFileSync('git', ['add', '--all'], { cwd: path, env, windowsHide: true });
    execFileSync('git', ['commit', '--quiet', '-m', 'Initial commit'], {
      cwd: path,
      env,
      windowsHide: true,
    });
    // Work not yet shipped: a changed file in every other one.
    if (i % 2 === 0) writeFileSync(join(path, 'notes.md'), 'a change\n');
    return { id: `p${i + 1}`, name: `project-${i + 1}`, path, lastOpenedAt: null, exists: true };
  });
  let gitReads = 0;
  const code = {
    projects: async () => projects,
    changes: async (folder: string) => {
      gitReads += 1;
      const { stdout } = await run('git', ['status', '--porcelain'], {
        cwd: folder,
        env,
        windowsHide: true,
      });
      return { files: stdout.split('\n').filter((line) => line.trim() !== '').length, ahead: 0 };
    },
  };
  const test = await makeCore({ code, waitMs: 100 });
  try {
    const { core, sessions } = test;
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    const agents = [chief];
    for (let i = 1; i < 20; i++) {
      agents.push(
        await core.create({
          name: `Agent ${i}`,
          role: 'helps',
          instructions: 'Be brief.',
          providerId: 'demo',
          controls: {},
          color: null,
          faceSeed: null,
          browserMode: null,
          tools: null,
          folders: [],
        }),
      );
    }
    for (let i = 0; i < 50; i++) {
      const agent = agents[i % agents.length] as (typeof agents)[number];
      core.createRoutine({
        agentId: agent.id,
        name: `Routine ${i + 1}`,
        instruction: 'Say what is open today in one line.',
        schedule: { kind: 'daily', time: '09:00' },
        timeZone: null,
        target: 'main',
      });
    }
    for (let i = 0; i < 200; i++) {
      const project = projects[i % projects.length] as (typeof projects)[number];
      await sessions.createThread({
        scope: { kind: 'project', projectId: project.id },
        cwd: project.path,
        providerId: 'demo',
        controls: {},
        title: `Thread ${i + 1}`,
        instructions: null,
      });
    }
    const here = {
      focused: true,
      visible: true,
      threadId: null,
      agentId: null,
      roomId: null,
      typedAt: null,
      activeAt: null,
    };
    const greeter = core.greeter;
    // The day's first greeting: one turn.
    const first = await greeter.heard(here);
    const writing = Date.now();
    while (first !== null && greeter.greetings.get(first.id)?.state === 'writing') {
      if (Date.now() - writing > 30_000) throw new Error('the greeting did not end');
      await new Promise((done) => setTimeout(done, 50));
    }
    const firstMs = greeter.last?.gatherMs ?? 0;
    // Then every report reads the facts again before it stays quiet (the person is not away).
    const times: number[] = [];
    gitReads = 0;
    for (let i = 0; i < 30; i++) {
      await greeter.heard(here);
      times.push(greeter.last?.gatherMs ?? 0);
    }
    times.sort((a, b) => a - b);
    const facts = greeter.greetings.get(first?.id ?? '')?.facts.length ?? 0;
    result.gather = {
      team: { agents: agents.length, routines: 50, codeThreads: 200, projects: projects.length },
      firstGreetingGatherMs: round(firstMs),
      readings: times.length,
      medianMs: round(quantile(times, 0.5)),
      p95Ms: round(quantile(times, 0.95)),
      maxMs: round(times.at(-1) ?? 0),
      gitReadsPerGathering: round(gitReads / times.length),
      factsInTheFirstGreeting: facts,
      greetingTurns: greeter.greetings.list(50).length,
    };
    say(`gather: ${JSON.stringify(result.gather)}`);
  } finally {
    test.dispose();
    removeDir(work);
  }
}

// ── Idle memory ─────────────────────────────────────────────────────────────

interface Totals {
  readonly workingSetMB: number;
  readonly privateMB: number;
  readonly byType: Record<string, { workingSetMB: number; privateMB: number }>;
}

async function idleMemory(appDir: string | undefined, greet: boolean): Promise<Totals> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'presence-memory-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: { 'workspace.section': 'agents' },
    env: greet ? { COMPLOT_TEST_PRESENCE: '1' } : {},
    ...(appDir === undefined ? {} : { appDir }),
  });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.setSize(1280, 800);
      win?.center();
      win?.focus();
    });
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    await page.locator('[data-form="create-agent"] [data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await page.waitForSelector('.ag-room[data-busy]', { timeout: 5_000 }).catch(() => undefined);
    await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
    if (greet) {
      const decision = await page.evaluate(() =>
        (
          window as unknown as {
            __complotPresence: { jump(ms: number): Promise<{ decision: string }> };
          }
        ).__complotPresence.jump(24 * 3_600_000),
      );
      if (decision.decision !== 'greet:first') throw new Error(decision.decision);
      await page.waitForSelector('.ag-room .ab-agent[data-greeting]', { timeout: 60_000 });
      await page.waitForSelector('.ag-room [data-card="tip"]', { timeout: 30_000 });
    }
    await page.mouse.move(4, 400);
    // At rest: what the turns and the first paint left behind settles.
    await page.waitForTimeout(15_000);
    const readings: Totals[] = [];
    for (let i = 0; i < 5; i++) {
      const processes = await processMemory(app);
      const byType: Totals['byType'] = {};
      for (const p of processes) {
        const key = p.name === 'Complot Host' ? 'host' : p.type.toLowerCase();
        const entry = byType[key] ?? { workingSetMB: 0, privateMB: 0 };
        entry.workingSetMB = round(entry.workingSetMB + p.workingSetMB);
        entry.privateMB = round(entry.privateMB + p.privateMB);
        byType[key] = entry;
      }
      readings.push({
        workingSetMB: round(processes.reduce((sum, p) => sum + p.workingSetMB, 0)),
        privateMB: round(processes.reduce((sum, p) => sum + p.privateMB, 0)),
        byType,
      });
      await page.waitForTimeout(2_000);
    }
    readings.sort((a, b) => a.privateMB - b.privateMB);
    return readings[2] as Totals;
  } finally {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(work);
  }
}

if (PARTS.has('gather')) await gather();
if (PARTS.has('memory')) {
  if (!values['no-build']) buildApp();
  const base = values.base === undefined ? undefined : resolve(values.base);
  const mine = await idleMemory(undefined, true);
  say(`memory, this build with a greeting and its card: ${JSON.stringify(mine)}`);
  const quiet = await idleMemory(undefined, false);
  say(`memory, this build with no greeting: ${JSON.stringify(quiet)}`);
  result.memory = { thisBuildWithGreeting: mine, thisBuildNoGreeting: quiet };
  if (base !== undefined) {
    const before = await idleMemory(base, false);
    say(`memory, the base build: ${JSON.stringify(before)}`);
    result.memory = {
      ...(result.memory as object),
      base: before,
      deltaPrivateMB: round(mine.privateMB - before.privateMB),
      deltaWorkingSetMB: round(mine.workingSetMB - before.workingSetMB),
    };
  }
}
if (values.out !== undefined) writeFileSync(resolve(values.out), JSON.stringify(result, null, 2));
say(JSON.stringify(result, null, 2));
