/**
 * One request on several tools, in the real built app and the owner's look
 * (1920 × 1032, dark, Translucent, warm accent), with the scripted tool and
 * two stand-ins: the message box with two tools added, the group in the
 * sidebar while its runs work, the compare screen with nothing to keep yet and
 * at rest, one message to all three, one file side by side, the keep
 * confirmation, and the screen after keeping one. It also measures
 * what three runs at once cost the app (its processes' CPU and memory).
 *
 * The scripted tool writes no text files, so once the runs are done this
 * script writes a different change into each run's worktree, standing in for
 * what a real tool would have changed. The repository is a throwaway one under
 * `--work`; the app's data folder is a throwaway one in the worktree's `.tmp`.
 *
 *   node scripts/several-shots.ts --out <folder> --work <folder> [--no-build]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    work: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined || values.work === undefined) {
  process.stderr.write('Missing --out <folder> or --work <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
const work = resolve(values.work);
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });
if (!values['no-build']) buildApp();

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  });
}

// A small project in a repository of its own.
const repo = join(work, `repo-${Date.now()}`);
mkdirSync(join(repo, 'src'), { recursive: true });
writeFileSync(
  join(repo, 'src', 'greet.ts'),
  ['export function greet(name: string): string {', "  return 'Hello, ' + name;", '}', ''].join(
    '\n',
  ),
);
writeFileSync(join(repo, 'README.md'), '# Greeter\n\nSays hello.\n');
git(repo, 'init', '--quiet', '--initial-branch=main');
git(repo, 'add', '--all');
git(repo, 'commit', '--quiet', '-m', 'Initial commit');

/** The repository's worktrees that are on a branch, the repository itself left out. */
function runWorktrees(): string[] {
  return git(repo, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/)
    .filter((block) => /^branch /m.test(block))
    .flatMap((block) => {
      const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
      return path === undefined || resolve(path).toLowerCase() === resolve(repo).toLowerCase()
        ? []
        : [path];
    });
}

/** The window as the screen shows it. */
async function shot(app: ElectronApplication, page: Page, name: string, ms = 500): Promise<void> {
  await page.waitForTimeout(ms);
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    const handle = win.getMediaSourceId().split(':')[1];
    const source = sources.find((entry) => entry.id.split(':')[1] === handle);
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  const file = join(out, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`picture ${name}`);
}

interface Sample {
  readonly at: number;
  readonly cpu: number;
  readonly memoryMb: number;
}

/** The app's processes together: CPU in percent of one core, working set in MB. */
async function sample(app: ElectronApplication): Promise<Sample> {
  return app.evaluate(({ app: electron }) => {
    let cpu = 0;
    let memory = 0;
    for (const metric of electron.getAppMetrics()) {
      cpu += metric.cpu.percentCPUUsage;
      memory += metric.memory.workingSetSize;
    }
    return { at: Date.now(), cpu, memoryMb: Math.round(memory / 1024) };
  });
}

