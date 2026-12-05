/**
 * Screenshots of the composer for review, taken from its page of fixtures
 * (`#/dev/composer`) in the real built app: at rest, with content, every menu
 * open, each state, and the row at every width. One launch per theme, against
 * a throwaway data folder.
 *
 *   node scripts/composer-shots.ts --out <folder> [--themes dark,light] [--only empty,model-picker]
 *                                  [--no-build]
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    only: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
const only = values.only?.split(',');
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setMinimumSize(320, 400);
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

const specimen = (page: Page, id: string): Locator => page.locator(`[data-specimen="${id}"]`);
const editor = (page: Page, id: string): Locator => specimen(page, id).locator('.composer-editor');
const controlOf = (page: Page, id: string, name: string): Locator =>
  specimen(page, id).locator(`[data-control="${name}"]`);

/** Brings a specimen to the middle of the window, so a menu has room on either side of it. */
async function center(page: Page, id: string): Promise<void> {
  await specimen(page, id).evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(80);
}

/** The specimen together with whatever floats over it (menus, popovers, dialogs), with a margin. */
async function frame(page: Page, id: string, margin = 20): Promise<Box> {
  // Page-side code is passed as text: this file is checked without the browser's types.
  const boxes = (await page.evaluate(`(() => {
    const found = [];
    const add = (element) => {
      if (element === null) return;
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        found.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      }
    };
    add(document.querySelector('[data-specimen="${id}"]'));
    for (const floating of document.querySelectorAll(
      '.ui-positioner > *, .ui-dialog, .ui-toasts > *',
    )) {
      add(floating);
    }
    return found;
  })()`)) as Box[];
  const view = page.viewportSize() ?? { width: 1280, height: 800 };
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - margin);
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - margin);
  const right = Math.min(view.width, Math.max(...boxes.map((box) => box.x + box.width)) + margin);
  const bottom = Math.min(
    view.height,
    Math.max(...boxes.map((box) => box.y + box.height)) + margin,
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

let theme = 'dark';

async function shoot(page: Page, name: string, clip?: Box): Promise<void> {
  await page.waitForTimeout(160);
  await page.screenshot({
    path: join(out, `${name}-${theme}.png`),
    ...(clip === undefined ? {} : { clip }),
  });
  process.stdout.write(`${name}-${theme}.png\n`);
}

/** Puts the pointer where it lights nothing up. */
async function rest(page: Page): Promise<void> {
  await page.mouse.move(2, 2);
}

async function closeAll(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  await rest(page);
}

async function clear(page: Page, id: string): Promise<void> {
  await editor(page, id).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await closeAll(page);
}

interface Shot {
  readonly name: string;
  readonly run: (page: Page, app: ElectronApplication) => Promise<void>;
}

/** A specimen as it stands. */
const still = (name: string, id: string): Shot => ({
  name,
  run: async (page) => {
    await center(page, id);
    await rest(page);
    await shoot(page, name, await frame(page, id));
  },
});

/** A specimen with one of its controls pressed, so its menu is open. */
const opened = (
  name: string,
  id: string,
  control: string,
  then?: (page: Page) => Promise<void>,
): Shot => ({
  name,
  run: async (page) => {
    await center(page, id);
    await controlOf(page, id, control).click();
    await page.waitForTimeout(200);
    await then?.(page);
    await rest(page);
    await shoot(page, name, await frame(page, id));
    await closeAll(page);
  },
});

/** A specimen after something was typed into its editor. */
const typed = (
  name: string,
  id: string,
  text: string,
  then?: (page: Page) => Promise<void>,
): Shot => ({
  name,
  run: async (page) => {
    await center(page, id);
    await editor(page, id).click();
    await page.keyboard.type(text);
    await page.waitForTimeout(250);
    await then?.(page);
    await rest(page);
    await shoot(page, name, await frame(page, id));
    await clear(page, id);
  },
});

/** A whole section of the page, as tall as it is. */
const section = (name: string, title: string): Shot => ({
  name,
  run: async (page) => {
    const block = page.locator('section', {
      has: page.getByRole('heading', { name: title, exact: true }),
    });
    const scroller = page.locator('[data-gallery-scroll]');
    await block.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await rest(page);
    const height = await block.evaluate((element) => element.getBoundingClientRect().height);
    const view = (await scroller.boundingBox()) ?? { x: 0, y: 0, width: 1100, height: 800 };
    // A section taller than the window is taken a screen at a time.
    const step = view.height - 48;
    const parts = Math.max(1, Math.ceil(height / step));
    for (let part = 0; part < parts; part++) {
      if (part > 0) {
        await scroller.evaluate((element, by) => {
          element.scrollTop += by;
        }, step);
      }
      const box = (await block.boundingBox()) ?? view;
      const top = Math.max(view.y, box.y);
      const bottom = Math.min(view.y + view.height, box.y + box.height);
      await shoot(page, parts > 1 ? `${name}-${part + 1}` : name, {
        x: Math.max(0, box.x - 12),
        y: top,
        width: Math.min(view.width, box.width + 24),
        height: Math.max(1, bottom - top),
      });
    }
  },
});

/** The top of the page with the window at one width: the live composer and the tools under it. */
const windowAt = (width: number): Shot => ({
  name: `window-${width}`,
  run: async (page, app) => {
    await resize(app, width, 900);
    await page.waitForTimeout(350);
    await page.locator('[data-gallery-scroll]').evaluate((element) => {
      element.scrollTop = 0;
    });
    await rest(page);
    await shoot(page, `window-${width}`);
    await resize(app, 1100, 900);
    await page.waitForTimeout(350);
  },
});

const SHOTS: readonly Shot[] = [
  still('empty', 'tool-claude'),
  still('text', 'text'),
  still('attachments', 'attached'),
  still('long', 'long'),
  section('tools', 'Tools'),
  section('access', 'Access'),
  section('states', 'States'),
  section('blocked', 'Blocked'),
  section('widths', 'Widths'),

  opened('menu-add', 'tool-claude', 'add'),
  typed('menu-mention', 'tool-claude', 'Look at @comp'),
  typed('menu-mention-empty', 'tool-claude', '@'),
  typed('menu-command', 'tool-claude', '/'),
  typed('menu-command-filter', 'tool-claude', '/re'),
  opened('model-picker', 'tool-claude', 'model'),
  opened('model-picker-two-access', 'tool-codex', 'model'),
  opened('model-picker-grouped', 'tool-opencode', 'model'),
  opened('model-picker-search', 'tool-opencode', 'model', async (page) => {
    await page.keyboard.type('tern');
    await page.waitForTimeout(150);
  }),
  opened('model-picker-no-effort', 'tool-grok', 'model'),
  opened('model-picker-switch', 'strip', 'model', async (page) => {
    await page.locator('.composer-rail-tool[data-provider="codex"]').click();
    await page.waitForTimeout(300);
  }),
  opened('model-picker-running', 'running-queue', 'model'),
  opened('menu-access', 'tool-claude', 'permissionMode'),
  opened('menu-access-approval', 'tool-codex', 'approvalPolicy'),
  opened('menu-access-sandbox', 'tool-codex', 'sandbox'),
  opened('menu-access-running', 'running-queue', 'sandbox'),
  opened('menu-access-unavailable', 'unavailable', 'permissionMode'),
  opened('menu-more', 'tool-opencode', 'more', async (page) => {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
  }),
  opened('menu-queue-steer', 'running-text', 'send-options'),
  opened('menu-project', 'strip', 'project'),
  opened('menu-workspace', 'strip', 'workspace'),
  opened('menu-branch', 'strip', 'branch', async (page) => {
    await page.waitForTimeout(250);
  }),
  {
    name: 'confirm-unrestricted',
    run: async (page) => {
      await center(page, 'tool-codex');
      await controlOf(page, 'tool-codex', 'sandbox').click();
      await page.getByRole('menuitemradio', { name: 'danger-full-access' }).click();
      await page.waitForTimeout(350);
      await rest(page);
      await shoot(page, 'confirm-unrestricted');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.waitForTimeout(200);
    },
  },
  {
    name: 'tooltip-context',
    run: async (page) => {
      await center(page, 'tool-claude');
      await controlOf(page, 'tool-claude', 'context').hover();
      await page.waitForTimeout(900);
      await shoot(page, 'tooltip-context', await frame(page, 'tool-claude'));
      await rest(page);
    },
  },
  {
    name: 'tooltip-no-approvals',
    run: async (page) => {
      await center(page, 'tool-grok');
      await controlOf(page, 'tool-grok', 'no-approvals').hover();
      await page.waitForTimeout(900);
      await shoot(page, 'tooltip-no-approvals', await frame(page, 'tool-grok'));
      await rest(page);
    },
  },
  {
    name: 'refused-drop',
    run: async (page) => {
      // A picture dropped on a tool that takes none: the reason is the tool's own.
      await center(page, 'tool-grok');
      await page.evaluate(`(() => {
        const card = document.querySelector('[data-specimen="tool-grok"] .composer-card');
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array([1, 2, 3])], 'diagram.png', { type: 'image/png' }));
        card.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      })()`);
      await page.waitForTimeout(400);
      await shoot(page, 'refused-drop');
      await page.waitForTimeout(200);
    },
  },
  opened('narrow-360-model-picker', 'w360-claude', 'model'),
  opened('narrow-360-access', 'w360-codex', 'sandbox'),
  opened('narrow-260-more', 'w260-codex', 'more', async (page) => {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
  }),
  typed('narrow-360-mention', 'w360-claude', '@doc'),
  windowAt(1100),
  windowAt(720),
  windowAt(480),
  windowAt(360),
];

for (theme of values.themes.split(',')) {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': theme } });
  try {
    await resize(app, 1100, 900);
    await page.evaluate(`window.location.hash = ${JSON.stringify('#/dev/composer')}`);
    await page.waitForSelector('[data-specimen="tool-claude"] .composer-editor');
    await page.waitForTimeout(400);
    for (const shot of SHOTS) {
      if (only !== undefined && !only.includes(shot.name)) continue;
      try {
        await shot.run(page, app);
      } catch (error) {
        process.stdout.write(`${shot.name}-${theme}: FAILED ${String(error).split('\n')[0]}\n`);
        await closeAll(page).catch(() => undefined);
      }
    }
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}
