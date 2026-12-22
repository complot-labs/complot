/**
 * Pictures and measurements of the states the review tour of Code wrote down and left: a toast
 * while a dialog is open, the offers of a limit notice after one is taken, a request with
 * nothing chosen, the thread header at three zooms, the change counts of the header and of the
 * panel, the fields of the kit, the middle truncation at one-pixel steps, and what the system
 * draws itself (the caption buttons, the tray menu, the question before quitting).
 *
 *   node scripts/finish-shots.ts --out <folder> [--theme dark|light] [--language en|es]
 *                                [--acts toast,offers,thread,fields,ellipsis,native] [--no-build]
 *
 * The file names are the same for any build, so two runs make before and after pairs:
 * `COMPLOT_APP_DIR` points the run at another build (scripts/lib/app.ts).
 *
 * Everything is throwaway: the data folder, the repository and the Git config; only the
 * scripted tool runs. The `native` act takes pictures of the screen: it brings the window to
 * the front, moves the pointer over the caption buttons and puts it back, opens the tray menu
 * beside the window and closes it, and answers the question before quitting with Cancel. It
 * touches only windows of the process it started.
 */
import './lib/ts-hooks.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
// The tray's scripted hook (`globalThis.__complotTray`) is declared beside the tray.
import type {} from '../src/main/tray.ts';
import { buildApp, launchApp, ROOT, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    acts: { type: 'string', default: 'toast,offers,thread,fields,ellipsis' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
if (values.language !== 'en' && values.language !== 'es') {
  process.stderr.write('--language is en or es\n');
  process.exit(2);
}
const THEME = values.theme === 'light' ? 'light' : 'dark';
const LANGUAGE = values.language;
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(values.out);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

const { codeStrings } = await import('../src/renderer/features/code/strings.ts');
const { mainStrings } = await import('../src/main/strings.ts');
const code = codeStrings[LANGUAGE];
const WIN = join(ROOT, 'scripts', 'package', 'win.ps1');
const tag = LANGUAGE === 'en' ? THEME : `${THEME}-${LANGUAGE}`;
const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;

let app: ElectronApplication;
let page: Page;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function shot(name: string, clip?: Box): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({
    path: join(OUT, `${tag}-${name}.png`),
    ...(clip === undefined ? {} : { clip }),
  });
  log(`shot ${tag}-${name}`);
}

/** The box of an element, grown by a margin, kept inside the page. */
async function around(selector: string, margin = 12): Promise<Box | undefined> {
  const box = await page.locator(selector).first().boundingBox();
  const view =
    page.viewportSize() ?? (await page.evaluate('({ width: innerWidth, height: innerHeight })'));
  if (box === null) return undefined;
  const size = view as { width: number; height: number };
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  return {
    x,
    y,
    width: Math.min(size.width - x, box.width + 2 * margin),
    height: Math.min(size.height - y, box.height + 2 * margin),
  };
}

async function size(width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setMinimumSize(320, 400);
      win?.setSize(s.width, s.height);
      win?.center();
    },
    { width, height },
  );
  await page.waitForTimeout(500);
}

async function go(hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(600);
}