const dataDir = resolve('.tmp', `several-${Date.now()}`);
mkdirSync(dataDir, { recursive: true });
const { app, page } = await launchApp({
  dataDir,
  settings: {
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'appearance.textSize': 85,
  },
  env: {
    COMPLOT_PROVIDERS: 'demo,codex,opencode',
    COMPLOT_TEST_STAND_INS: JSON.stringify({
      codex: { name: 'Codex' },
      opencode: { name: 'OpenCode', usage: false },
    }),
  },
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
    problems.push(message.text());
  }
});

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, repo);
  await page.evaluate("window.location.hash = '#/'");
  await page.getByRole('button', { name: 'Add project' }).first().click();
  const add = page.locator('[data-control="add-run"]');
  await add.waitFor({ timeout: 30_000 });

  // 1. Two more tools for the same request, each with its own model.
  const addRun = async (tool: string, model: string): Promise<void> => {
    await add.click();
    const picker = page.locator('.composer-picker');
    await picker.waitFor();
    await picker.getByRole('tab', { name: tool }).click();
    await picker.locator(`[data-option="${model}"]`).click();
    await page.waitForTimeout(300);
  };
  await addRun('Codex', 'demo-swift');
  await addRun('OpenCode', 'demo-deep');
  // The Codex run in its own mode, set on its own line.
  const codexLine = page.locator('.code-run-line').first();
  await codexLine.locator('[data-control="access"]').click();
  await page.getByRole('menuitemradio', { name: 'Accept edits' }).click();
  await page.waitForTimeout(300);
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Make the greeting friendlier and add a test');
  await page.mouse.move(2, 2);
  await shot(app, page, '01-control-two-added');
  await add.click();
  await page.locator('.composer-picker').waitFor();
  await shot(app, page, '01b-add-picker-open', 300);
  await page.keyboard.press('Escape');

  // 2. Sent once: the group in the sidebar while its runs work.
  const samples: Sample[] = [await sample(app)];
  const sentAt = Date.now();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.press('Enter');
  await page.locator('.code-run-group').waitFor({ timeout: 30_000 });
  await shot(app, page, '02-group-running', 250);
  let done = 0;
  for (let tries = 0; tries < 240; tries++) {
    samples.push(await sample(app));
    done = await page.locator('.code-run-card[data-state="done"]').count();
    if (done === 3) break;
    await page.waitForTimeout(500);
  }
  const doneAt = Date.now();
  say(`three runs: all done=${done === 3} in ${((doneAt - sentAt) / 1000).toFixed(1)} s`);
  const peakCpu = Math.max(...samples.map((entry) => entry.cpu));
  const peakMemory = Math.max(...samples.map((entry) => entry.memoryMb));
  say(
    `load: before ${samples[0]?.cpu.toFixed(0)} % cpu, ${samples[0]?.memoryMb} MB; peak ${peakCpu.toFixed(0)} % cpu (of one core), ${peakMemory} MB over ${samples.length} samples`,
  );

  // At rest with an answer and no change; then one message to all of them, from the box at the foot.
  await shot(app, page, '02b-compare-at-rest', 1200);
  await page.locator('.code-main .th-dock [role="textbox"]').click();
  await page.keyboard.type('Keep the words short, and say why in one line');
  await shot(app, page, '02c-message-to-all', 400);
  await page.keyboard.press('Enter');
  await shot(app, page, '02d-sent-to-all', 700);
  for (let tries = 0; tries < 120; tries++) {
    await page.waitForTimeout(500);
    if ((await page.locator('.code-run-card[data-state="done"]').count()) === 3) break;
  }

  // What each run would have changed, written into its own worktree: the ones on a branch (a
  // worktree made ahead for the next thread is detached).
  const worktrees = runWorktrees();
  say(`worktrees: ${worktrees.length}`);
  const bodies = [
    ["  return 'Hello, ' + name + '! Nice to see you.';"],
    ["  const who = name.trim() || 'friend';", "  return 'Hi there, ' + who + '!';"],
    ["  return 'Welcome, ' + name + '.';"],
  ];
  worktrees.forEach((folder, index) => {
    const body = bodies[index % bodies.length] ?? [];
    writeFileSync(
      join(folder, 'src', 'greet.ts'),
      ['export function greet(name: string): string {', ...body, '}', ''].join('\n'),
    );
    if (index !== 2) {
      mkdirSync(join(folder, 'test'), { recursive: true });
      writeFileSync(
        join(folder, 'test', 'greet.test.ts'),
        [
          "import { greet } from '../src/greet';",
          '',
          `test('greets', () => expect(greet('Ana')).toContain('Ana'));`,
          '',
        ].join('\n'),
      );
    }
  });
  // Coming back to the window reads every worktree's changes again.
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  await page.locator('.code-compare-file').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);

  // 3. The compare screen with one file side by side.
  await page.locator('.code-compare-file', { hasText: 'greet.ts' }).first().click();
  await page.locator('.code-compare-line').first().waitFor({ timeout: 15_000 });
  await page.mouse.move(2, 2);
  await shot(app, page, '03-compare-side-by-side');

  // 4. Keep one: the one confirmation says what goes.
  await page
    .locator('.code-run-card')
    .nth(1)
    .getByRole('button', { name: 'Keep this one' })
    .click();
  await page.locator('.code-keep-list').waitFor({ timeout: 15_000 });
  await shot(app, page, '04-keep-confirmation', 300);
  await page.locator('[data-action="keep"]').last().click();
  await page.locator('.code-run-group').waitFor({ state: 'detached', timeout: 30_000 });
  await page.mouse.move(2, 2);
  await shot(app, page, '05-after-keeping-one', 800);
  const branches = git(repo, 'branch', '--list').trim().split('\n').length;
  say(
    `after keeping: run worktrees ${runWorktrees().length}, branches ${branches} (main included)`,
  );
  say(problems.length === 0 ? 'page errors: none' : `page errors: ${problems.join(' | ')}`);
} finally {
  await app.close().catch(() => undefined);
  try {
    removeDir(dataDir);
  } catch (error) {
    say(`data folder left behind: ${String(error)}`);
  }
}
