import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { hostPid, launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite, type TestSite } from '../../scripts/lib/browser-site.ts';

/**
 * Pictures and files in a conversation, in the real built app with the demo
 * tool: the pictures a turn's steps see arrive under its steps while it runs,
 * what it made sits under its answer, every picture opens in one viewer that
 * Escape closes, the window gets no file the thread does not name or hold,
 * and a reopened thread shows it all again. In Agents, the picture the
 * agent's browser takes shows the same way.
 */

/** A 1×1 picture, outside every thread's folder. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==',
  'base64',
);

const editor = (page: Page): Locator => page.locator('.code-main [role="textbox"]');
const sidebar = (page: Page): Locator => page.getByRole('navigation', { name: 'Threads' });

async function nextFolder(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, folder);
}

async function send(page: Page, text: string): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Whether the window can draw a picture from an address. */
function loads(page: Page, url: string): Promise<boolean> {
  return page.evaluate(
    (src) =>
      new Promise<boolean>((done) => {
        const image = new Image();
        image.onload = () => done(image.naturalWidth > 0);
        image.onerror = () => done(false);
        image.src = src;
      }),
    url,
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Closes the app and waits for its host to let go of the data folder. */
async function closeApp(app: ElectronApplication | undefined): Promise<void> {
  if (app === undefined) return;
  const host = await hostPid(app).catch(() => undefined);
  await app.close().catch(() => undefined);
  if (host !== undefined) await expect.poll(() => isAlive(host), { timeout: 30_000 }).toBe(false);
}

async function drawn(image: Locator): Promise<number> {
  return image.evaluate((element) => (element as HTMLImageElement).naturalWidth);
}

test('a turn’s pictures and files: under its steps, under its answer, in one viewer, and again after a restart', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'media-'));
  // The project is outside every repository: inside this one, a thread would get a
  // worktree and branches of it.
  const box = mkdtempSync(join(tmpdir(), 'complot-media-'));
  const project = join(box, 'gallery');
  mkdirSync(project);
  writeFileSync(join(project, 'notes.txt'), 'A folder with no repository.\n');
  const outside = join(box, 'outside.png');
  writeFileSync(outside, PNG);
  const dataDir = join(work, 'data');
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await nextFolder(app, project);
    await sidebar(page).getByRole('button', { name: 'Add project' }).click();
    await expect(page.locator('[data-project]', { hasText: 'gallery' })).toBeVisible();
    // A plain folder: the thread works in it, with no worktree and no branch.
    await expect(page.getByRole('button', { name: /^Workspace:/ })).toHaveCount(0);

    await test.step('pictures arrive under the steps while the turn runs', async () => {
      await send(page, 'Show me the pictures and hold');
      const strip = page.locator('.code-main .md-strip').first();
      // Six pictures seen: four thumbnails, then the count of the rest.
      await expect(strip.locator('.md-thumb')).toHaveCount(4, { timeout: 30_000 });
      await expect(strip.locator('.md-more')).toHaveText('+2');
      await expect(sidebar(page).locator('section', { hasText: 'Working' })).toBeVisible();
      // The thumbnail is drawn from the media scheme, scaled down, not from the original.
      const image = strip.locator('img').first();
      await expect.poll(() => drawn(image), { timeout: 15_000 }).toBeGreaterThan(0);
      expect(await image.getAttribute('src')).toMatch(
        /^complot-media:\/\/thread\/[^/]+\/.+[?&]w=\d+/,
      );
      await page.keyboard.press('Control+.');
      await expect(page.getByText('Stopped', { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step('a finished turn: thumbnails under its steps, its picture and two files under the answer', async () => {
      await send(page, 'Now the pictures');
      const chart = page.getByRole('img', { name: 'Revenue by quarter' });
      await expect(chart).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => drawn(chart), { timeout: 15_000 }).toBeGreaterThan(0);
      const turn = page.locator('.code-main .md-turn').last();
      await expect(turn.locator('.md-card[data-file="report.pdf"]')).toBeVisible();
      await expect(turn.locator('.md-card[data-file="data.csv"]')).toBeVisible();
      // The chart the answer draws is not repeated under it.
      await expect(turn.locator('.md-thumb')).toHaveCount(0);
      await expect(page.locator('.code-main .md-strip')).toHaveCount(2);
    });

    await test.step('one viewer: opened from a thumbnail, walks the thread, Escape closes it', async () => {
      const thumb = page.locator('.code-main .md-strip').last().locator('.md-thumb').nth(1);
      await thumb.click();
      const viewer = page.getByRole('dialog');
      await expect(viewer).toBeVisible();
      const count = viewer.locator('.md-viewer-count');
      const first = await count.textContent();
      await page.keyboard.press('ArrowRight');
      await expect(count).not.toHaveText(first ?? '');
      await expect.poll(() => drawn(viewer.locator('img').first())).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      await expect(thumb).toBeFocused();
    });

    await test.step('the window gets a picture of the thread’s folder, never one outside it', async () => {
      // The second picture under the steps is the mockup the turn read in its folder.
      const src = await page
        .locator('.code-main .md-strip')
        .last()
        .locator('img')
        .nth(1)
        .getAttribute('src');
      const seen = new URL(src ?? '').searchParams.get('p') ?? '';
      expect(seen.toLowerCase()).toBe(join(project, 'design', 'mockup.png').toLowerCase());
      const address = (path: string): string => {
        const url = new URL(src ?? '');
        url.searchParams.set('p', path);
        url.searchParams.delete('w');
        return url.toString();
      };
      // The same probe, both ways: it can tell a refusal from a picture.
      expect(await loads(page, address(seen))).toBe(true);
      expect(await loads(page, address(outside))).toBe(false);
    });

    await test.step('a reopened thread shows its pictures and files again', async () => {
      await closeApp(app);
      ({ app, page } = await launchApp({ dataDir }));
      await page
        .locator('[data-project] [data-thread]', { hasText: /pictures/ })
        .first()
        .click();
      const strip = page.locator('.code-main .md-strip').last();
      await expect(strip.locator('.md-thumb')).toHaveCount(4, { timeout: 15_000 });
      await expect
        .poll(() => drawn(strip.locator('img').first()), { timeout: 15_000 })
        .toBeGreaterThan(0);
      await expect(page.locator('.code-main .md-turn .md-card')).toHaveCount(2);
    });

    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
    removeDir(work);
    removeDir(box);
  }
});

test('in Agents, the picture the agent’s browser takes shows under its steps and opens in the viewer', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'media-agents-'));
  let site: TestSite | undefined;
  let app: ElectronApplication | undefined;
  try {
    site = await serveTestSite();
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const page = launched.page;
    const room = '.ag-room';
    const idle = () =>
      expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
    const say = async (text: string): Promise<void> => {
      await page.locator(`${room} .composer-editor`).click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
      await expect(page.locator(`${room}[data-busy]`)).toHaveCount(1, { timeout: 15_000 });
      await idle();
    };

    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel('Name').fill('Scout');
    await form.getByLabel('Role').fill('Looks at pages');
    await form.getByLabel('What should it do?').fill('Look at the pages I name. Be brief.');
    await form.locator('[data-action="create"]').click();
    await expect(page.locator('.ab-agent').first()).toBeVisible({ timeout: 30_000 });
    await idle();
    // Browsing without asking, so the page opens without a question in between.
    await page.locator('[data-control="details"]').click();
    await page
      .locator('[data-section="computer"]')
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.locator('[data-mode="free"]').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();

    await say(`call complot-browser.navigate {"url":"${site.origin}/forms.html"}`);
    await say('call complot-browser.screenshot {}');
    const strip = page.locator(`${room} .md-strip`).last();
    await expect(strip.locator('.md-thumb')).toHaveCount(1);
    const image = strip.locator('img');
    await expect.poll(() => drawn(image), { timeout: 15_000 }).toBeGreaterThan(0);
    await strip.locator('.md-thumb').click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();
    await expect.poll(() => drawn(viewer.locator('img').first())).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  } finally {
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await site?.close();
    removeDir(work);
  }
});
