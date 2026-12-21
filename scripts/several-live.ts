/**
 * One request on two free OpenCode models at once, in the real built app, in a
 * scratch home (every home variable moved, so the tool never sees the person's
 * own folders or sign-ins) and a throwaway repository under `--work`. The new
 * thread's own model is the first free model the picker lists, the added run
 * the second; both get the same small task, and the compare screen is taken
 * once both are done, with what each changed printed.
 *
 *   node scripts/several-live.ts --out <folder> --work <folder> [--no-build]
 *
 * Spends free model turns only: run it by hand, never from a test.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';
import { machineLoad } from './lib/measure.ts';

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
const work = resolve(values.work, `live-${Date.now()}`);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const home = join(work, 'home');
const homeEnv: Record<string, string> = {
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  XDG_DATA_HOME: join(home, '.local', 'share'),
  XDG_CACHE_HOME: join(home, '.cache'),
  XDG_STATE_HOME: join(home, '.local', 'state'),
};
for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });

const repo = join(work, 'repo');
mkdirSync(repo, { recursive: true });
writeFileSync(
  join(repo, 'app.js'),
  'export function greet(name) {\n  return "Hello, " + name;\n}\n\nexport const VERSION = "1.4.0";\n',
);
writeFileSync(join(repo, 'notes.txt'), 'Status: draft\nOwner: the team\n');
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv });
git(repo, 'init', '--quiet', '--initial-branch=main');
git(repo, 'add', '--all');
git(repo, 'commit', '--quiet', '-m', 'Initial commit');

async function shot(app: ElectronApplication, page: Page, name: string): Promise<void> {
  await page.waitForTimeout(600);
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

say(`load before: ${await machineLoad()} %`);
const dataDir = join(ROOT, '.tmp', `several-live-${Date.now()}`);
mkdirSync(dataDir, { recursive: true });
const { app, page } = await launchApp({
  dataDir,
  settings: {
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
  },
  env: { ...homeEnv, COMPLOT_PROVIDERS: 'opencode', COMPLOT_DEMO_DRIVER: '0' },
});
const pid = await hostPid(app);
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
  await add.waitFor({ timeout: 60_000 });

  // The thread's own model: the first free one.
  const picker = page.locator('.composer-picker');
  await page.locator('.code-main [data-control="model"]').first().click();
  await picker.waitFor();
  const free = picker.locator('[data-option$="-free"]');
  await free.first().waitFor({ timeout: 30_000 });
  const ids = await free.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-option')));
  if (ids.length < 2) throw new Error(`fewer than two free models: ${ids.join(', ')}`);
  const [first, second] = ids as [string, string];
  say(`models: ${first} and ${second}`);
  await picker.locator(`[data-option="${first}"]`).click();
  // The caret goes back to the box: a tooltip of the chip it left would cover the glyph beside it.
  await page.locator('.code-main [role="textbox"]').click();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  // The added run: the second free model.
  await add.click();
  await picker.waitFor();
  await picker.locator(`[data-option="${second}"]`).click();
  await page.waitForTimeout(800);
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type(
    'In app.js, make greet() return "Hi, <name>!" and add a function farewell(name) that returns "Bye, <name>." Change nothing else and do not run anything.',
  );
  await page.mouse.move(2, 2);
  await shot(app, page, 'live-01-two-models');
  const sentAt = Date.now();
  await page.keyboard.press('Enter');
  await page.locator('.code-run-group').waitFor({ timeout: 60_000 });
  await shot(app, page, 'live-02-running');
  let done = 0;
  let answered = 0;
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    done = await page.locator('.code-run-card[data-state="done"]').count();
    const failed = await page.locator('.code-run-card[data-state="failed"]').count();
    if (done + failed === 2) break;
    // Both runs stay in OpenCode's careful mode ("Ask first"). A run that asks is answered in
    // its own thread, the way a person would: an edit is allowed once, a command is refused.
    const asking = page.locator('.code-run-card[data-state="needs"]').first();
    if ((await asking.count()) > 0) {
      await asking.getByRole('button', { name: 'Open' }).click();
      const request = page.locator('.th-request').first();
      await request.waitFor({ timeout: 15_000 });
      const command = (await request.locator('.th-well-command').count()) > 0;
      const title = ((await request.getAttribute('aria-label')) ?? '').slice(0, 80);
      if (answered === 0) await shot(app, page, 'live-02b-a-run-asks');
      await request.getByRole('button', { name: command ? 'Reject' : 'Allow once' }).click();
      answered += 1;
      say(`answered in its own thread: ${command ? 'refused' : 'allowed once'} "${title}"`);
      await page.waitForTimeout(800);
      await page.locator('.code-run-group .code-row').first().click();
      await page.locator('.code-run-card').first().waitFor();
      continue;
    }
    await page.waitForTimeout(2000);
  }
  say(`both ended in ${((Date.now() - sentAt) / 1000).toFixed(0)} s, done ${done} of 2`);
  await page.waitForTimeout(2500);
  const file = page.locator('.code-compare-file').first();
  if ((await file.count()) > 0) {
    await file.click();
    await page.locator('.code-compare-line').first().waitFor({ timeout: 15_000 });
  }
  await page.mouse.move(2, 2);
  await shot(app, page, 'live-03-compare');
  const cards = await page
    .locator('.code-run-card')
    .evaluateAll((list) =>
      list.map((card) => (card.textContent ?? '').replace(/\s+/g, ' ').slice(0, 300)),
    );
  for (const card of cards) say(`card: ${card}`);
  const sides = await page.locator('.code-compare-side').evaluateAll((list) =>
    list.map((side) =>
      [...side.querySelectorAll('.code-compare-line')]
        .filter((line) => line.getAttribute('data-kind') !== 'context')
        .map((line) => (line.textContent ?? '').trim())
        .join(' / ')
        .slice(0, 400),
    ),
  );
  for (const side of sides) say(`side: ${side}`);
  for (const line of git(repo, 'worktree', 'list').trim().split('\n')) say(`worktree: ${line}`);
} finally {
  await app.close().catch(() => undefined);
  await untilGone(pid);
  try {
    removeDir(dataDir);
  } catch (error) {
    say(`data folder left behind: ${String(error)}`);
  }
}
say(`load after: ${await machineLoad()} %`);