async function rest(): Promise<void> {
  for (let n = 0; n < 3; n++) {
    const open = await page
      .locator('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')
      .count();
    if (open === 0) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await page.mouse.move(360, 2);
  await page.waitForTimeout(150);
}

async function clearToasts(): Promise<void> {
  // One is on screen at a time: closing it brings the next that waited, until none is left.
  const close = page.locator('.ui-toast-close');
  for (let turn = 0; turn < 40 && (await close.count()) > 0; turn++) {
    await close
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined);
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(300);
}

async function act(id: string, play: () => Promise<void>): Promise<void> {
  if (!ACTS.has(id)) return;
  log(`── ${id}`);
  try {
    await play();
  } catch (error) {
    failed = true;
    log(`FAILED ${id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(OUT, `${tag}-FAILED-${id}.png`) }).catch(() => undefined);
  }
  await rest().catch(() => undefined);
}

/** The process id of the app's main process, as the app itself says it. */
let mainPid = 0;

async function quit(running: ElectronApplication): Promise<void> {
  mainPid = await running.evaluate(() => process.pid).catch(() => mainPid);
  await running
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = running.close().then(
    () => true,
    () => true,
  );
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) {
    log('the app did not close in time: ending the process this script started');
    running.process().kill();
    if (mainPid > 0) {
      try {
        process.kill(mainPid);
      } catch {
        // Already gone.
      }
    }
  }
}

function gitBox(): { box: string; env: Record<string, string>; repo(name: string): string } {
  const box = mkdtempSync(join(tmpdir(), 'complot-finish-'));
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
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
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
  return { box, env, repo };
}

const settings = { 'appearance.theme': THEME, 'general.language': LANGUAGE };

// ── The page: everything a picture of the web contents can show ────────────

const pageActs = ['toast', 'offers', 'thread', 'fields', 'ellipsis'].some((id) => ACTS.has(id));
if (pageActs) {
  const dataDir = tempDataDir();
  const kit = gitBox();
  ({ app, page } = await launchApp({ dataDir, settings, env: kit.env }));
  page.on('pageerror', (error) => {
    failed = true;
    log(`PAGE ERROR: ${error.message}`);
  });

  await act('toast', async () => {
    await size(900, 640);
    await go('#/dev/gallery/floating');
    await page.getByRole('button', { name: 'Toast', exact: true }).click();
    await page.locator('.ui-toasts .ui-toast').first().waitFor();
    await page.getByRole('button', { name: 'Open a dialog', exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await shot('toast-1-shown-then-dialog');
    // One raised while the dialog is open, as something finishing in the background would.
    await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) => item.textContent.trim() === 'Error',
      );
      button.click();
    })()`);
    await page.waitForTimeout(800);
    const over = await page.evaluate(`(() => {
      const dialog = document.querySelector('.ui-dialog');
      const box = dialog.getBoundingClientRect();
      return [...document.querySelectorAll('.ui-toasts .ui-toast')].map((toast) => {
        const r = toast.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const overlaps = !(r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom);
        return { text: toast.textContent.trim().slice(0, 40), onTop: toast.contains(top), overlapsDialog: overlaps };
      });
    })()`);
    log(`toasts while the dialog is open: ${JSON.stringify(over)}`);
    await shot('toast-2-raised-while-open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    log(`toasts once it closed: ${await page.locator('.ui-toasts .ui-toast').count()}`);
    await shot('toast-3-after-close');
    await clearToasts();

    // The same over the largest dialog: Settings, at the smallest window.
    await size(720, 600);
    await go('#/settings/advanced');
    const dialog = page.getByRole('dialog').first();
    await dialog.waitFor({ timeout: 10_000 });
    await page.waitForTimeout(600);
    const reset = dialog.locator('.ui-settings-row, .settings-row, [id]').locator('button', {
      hasText: LANGUAGE === 'es' ? /^Restablecer$/ : /^Reset$/,
    });
    if ((await reset.count()) > 0) {
      await reset.first().click();
      await page.waitForTimeout(700);
    } else {
      log('no Reset button: nothing is changed, and the row says so');
    }
    await shot('toast-4-settings-reset-nothing-changed');
    await rest();
    await clearToasts();
    await go('#/');
  });

  await act('offers', async () => {
    await size(1180, 820);
    await go('#/dev/services');
    await page.waitForSelector('[data-services-page]');
    await page.getByRole('button', { name: 'Start a demo thread' }).click();
    await page.waitForSelector('[data-limit-thread] .th-notice-actions');
    const card = await around('[data-shot="limit"]', 4);
    await shot('offers-1-three-offers', card);
    const first = page.locator('[data-limit-thread] .th-notice-actions button').first();
    const before = await page
      .locator('[data-limit-thread] .th-notice-actions button')
      .evaluateAll((buttons) =>
        buttons.map((b) => `${b.textContent}@${Math.round(b.getBoundingClientRect().left)}`),
      );
    await first.click();
    await page.waitForSelector('.limits-continuing');
    await page.waitForTimeout(400);
    const under = await page.evaluate(`(() => {
      const hovered = [...document.querySelectorAll(':hover')].pop();
      const button = hovered ? hovered.closest('button') : null;
      return button ? button.textContent.trim() : null;
    })()`);
    const after = await page
      .locator('[data-limit-thread] .th-notice-actions button')
      .evaluateAll((buttons) =>
        buttons.map((b) => `${b.textContent}@${Math.round(b.getBoundingClientRect().left)}`),
      );
    log(`offers before the press: ${before.join(' | ')}`);
    log(`offers after the press:  ${after.join(' | ')}`);
    log(
      `under the pointer after the press: ${under === null ? 'nothing to press' : `the button "${under}"`}`,
    );
    await shot('offers-2-after-the-press', await around('[data-shot="limit"]', 4));
    await page.mouse.move(600, 700);
    await page.waitForTimeout(400);
    const left = await page
      .locator('[data-limit-thread] .th-notice-actions button')
      .evaluateAll((buttons) =>
        buttons.map((b) => `${b.textContent}@${Math.round(b.getBoundingClientRect().left)}`),
      );
    log(`offers once the pointer left: ${left.join(' | ')}`);
    await shot('offers-3-pointer-left', await around('[data-shot="limit"]', 4));
    await go('#/');
  });

  await act('thread', async () => {
    await size(1100, 720);
    const web = kit.repo('storefront');
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, web);
    await page.locator('.code-side').getByRole('button', { name: code.addProject }).first().click();
    await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
    await page.waitForTimeout(1200);
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('I have a question about the database');
    await page.keyboard.press('Enter');
    await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
    await rest();
    await page.waitForTimeout(600);
    await shot('answer-1-nothing-chosen');
    await shot('answer-2-card', await around('.th-request', 8));

    // The header's words on one line: the title, the branch, the quiet Git state. Read from
    // the pixels the window draws, at three zooms: the row each run of letters stands on.
    const boxes = `(() => {
      const boxOf = (element) => {
        if (!element) return null;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && node.data.trim() === '') node = walker.nextNode();
        if (!node) return null;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getClientRects()[0];
        if (!rect) return null;
        return { text: node.data.trim().slice(0, 28), left: rect.left, right: rect.right };
      };
      const head = document.querySelector('.code-head').getBoundingClientRect();
      return {
        head: { x: head.left, y: head.top, width: head.width, height: head.height },
        title: boxOf(document.querySelector('.code-title')),
        branch: boxOf(document.querySelector('[data-control="place-branch"]')),
        state: boxOf(document.querySelector('.code-head-tools [data-ship] .ui-chev-label'))
          || boxOf(document.querySelector('.code-head-tools [data-ship]')),
      };
    })()`;
    interface Run {
      readonly text: string;
      readonly left: number;
      readonly right: number;
    }
    for (const zoom of [1, 1.25, 1.5]) {
      await app.evaluate(({ BrowserWindow }, factor) => {
        BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(factor);
      }, zoom);
      await page.waitForTimeout(700);
      await page.mouse.move(360, 2);
      await page.waitForTimeout(300);
      const found = (await page.evaluate(boxes)) as {
        head: Box;
        title: Run | null;
        branch: Run | null;
        state: Run | null;
      };
      const runs = [
        ['title', found.title],
        ['branch', found.branch],
        ['state', found.state],
      ] as const;
      const read = await app.evaluate(
        async ({ BrowserWindow }, input) => {
          const window = BrowserWindow.getAllWindows()[0];
          if (!window) throw new Error('no window');
          const z = input.zoom;
          const image = await window.webContents.capturePage({
            x: Math.round(input.head.x * z),
            y: Math.round(input.head.y * z),
            width: Math.round(input.head.width * z),
            height: Math.round(input.head.height * z),
          });
          const size = image.getSize();
          const pixels = image.toBitmap();
          const scale = Math.sqrt(pixels.length / 4 / (size.width * size.height));
          const width = Math.round(size.width * scale);
          const height = Math.round(size.height * scale);
          const at = (x: number, y: number): number => {
            const i = (y * width + x) * 4;
            return (pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0);
          };
          const back = at(2, Math.round(height / 2));
          // The row a run of letters stands on: the last row that holds a good share of its ink
          // (a tail below the line, as of a q or a p, is a few pixels and does not count).
          const lines = input.runs.map((run) => {
            if (run === null) return null;
            const from = Math.max(0, Math.floor((run.left - input.head.x) * z * scale));
            const to = Math.min(width, Math.ceil((run.right - input.head.x) * z * scale));
            const rows: number[] = [];
            for (let y = 0; y < height; y++) {
              let ink = 0;
              for (let x = from; x < to; x++) if (Math.abs(at(x, y) - back) > 150) ink++;
              rows.push(ink);
            }
            const most = Math.max(...rows);
            let line = -1;
            rows.forEach((ink, y) => {
              if (ink >= most * 0.4) line = y;
            });
            return line;
          });
          return { png: image.toPNG().toString('base64'), scale, height, lines };
        },
        { zoom, head: found.head, runs: runs.map(([, run]) => run) },
      );
      writeFileSync(
        join(OUT, `${tag}-header-zoom-${Math.round(zoom * 100)}.png`),
        Buffer.from(read.png, 'base64'),
      );
      log(
        `zoom ${zoom} (screen scale ${read.scale.toFixed(2)}, bar ${read.height} px): ${runs
          .map(([name, run], index) =>
            run === null
              ? `${name}: none`
              : `${name} "${run.text}" stands on row ${read.lines[index]}`,
          )
          .join('; ')}`,
      );
    }
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1);
    });
    await page.waitForTimeout(500);

    // Changes on disk, where the thread works (its own worktree when it has one): the header
    // counts them, and so does the panel's Changes tab.
    const trees = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: web,
      env: { ...process.env, ...kit.env },
      encoding: 'utf8',
      windowsHide: true,
    })
      .split(/\r?\n/)
      .filter((line) => line.startsWith('worktree '))
      .map((line) => line.slice('worktree '.length));
    const home = trees.at(-1) ?? web;
    log(`the thread works in ${trees.length > 1 ? 'its own worktree' : 'the project folder'}`);
    writeFileSync(
      join(home, 'README.md'),
      '# storefront\n\nA shop.\n\nRun it with the start script.\n',
    );
    writeFileSync(
      join(home, 'src', 'app.ts'),
      'export const answer = 42;\nexport const question = "what is six by nine";\n',
    );
    await page.locator('[data-ship="chip"]').first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await shot('counts-1-header', await around('.code-head', 0));
    await page.locator('[data-ship="chip"]').first().click();
    await page
      .locator('.shell-panel .ship-totals, .shell-panel .ship-counts')
      .first()
      .waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1200);
    await page.mouse.move(360, 2);
    log(
      `header counts drawn while Changes is in front: ${await page.locator('[data-ship="chip"]').count()}`,
    );
    await shot('counts-2-changes-in-front');
    const closeTab = page.locator('.shell-panel .dock-tab[data-kind="files"]').first();
    if ((await closeTab.count()) > 0) {
      await closeTab.click();
      await page.waitForTimeout(900);
      await page.mouse.move(360, 2);
      log(
        `header counts drawn while Files is in front: ${await page.locator('[data-ship="chip"]').count()}`,
      );
      await shot('counts-3-files-in-front');
    }
  });

  await act('fields', async () => {
    await size(1100, 720);
    await go('#/dev/gallery/controls');
    const fields = page.locator('section', { has: page.locator('h2', { hasText: /^Fields$/ }) });
    await fields.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const box = await fields.boundingBox();
    if (box !== null)
      await shot('fields-gallery', {
        x: box.x,
        y: box.y,
        width: box.width,
        height: Math.min(box.height, 420),
      });
    const heights =
      await page.evaluate(`(() => [...document.querySelectorAll('.ui-input')].map((field) => {
      const input = field.querySelector('input');
      return (input && input.type === 'search' ? 'search ' : 'input ') + Math.round(field.getBoundingClientRect().height);
    }))()`);
    log(`field heights on the page: ${(heights as string[]).join(', ')}`);
    await go('#/');
  });

  await act('ellipsis', async () => {
    await size(1100, 720);
    await go('#/dev/gallery/lists');
    const specimen = page.locator('span', { hasText: /^Middle truncation/ }).locator('..');
    await specimen.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    const box = await specimen.boundingBox();
    if (box !== null)
      await shot('ellipsis-gallery', {
        x: box.x,
        y: box.y,
        width: Math.min(box.width, 380),
        height: box.height,
      });
    // How far the tail stands from the end of the dots, in every cut value on the page.
    const gaps =
      await page.evaluate(`(() => [...document.querySelectorAll('.ui-mid')].map((root) => {
      const dots = root.querySelector('.ui-mid-dots');
      const tail = root.querySelector('.ui-mid-tail');
      if (!dots || !tail || !root.hasAttribute('data-cut')) return null;
      return Math.round((tail.getBoundingClientRect().left - dots.getBoundingClientRect().right) * 100) / 100;
    }).filter((gap) => gap !== null))()`);
    log(
      `gap between the dots and the tail, in px: ${(gaps as number[]).join(', ') || 'not measured by this build'}`,
    );
    // The rows of a settings card: the actions at their ends, and the steppers' shared width.
    const cards = page.locator('.ui-settings-card');
    if ((await cards.count()) > 0) {
      await cards.last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const first = await cards.first().boundingBox();
      const last = await cards.last().boundingBox();
      if (first !== null && last !== null) {
        const top = Math.max(0, first.y - 28);
        await shot('rows-gallery', {
          x: first.x - 8,
          y: top,
          width: first.width + 16,
          height: Math.min(720 - top, last.y + last.height - top + 8),
        });
      }
    }
    // A real screen: the worktree folder of Settings › Git, at the smallest window.
    await size(720, 600);
    await go('#/settings/git');
    await page.getByRole('dialog').first().waitFor({ timeout: 10_000 });
    await page.waitForTimeout(900);
    const path = page.locator('.settings-path').first();
    if ((await path.count()) > 0) {
      await path.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await shot('ellipsis-settings-git', await around('.settings-path', 16));
    }
    await rest();
    await go('#/');
  });

  await quit(app);
  removeDir(dataDir);
}

