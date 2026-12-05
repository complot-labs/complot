/**
 * Screenshots of the material (glass on and off, dark and light) for review,
 * taken from the real built app with the scripted tool against a throwaway
 * data folder and throwaway repositories.
 *
 *   node scripts/glass-shots.ts --out <folder> [--themes dark,light] [--glass on,off]
 *                               [--routes dev/composer,dev/thread] [--only name,name]
 *                               [--width 1280 --height 800] [--no-build]
 *
 * With `--routes` it only opens those pages and takes one picture of each
 * (a quick look while calibrating). Without it, it plays the whole set: the
 * empty Code thread, a running thread, an answered one, the menus, the
 * palette, a dialog, a toast, Appearance, the sidebar's states, the narrow
 * window, and crops of the pill's rim at 200 %.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Locator } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    glass: { type: 'string', default: 'on,off' },
    routes: { type: 'string' },
    only: { type: 'string' },
    width: { type: 'string', default: '1280' },
    height: { type: 'string', default: '800' },
    'no-build': { type: 'boolean', default: false },
  },
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const WIDTH = Number(values.width);
const HEIGHT = Number(values.height);
const ONLY = values.only === undefined ? null : new Set(values.only.split(','));
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

const log = (text: string): void => void process.stdout.write(`${text}\n`);

async function run(theme: string, glass: boolean): Promise<boolean> {
  const box = mkdtempSync(join(tmpdir(), 'complot-glass-'));
  const config = join(box, 'gitconfig');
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
  const repo = (name: string): string => {
    const root = join(box, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(root, 'README.md'), `# ${name}\n`);
    writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Initial commit');
    return root;
  };

  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'appearance.glass': glass },
    env: gitEnv,
  });
  let clean = true;
  page.on('pageerror', (error) => {
    clean = false;
    log(`PAGE ERROR: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      clean = false;
      log(`console.error: ${message.text().slice(0, 300)}`);
    }
  });
  const suffix = `${theme}-${glass ? 'on' : 'off'}`;
  const wanted = (name: string): boolean => ONLY === null || ONLY.has(name);
  const shot = async (name: string): Promise<void> => {
    if (!wanted(name)) return;
    // Menus, dialogs and the sheet come to rest first.
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(OUT, `${name}-${suffix}.png`) });
    log(`shot ${name}-${suffix}`);
  };
  /** A piece of the page at twice its size: the device pixels of a 200 % screen. */
  const crop = async (name: string, target: Locator, pad = 10): Promise<void> => {
    if (!wanted(name)) return;
    // The same layout drawn with two device pixels per pixel: hairlines become one device pixel.
    const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: view.width,
      height: view.height,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await page.waitForTimeout(500);
    const rect = await target.boundingBox();
    if (rect === null) throw new Error(`nothing to crop for ${name}`);
    const picture = await session.send('Page.captureScreenshot', {
      format: 'png',
      clip: {
        x: Math.max(0, rect.x - pad),
        y: Math.max(0, rect.y - pad),
        width: rect.width + 2 * pad,
        height: rect.height + 2 * pad,
        scale: 1,
      },
    });
    writeFileSync(join(OUT, `${name}-${suffix}.png`), Buffer.from(picture.data, 'base64'));
    const ratio = await page.evaluate(() => devicePixelRatio);
    log(`crop ${name}-${suffix} (device pixel ratio ${ratio})`);
    await session.send('Emulation.clearDeviceMetricsOverride');
    await session.detach();
    await page.waitForTimeout(300);
  };
  const size = (width: number, height: number) =>
    app.evaluate(
      ({ BrowserWindow }, s) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.unmaximize();
        win?.setMinimumSize(320, 400);
        win?.setSize(s.width, s.height);
        win?.center();
      },
      { width, height },
    );
  const go = async (route: string): Promise<void> => {
    await page.evaluate(`window.location.hash = ${JSON.stringify(`#/${route}`)}`);
    await page.waitForTimeout(700);
  };
  const editor = page.locator('.code-main [role="textbox"]');
  const send = async (text: string, key = 'Enter'): Promise<void> => {
    await editor.click();
    await page.keyboard.type(text);
    await page.keyboard.press(key);
  };
  const addProject = async (path: string, name: string): Promise<void> => {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, path);
    await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
    await page.locator('[data-project]', { hasText: name }).waitFor();
  };
  const row = (title: string | RegExp) =>
    page.locator('[data-project] [data-thread]', { hasText: title });
  const ended = (count: number) =>
    page.waitForFunction(
      (wanted) => document.querySelectorAll('.th-footer').length >= wanted,
      count,
      { timeout: 60_000 },
    );

  try {
    await size(WIDTH, HEIGHT);
    if (values.routes !== undefined) {
      for (const route of values.routes.split(',')) {
        await go(route.trim());
        await page.screenshot({
          path: join(OUT, `${route.trim().replaceAll('/', '_')}-${suffix}.png`),
        });
        log(`shot ${route}-${suffix}`);
        // A gallery page is taller than the window: its end too, with the backdrops scrolled.
        const scrolled = await page.evaluate(() => {
          const view = document.querySelector('[data-gallery-scroll]');
          if (view === null || view.scrollHeight <= view.clientHeight + 40) return false;
          view.scrollTop = view.scrollHeight;
          for (const inner of document.querySelectorAll('[data-material-scroll]')) {
            inner.scrollTop = 150;
          }
          return true;
        });
        if (scrolled) {
          await page.waitForTimeout(400);
          await page.screenshot({
            path: join(OUT, `${route.trim().replaceAll('/', '_')}-end-${suffix}.png`),
          });
        }
      }
      return clean;
    }

    await page.locator('.code-side').waitFor();
    // The backdrop of the empty thread comes in after the window is shown.
    await page.waitForTimeout(2500);
    const web = repo('storefront');
    await addProject(web, 'storefront');
    await page.waitForTimeout(1200);
    await shot('01-code-empty');
    await crop('02-pill-rim-empty', page.locator('.code-main .composer-card'));

    // The model menu and the add menu, open over the empty thread.
    await page.locator('.code-main [data-control="model"]').click();
    await page.locator('.composer-picker').first().waitFor();
    await shot('03-model-menu');
    await page.keyboard.press('Escape');
    await page.locator('.code-main [data-control="add"]').click();
    await page.getByRole('menu').first().waitFor();
    await shot('04-add-menu');
    await page.keyboard.press('Escape');

    // A thread that answers, with a code block.
    await send('Write a short answer');
    await ended(1);
    await page.waitForTimeout(600);
    await page.mouse.move(700, 300);
    await shot('05-code-answered');

    // Unread and waiting threads for the sidebar, started in the background.
    await page.keyboard.press('Control+n');
    await send('Explain the retry policy', 'Control+Enter');
    await row(/retry policy/).waitFor();
    await send('Please approve the status check', 'Control+Enter');
    await row(/approve the status check/).waitFor();
    // The first of them finishes while another thread is on screen: a toast says so.
    await page
      .locator('.ui-toast')
      .first()
      .waitFor({ timeout: 20_000 })
      .catch(() => log('no toast came'));
    await page.mouse.move(700, 300);
    await shot('05b-toast');
    await page.waitForTimeout(1500);

    // Back in the first thread: work, then a turn that runs through a plan.
    await row(/short answer/i).click();
    await page.locator('.code-title').waitFor();
    await send('Use the tools first');
    await ended(2);
    await send('Now follow the plan');
    await page.getByText('Line 6 of a long answer').waitFor({ timeout: 30_000 });
    await page.mouse.move(700, 300);
    await shot('06-code-running');
    // The sidebar alone: one thread working, one waiting for the person, one finished and unread.
    if (wanted('06b-sidebar-states')) {
      await page
        .locator('.code-side')
        .screenshot({ path: join(OUT, `06b-sidebar-states-${suffix}.png`) });
      log(`shot 06b-sidebar-states-${suffix}`);
    }
    await page.locator('.code-main [data-control="tasks"]').click();
    await page.locator('.th-tasks-list').waitFor();
    await shot('07-tasks-popover');
    await page.keyboard.press('Escape');
    // The focus comes back to the chip once the list has gone: its ring is not what the next ones show.
    await page.waitForTimeout(400);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await crop('08-pill-rim-thread', page.locator('.code-main .th-dock'));

    // Scrolled up: the thread passes under the header and the pill.
    await page.locator('.code-main .th-scroll').evaluate((view) => {
      view.scrollTop = Math.max(0, view.scrollHeight - view.clientHeight - 300);
    });
    await page.waitForTimeout(500);
    await shot('09-code-scrolled-under');

    // The side panel beside the thread: its strip, its menu, the pill in a narrower column.
    const togglePanel = () =>
      page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
    await togglePanel();
    await page.locator('.shell-panel .dock-strip').waitFor();
    await page.waitForTimeout(1200);
    await page.mouse.move(500, 300);
    await shot('09b-panel-files');
    await page.locator('.shell-panel').getByRole('button', { name: 'Add a tab' }).click();
    await page.getByRole('menu').first().waitFor();
    await shot('09c-panel-menu');
    await page.keyboard.press('Escape');
    // The focus goes back to the glyph that opened the menu: its ring is not what these show.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(500, 300);
    const toEnd = () =>
      page.locator('.code-main .th-scroll').evaluate((view) => {
        view.scrollTop = view.scrollHeight;
      });
    // A wide window: the column beside the panel keeps every label of the pill's foot.
    await size(1600, 900);
    await page.waitForTimeout(700);
    await toEnd();
    await shot('09d-panel-wide');
    // The panel dragged as wide as it goes: the thread at its narrowest, marks and glyphs only.
    await size(WIDTH, HEIGHT);
    await page.waitForTimeout(700);
    const grip = await page.locator('.shell-panel-grip').boundingBox();
    if (grip !== null) {
      const y = grip.y + grip.height / 2;
      await page.mouse.move(grip.x + grip.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(grip.x - 120, y, { steps: 6 });
      await page.mouse.move(grip.x - 320, y, { steps: 6 });
      await page.mouse.up();
    }
    await page.mouse.move(400, 300);
    await toEnd();
    await shot('09e-panel-thread-narrowest');
    // A narrow window: the panel is a sheet over the thread, under the header bar.
    await size(1000, HEIGHT);
    await page.waitForTimeout(700);
    await shot('09f-panel-sheet');
    await size(WIDTH, HEIGHT);
    await page.waitForTimeout(500);
    await togglePanel();
    await page.waitForTimeout(600);

    await size(480, 800);
    await page.waitForTimeout(700);
    await shot('10-narrow-480');
    await size(WIDTH, HEIGHT);
    await page.waitForTimeout(500);

    await page.keyboard.press('Control+k');
    await page.getByRole('dialog').waitFor();
    await shot('11-palette');
    await page.keyboard.press('Escape');

    await row(/retry policy/).click({ button: 'right' });
    await page.getByRole('menu').waitFor();
    await shot('12-thread-menu');
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').waitFor();
    await shot('13-dialog');
    await page.keyboard.press('Escape');

    await page.keyboard.press('Control+,');
    await page.getByRole('dialog').waitFor({ timeout: 10_000 });
    await page.getByRole('dialog').getByText('Appearance', { exact: true }).first().click();
    await page.waitForTimeout(400);
    await page
      .getByRole('dialog')
      .getByText('Glass', { exact: true })
      .evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await shot('14-appearance');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // The other section: an agent's conversation, the same pill without the foot.
    await page.getByRole('tab', { name: 'Agents', exact: true }).click();
    await page.waitForSelector('.ag-starts[data-ready]', { timeout: 30_000 });
    await page.locator('.ag-start').first().click();
    await page.waitForSelector('[data-form="create-agent"]');
    await page.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-room');
    await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
    await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
    const say = async (text: string): Promise<void> => {
      await page.locator('.ag-room .composer-editor').click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 });
    };
    await say('Write a short answer');
    await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
    await say('Now follow the plan');
    await page.getByText('Line 6 of a long answer').waitFor({ timeout: 30_000 });
    await page.mouse.move(700, 300);
    await shot('15-agents-running');
    await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
    await page.locator('.ag-room .th-scroll').evaluate((view) => {
      view.scrollTop = Math.max(0, view.scrollHeight - view.clientHeight - 220);
    });
    await shot('16-agents-scrolled-under');
    await crop('17-pill-rim-agents', page.locator('.ag-room .composer-card'));
  } catch (error) {
    clean = false;
    log(`FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(OUT, `failed-${suffix}.png`) }).catch(() => undefined);
  } finally {
    // Quitting asks first while a turn works: the script says yes.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    });
    const closed = app.close().then(() => true);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), 15_000));
    if (!(await Promise.race([closed, late]))) {
      log('the app did not close in time: ending the process this script started');
      app.process().kill();
    }
    removeDir(dataDir);
    removeDir(box);
  }
  return clean;
}

let ok = true;
for (const theme of values.themes.split(',')) {
  for (const glass of values.glass.split(',')) {
    ok = (await run(theme.trim(), glass.trim() === 'on')) && ok;
  }
}
process.exit(ok ? 0 : 1);
