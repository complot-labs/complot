/**
 * Notes on the lines of local changes, driven in the real built app with the
 * scripted tool, in a large window (1920 × 1032, dark, Translucent, warm
 * accent): a turn changes a throwaway repository, its changes open in the side
 * panel, three notes are written (dragged over two lines, on a removed line, on
 * a picture), the bar lists them, they go to the message as chips and are sent,
 * one more is sent at once, and one is still there after the app is started
 * again. A picture is saved at every step.
 *
 *   node scripts/review-notes-shots.ts --out <folder> [--work <folder>] [--no-build] [--keep]
 *
 * The repository and the app's data live in a new folder under `--work`
 * (default: the system's folder for temporary files); git runs with a config file of its own.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    work: { type: 'string', default: tmpdir() },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
const work = mkdtempSync(join(resolve(values.work), 'complot-review-'));
const say = (line: string): void => void process.stdout.write(`${line}\n`);

// ---------------------------------------------------------------- the repository

const CART = `import { priceOf, type Item } from './catalog';

export interface Line {
  readonly item: Item;
  readonly count: number;
}

/** The total of a cart, in cents. */
export function total(lines: readonly Line[]): number {
  let sum = 0;
  for (const line of lines) {
    sum += priceOf(line.item) * line.count;
  }
  return sum;
}
`;

const CART_EDITED = `import { priceOf, type Item } from './catalog';
import { discountFor } from './discounts';

export interface Line {
  readonly item: Item;
  readonly count: number;
}