// ── The screen: what the system draws ─────────────────────────────────────

function win(...args: string[]): string {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WIN, ...args],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`win.ps1 ${args[0]}: ${result.stderr || result.error}`);
  return result.stdout.trim();
}

interface ScreenWindow extends Box {
  readonly hwnd: number;
  readonly class: string;
  readonly title: string;
}

const windowsOf = (pid: number): ScreenWindow[] => {
  const text = win('rects', String(pid));
  return text === '' ? [] : (JSON.parse(text) as ScreenWindow[]);
};

/** True when the corners and the middle of a part of the screen are drawn by this run's app. */
function own(box: Box): boolean {
  const x = [box.x + 3, box.x + box.width / 2, box.x + box.width - 4];
  const y = [box.y + 3, box.y + box.height / 2, box.y + box.height - 4];
  const points = x.flatMap((px) => y.map((py) => [Math.round(px), Math.round(py)])).flat();
  const drawn = win('at', ...points.map(String)).split(',');
  const other = [...new Set(drawn.filter((pid) => pid !== String(mainPid)))];
  if (other.length > 0) {
    const names = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-Process -Id ${other.join(',')}).ProcessName -join ','`],
      { encoding: 'utf8', windowsHide: true },
    ).stdout.trim();
    log(
      `drawn by another program (${names}) at ${drawn.map((pid) => (pid === String(mainPid) ? '.' : 'x')).join('')}`,
    );
  }
  return mainPid > 0 && other.length === 0;
}

/**
 * Brings the window to the front for real: Windows gives the front to a window a person
 * clicked, so this clicks the window's own title strip, where a click does nothing else.
 */
async function activate(box: Box): Promise<void> {
  const x = Math.round(box.x + box.width * 0.42);
  const y = Math.round(box.y + 12);
  if (win('at', String(x), String(y)) !== String(mainPid)) {
    log('the window is not on top: not clicked');
    return;
  }
  win('cursor', String(x), String(y));
  win('button', 'down');
  win('button', 'up');
  await page.waitForTimeout(400);
  log(
    win('front') === String(mainPid)
      ? 'the window is in front'
      : 'the window is on top, not in front',
  );
}

function grab(name: string, box: Box): void {
  // A picture of the screen shows whatever is drawn there: only this run's own windows may be.
  if (!own(box)) {
    log(`not grabbed, another window is drawn there: ${tag}-${name}`);
    failed = true;
    return;
  }
  win(
    'grab',
    String(Math.round(box.x)),
    String(Math.round(box.y)),
    String(Math.round(box.width)),
    String(Math.round(box.height)),
    join(OUT, `${tag}-${name}.png`),
  );
  log(`grab ${tag}-${name}`);
}

/** The window's place on the screen, in physical pixels, after bringing it to the front. */
async function frame(): Promise<Box> {
  const found = await app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error('no window');
    window.setAlwaysOnTop(true);
    window.show();
    window.focus();
    return { pid: process.pid, box: screen.dipToScreenRect(window, window.getBounds()) };
  });
  mainPid = found.pid;
  return found.box;
}

if (ACTS.has('native')) {
  const pid = (): number => mainPid;
  const pointer = win('cursor').split(',').map(Number);
  try {
    // 1. The caption buttons, at rest, under the pointer, pressed, maximized; and under a scrim.
    {
      const dataDir = tempDataDir();
      ({ app, page } = await launchApp({ dataDir, settings }));
      await act('native', async () => {
        await size(900, 600);
        let box = await frame();
        await page.waitForTimeout(700);
        await activate(box);
        const scale = box.width / 900;
        const strip = (b: Box): Box => ({
          x: b.x + b.width - Math.round(190 * scale),
          y: b.y,
          width: Math.round(190 * scale),
          // The strip itself, short of its last rows: the layouts the system offers under a
          // hovered maximize button begin there, and they are not the app's to photograph.
          height: Math.round(30 * scale),
        });
        const at = (b: Box, fromRight: number): [number, number] => [
          Math.round(b.x + b.width - fromRight * scale),
          Math.round(b.y + 16 * scale),
        ];
        win('cursor', String(box.x + 200), String(box.y + Math.round(300 * scale)));
        await page.waitForTimeout(500);
        grab('caption-1-rest', strip(box));
        for (const [name, fromRight] of [
          ['minimize', 115],
          ['maximize', 69],
          ['close', 23],
        ] as const) {
          win('cursor', ...at(box, fromRight).map(String));
          // Before the system's own flyout over the maximize button opens.
          await page.waitForTimeout(250);
          grab(`caption-2-hover-${name}`, strip(box));
        }
        // Pressed, then let go away from the button: nothing is carried out.
        win('cursor', ...at(box, 69).map(String));
        await page.waitForTimeout(300);
        win('button', 'down');
        await page.waitForTimeout(500);
        grab('caption-3-pressed-maximize', strip(box));
        win('cursor', String(box.x + 200), String(box.y + Math.round(300 * scale)));
        await page.waitForTimeout(200);
        win('button', 'up');
        await page.waitForTimeout(400);

        // A dialog's scrim: the veil reaches the corner.
        await go('#/settings/general');
        await page.getByRole('dialog').first().waitFor({ timeout: 10_000 });
        await page.waitForTimeout(900);
        grab('caption-4-under-a-scrim', strip(box));
        grab('scrim-frame', box);
        await rest();
        await page.waitForTimeout(500);

        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize());
        await page.waitForTimeout(900);
        box = await frame();
        win('cursor', String(box.x + 200), String(box.y + Math.round(300 * scale)));
        await page.waitForTimeout(400);
        // A maximized window reaches past the screen by its frame: the strip is read from the screen's corner.
        const inset = Math.max(0, -box.y);
        const corner: Box = {
          x: box.x + inset,
          y: box.y + inset,
          width: box.width - 2 * inset,
          height: box.height - 2 * inset,
        };
        grab('caption-5-maximized', strip(corner));
        win('cursor', ...at(corner, 69).map(String));
        await page.waitForTimeout(250);
        grab('caption-6-maximized-hover-restore', strip(corner));
        win('cursor', String(corner.x + 200), String(corner.y + Math.round(300 * scale)));
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.unmaximize());
        await page.waitForTimeout(600);

        // 2. The tray menu: a right click on the tray icon, as the taskbar tells the app of it,
        // with the pointer over the app's own window so the menu opens there.
        const hook = await app.evaluate(() => globalThis.__complotTray?.rows() ?? null);
        if (hook !== null) {
          log(
            `tray menu rows: ${hook.map((row) => (row.kind === 'separator' ? '—' : row.label)).join(' | ')}`,
          );
          log(
            `tray tooltip: ${await app.evaluate(() => globalThis.__complotTray?.tooltip() ?? '')}`,
          );
        }
        box = await frame();
        win(
          'cursor',
          String(box.x + Math.round(120 * scale)),
          String(box.y + Math.round(160 * scale)),
        );
        await page.waitForTimeout(300);
        const all = JSON.parse(win('windows', String(pid()))) as {
          hwnd: number;
          class: string;
        }[];
        const host = all.find((w) => w.class === 'Electron_NotifyIconHostWindow');
        const known = new Set(windowsOf(pid()).map((w) => w.hwnd));
        let menu: ScreenWindow | undefined;
        for (let id = 1; host !== undefined && id <= 6 && menu === undefined; id++) {
          // The tray's own message, carrying a right button press.
          win('post', String(host.hwnd), String(0x8000 + 1), String(id), String(0x0204));
          await page.waitForTimeout(900);
          menu = windowsOf(pid()).find((w) => !known.has(w.hwnd));
        }
        if (menu === undefined) {
          log('the tray menu did not open');
          failed = true;
        } else {
          log(`tray menu window: ${menu.class} ${menu.width}x${menu.height}`);
          grab('tray-menu', {
            x: menu.x - 12,
            y: menu.y - 12,
            width: menu.width + 24,
            height: menu.height + 24,
          });
          // Under the pointer: the first row, below the menu's shadow margin and its padding.
          win(
            'cursor',
            String(menu.x + Math.round(menu.width / 2)),
            String(menu.y + Math.round(38 * scale)),
          );
          await page.waitForTimeout(500);
          grab('tray-menu-hover', {
            x: menu.x - 12,
            y: menu.y - 12,
            width: menu.width + 24,
            height: menu.height + 24,
          });
          win(
            'cursor',
            String(box.x + Math.round(500 * scale)),
            String(box.y + Math.round(400 * scale)),
          );
          // Closed without choosing: the menu's own window is told to close.
          win('post', String(menu.hwnd), String(0x0010), '0', '0');
          await page.waitForTimeout(600);
          if (windowsOf(pid()).some((w) => w.hwnd === menu?.hwnd)) {
            await app.evaluate(() => globalThis.__complotTray?.close()).catch(() => undefined);
            win('post', String(menu.hwnd), String(0x001f), '0', '0');
            await page.waitForTimeout(600);
          }
          log(
            windowsOf(pid()).some((w) => w.hwnd === menu?.hwnd)
              ? 'the tray menu is still open'
              : 'the tray menu closed, nothing chosen',
          );
        }
      });
      await app
        .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setAlwaysOnTop(false))
        .catch(() => undefined);
      await quit(app);
      removeDir(dataDir);
    }

    // 3. Quit while something works: the question, answered with Cancel; the app stays.
    {
      const dataDir = tempDataDir();
      ({ app, page } = await launchApp({ dataDir, settings, env: { COMPLOT_TEST_BUSY: '2' } }));
      await act('native', async () => {
        await size(900, 600);
        const box = await frame();
        await page.waitForTimeout(600);
        await activate(box);
        // The tray's Quit, as its row does it; a build without the scripted tray quits the
        // way any other request does. The answer is given below, where the question shows.
        const row = mainStrings[LANGUAGE].trayQuit;
        const pressed = await app.evaluate(
          (_electron, label) => globalThis.__complotTray?.press(label) ?? false,
          row,
        );
        if (!pressed) {
          void app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => undefined);
        }
        const inPage = page.getByRole('alertdialog');
        let system: ScreenWindow | undefined;
        let drawn = false;
        for (let n = 0; n < 40 && system === undefined && !drawn; n++) {
          await page.waitForTimeout(300);
          system = windowsOf(pid()).find((w) => w.class === '#32770');
          drawn = (await inPage.count()) > 0;
        }
        if (system === undefined && !drawn) {
          log('quitting did not ask');
          failed = true;
          return;
        }
        await page.waitForTimeout(900);
        if (system !== undefined) {
          log(
            `quit question, the system's box: ${win('elements', String(pid()))
              .split(/\r?\n/)
              .filter((line) => /Text|Button|Window/.test(line))
              .map((line) => line.split('|')[1]?.trim())
              .filter((text) => text)
              .join(' | ')}`,
          );
        } else {
          const words = await inPage.evaluate((dialog) =>
            [...dialog.querySelectorAll('h2, p, button')].map((node) => node.textContent ?? ''),
          );
          const focus = await page.evaluate('document.activeElement?.textContent ?? ""');
          log(
            `quit question, the app's own dialog: ${words.join(' | ')}; the focus is on "${focus}"`,
          );
        }
        grab('quit-question', box);
        // Cancel: the box's own close, which is its cancel; the dialog's quiet button.
        if (system !== undefined) {
          win('post', String(system.hwnd), String(0x0010), '0', '0');
        } else {
          await inPage.getByRole('button').first().click();
        }
        await page.waitForTimeout(900);
        const still =
          windowsOf(pid()).some((w) => w.class === '#32770') || (await inPage.count()) > 0;
        const alive = await app.evaluate(() => true).catch(() => false);
        log(
          still
            ? 'the question is still open'
            : alive
              ? 'cancelled: the app is still running'
              : 'the app quit after Cancel',
        );
        if (still || !alive) failed = true;
      });
      await app
        .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setAlwaysOnTop(false))
        .catch(() => undefined);
      await quit(app);
      removeDir(dataDir);
    }
  } finally {
    if (pointer.length === 2 && pointer.every(Number.isFinite)) {
      win('cursor', String(pointer[0]), String(pointer[1]));
    }
  }
}

if (failed) {
  log('finished with failures');
  process.exit(1);
}
log('done');