/** The total of a cart, in cents, after the discount of each line. */
export function total(lines: readonly Line[]): number {
  let sum = 0;
  for (const line of lines) {
    const price = priceOf(line.item) * line.count;
    sum += price - discountFor(line.item, line.count, price);
  }
  return Math.round(sum);
}
`;

// Two small pictures: the turn replaces one with the other.
const LOGO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const LOGO_EDITED = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mNk+M/AwMDAxMDAwMDAAAAhQgGBmQq0SAAAAABJRU5ErkJggg==',
  'base64',
);

const config = join(work, 'gitconfig');
writeFileSync(
  config,
  [
    '[user]\n\tname = Test Person\n\temail = person@example.invalid',
    '[init]\n\tdefaultBranch = main',
    '[core]\n\tautocrlf = false\n\tfsmonitor = false',
    '[commit]\n\tgpgsign = false',
    '[gc]\n\tauto = 0',
    '',
  ].join('\n'),
);
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });

const repo = join(work, 'storefront');
mkdirSync(join(repo, 'src'), { recursive: true });
git(repo, 'init', '--quiet', '--initial-branch=main');
writeFileSync(join(repo, 'README.md'), '# storefront\n');
writeFileSync(join(repo, 'src', 'cart.ts'), CART);
writeFileSync(join(repo, 'logo.png'), LOGO);
git(repo, 'add', '--all');
git(repo, 'commit', '--quiet', '-m', 'Initial commit');

const worktreeOf = (branch: string): string => {
  const blocks = git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
  const block = blocks.find((entry) => entry.includes(`branch refs/heads/${branch}`));
  const path = /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim();
  if (path === undefined) throw new Error(`no worktree on ${branch}`);
  return path;
};
const snapshots = (): number =>
  git(repo, 'for-each-ref', '--format=%(refname)', 'refs/complot/snapshots')
    .split('\n')
    .filter((line) => line.trim() !== '').length;

// ---------------------------------------------------------------- the app

const SETTINGS = {
  'appearance.theme': 'dark',
  'appearance.material': 'translucent',
  'appearance.accent': 'custom',
  'appearance.accentColor': '#e07a3f',
  'appearance.backdropColor': 'accent',
} as const;
const dataDir = join(work, 'data');
const problems: string[] = [];

async function start(): Promise<{ app: ElectronApplication; page: Page }> {
  const running = await launchApp({ dataDir, settings: SETTINGS, env: gitEnv });
  running.page.on('pageerror', (error) => problems.push(String(error)));
  running.page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
      problems.push(message.text());
    }
  });
  await running.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  return running;
}

/** The window as the screen shows it, its material included. */
async function shot(app: ElectronApplication, page: Page, name: string, ms = 600): Promise<void> {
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
  say(`picture ${name}${png === null ? ' (page only)' : ''}`);
}

const line = (page: Page, text: string) =>
  page.locator('[data-ship="diff"] .ship-line', { hasText: text }).first();
const kept = (page: Page) => page.locator('[data-ship="kept-note"]');
const cards = (page: Page) => page.locator('.th-user .th-selection[data-note]');

/** Opens the changes of the thread's first turn in the side panel. */
async function openTurnChanges(page: Page): Promise<void> {
  await page.locator('.th-footer button', { hasText: /file/ }).first().click();
  await page.locator('[data-ship="diff"] .ship-line').first().waitFor({ timeout: 20_000 });
}

/** A note by the line number: pressed, the field opens on that line. */
async function noteByNumber(page: Page, text: string, note: string): Promise<void> {
  const row = line(page, text);
  await row.locator('[data-num="new"], [data-num="old"]').last().click();
  await page.locator('[data-ship="note"] textarea').waitFor();
  await page.keyboard.type(note);
  await page.keyboard.press('Enter');
}

let app: ElectronApplication | null = null;
let ok = false;
try {
  ({ app } = await start());
  let page = (await app.firstWindow()) as Page;

  // A thread in the repository: its turn waits for an approval while files change, then ends.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never;
  }, repo);
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Please approve the status check');
  await page.keyboard.press('Enter');
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  const tree = worktreeOf('demo-please-approve-the-status-check');
  while (snapshots() < 1) await page.waitForTimeout(100);
  writeFileSync(join(tree, 'src', 'cart.ts'), CART_EDITED);
  writeFileSync(join(tree, 'logo.png'), LOGO_EDITED);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await page.locator('.th-footer button', { hasText: /file/ }).first().waitFor({ timeout: 30_000 });

  await openTurnChanges(page);
  say(
    `the changes opened in: ${(await page.getByRole('dialog').count()) > 0 ? 'a dialog' : 'the side panel'}`,
  );

  // 1. The pointer on a line shows the quiet add control at its edge.
  const first = line(page, 'const price = priceOf');
  await first.hover();
  await shot(app, page, '01-add-control-on-hover');

  // 2. Dragged from it over two lines: the field opens right there.
  const mark = await first.locator('.ship-add').boundingBox();
  const next = await line(page, 'sum += price - discountFor').boundingBox();
  if (mark === null || next === null)
    throw new Error('the add control or the next line is not drawn');
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await page.mouse.down();
  await page.mouse.move(mark.x + mark.width / 2, next.y + next.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.locator('[data-ship="note"] textarea').waitFor();
  await page.keyboard.type('Work out the price once and pass it on; name the discount.');
  await shot(app, page, '02-field-open-on-two-lines');
  await page.keyboard.press('Enter');
  await kept(page).first().waitFor();

  // 3. A removed line, by its number; then the picture, which has no lines.
  await noteByNumber(
    page,
    'sum += priceOf(line.item) * line.count;',
    'Keep this simple form for items with no discount.',
  );
  await page.locator('[data-ship="note-file"]').click();
  await page.locator('[data-ship="note"] textarea').waitFor();
  await page.keyboard.type('The new logo is too small; use the 64 px one.');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => document.querySelectorAll('[data-ship="kept-note"]').length >= 3,
    null,
    { timeout: 10_000 },
  );
  await page.locator('[data-ship="diff"] .ship-scroll').evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.mouse.move(960, 980);
  await shot(app, page, '03-three-notes-and-the-bar');
  say(`bar: ${await page.locator('[data-ship="notes-count"]').textContent()}`);

  // 4. The list behind the count.
  await page.locator('[data-ship="notes-count"]').click();
  await page.locator('.ship-notes-list').waitFor();
  await shot(app, page, '04-notes-list');
  await page.keyboard.press('Escape');

  // 5. Added to the message: chips in the composer, words written after them.
  await page.locator('[data-ship="notes-add"]').click();
  await page.locator('.code-main .composer-chip-body').nth(2).waitFor({ timeout: 10_000 });
  await page.keyboard.type(' Please handle these before the release.');
  await shot(app, page, '05-chips-in-the-composer');

  // 6. Sent: the person's message draws its notes as cards.
  await page.keyboard.press('Enter');
  await cards(page).nth(2).waitFor({ timeout: 20_000 });
  await page.locator('.th-footer').nth(1).waitFor({ timeout: 60_000 });
  await page.mouse.move(960, 980);
  await shot(app, page, '06-sent-message-with-cards');

  // 7. One more note, sent at once from the bar.
  await noteByNumber(
    page,
    'return Math.round(sum);',
    'Round once, at the end of the checkout instead.',
  );
  await page.locator('[data-ship="notes-send"]').click();
  await cards(page).nth(3).waitFor({ timeout: 20_000 });
  await page.locator('[data-ship="notes-bar"]').waitFor({ state: 'detached', timeout: 10_000 });
  await page.locator('.th-footer').nth(2).waitFor({ timeout: 60_000 });
  await page.mouse.move(960, 980);
  await shot(app, page, '07-sent-at-once');

  // 8. A note left behind survives the app being quit and started again.
  await noteByNumber(page, 'import { discountFor }', 'Import it with the other catalog helpers.');
  await kept(page).first().waitFor();
  await app.close();
  app = null;
  ({ app } = await start());
  page = (await app.firstWindow()) as Page;
  await page.locator('.th-footer').first().waitFor({ timeout: 30_000 });
  await openTurnChanges(page);
  await kept(page).first().waitFor({ timeout: 15_000 });
  await page.mouse.move(960, 980);
  await shot(app, page, '08-kept-after-restart');
  say(
    `after the restart: ${await kept(page).count()} kept note(s), bar "${await page.locator('[data-ship="notes-count"]').textContent()}"`,
  );
  say(`cards in the thread: ${await cards(page).count()}`);
  const sentText = await page.locator('.th-user .th-user-text').allInnerTexts();
  say(`words of the sent messages: ${JSON.stringify(sentText)}`);

  // 9. A card pressed opens its file at its lines in the panel's viewer.
  await cards(page).first().scrollIntoViewIfNeeded();
  await cards(page).first().click();
  await page.locator('.dock-tab[data-kind="file"]').first().waitFor({ timeout: 15_000 });
  await page.mouse.move(960, 980);
  await shot(app, page, '09-card-opens-the-file');
  ok = true;
} catch (error) {
  say(`FAILED: ${String(error).split('\n').slice(0, 3).join(' | ')}`);
  if (app !== null) {
    const page = app.windows()[0];
    if (page !== undefined)
      await page.screenshot({ path: join(out, 'zz-failure.png') }).catch(() => undefined);
  }
} finally {
  if (app !== null) await app.close().catch(() => undefined);
  for (const problem of problems.slice(0, 10)) say(`problem: ${problem.slice(0, 300)}`);
  if (!values.keep) {
    try {
      removeDir(work);
    } catch (error) {
      say(`could not remove ${work}: ${String(error)}`);
    }
  } else say(`kept ${work}`);
}
process.exit(ok && problems.length === 0 ? 0 : 1);
