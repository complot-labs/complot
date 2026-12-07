/**
 * Pictures and measures of four states the review rounds left open, from the real built app
 * with the scripted tool, in one theme and one language per run:
 *
 *   attention  the chief's count, its list and the roster's group (Agents, 720 px)
 *   takeover   a request to take over a page: its card in the dock and the steps above it (720 px)
 *   toast      a toast about a named thing, across the widths of the title bar (gallery)
 *   find       the terminal's find: the count, nothing found, past the cap (side panel)
 *
 *   node scripts/fixes-shots.ts --out <folder> [--tag before|after] [--theme dark|light]
 *                               [--language en|es] [--acts attention,takeover,toast,find] [--no-build]
 *
 * Pictures go to `<out>/<act>/<tag>-<theme>-<language>-<name>.png`. Everything is
 * throwaway: the data folders, the project and the local test site. No installed coding
 * tool starts; the shells of the find act end with the app.
 */
import './lib/ts-hooks.ts';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { quitDockApp } from './lib/dock-app.ts';
import { makeDockProject } from './lib/dock-project.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    tag: { type: 'string', default: 'after' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    acts: { type: 'string', default: 'attention,takeover,toast,find' },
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
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

const { agentsStrings } = await import('../src/renderer/features/agents/strings.ts');
const a = agentsStrings[LANGUAGE];
// The terminal tab's find button (its strings file reaches into the renderer's components).
const t = { find: LANGUAGE === 'es' ? 'Buscar en la terminal' : 'Find in terminal' };

const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;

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
  await new Promise((done) => setTimeout(done, 500));
}

async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

function shooter(page: Page, act: string) {
  const folder = join(OUT, act);
  mkdirSync(folder, { recursive: true });
  return async (name: string): Promise<void> => {
    await settle(page);
    const path = join(folder, `${values.tag}-${THEME}-${LANGUAGE}-${name}.png`);
    await page.screenshot({ path });
    log(`shot ${act}/${values.tag}-${THEME}-${LANGUAGE}-${name}`);
  };
}

async function launch(dataDir: string, settings: Record<string, unknown> = {}, env = {}) {
  const launched = await launchApp({
    dataDir,
    settings: { 'appearance.theme': THEME, 'general.language': LANGUAGE, ...settings },
    env,
  });
  launched.page.on('pageerror', (error) => {
    failed = true;
    log(`  [page error] ${error.message}`);
  });
  return launched;
}

/** Leaves at once: agents may still be at work, and nobody is there to answer the question. */
async function leave(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
}

// ── The Agents section ─────────────────────────────────────────────────────

const room = '.ag-room';

async function agentsActs(): Promise<void> {
  const site = await serveTestSite();
  const work = mkdtempSync(join(ROOT, '.tmp', 'fixes-agents-'));
  const { app, page } = await launch(join(work, 'data'), { 'workspace.section': 'agents' });
  const away = (width = 1280, height = 800) => page.mouse.move(width - 6, height - 6);
  const idle = () =>
    page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
  const send = async (text: string): Promise<void> => {
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(text);
    await page.keyboard.press('Enter');
  };
  const sendAndWait = async (text: string): Promise<void> => {
    await send(text);
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle();
  };
  const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;
  const create = async (name: string, role: string, body: string, color: string) => {
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.getByLabel(a.fieldName, { exact: true }).fill(name);
    await form.getByLabel(a.fieldRole, { exact: true }).fill(role);
    await form.getByLabel(a.fieldInstructions).fill(`You are ${name}: ${role}. Be brief.`);
    await form.locator(`button[data-body="${body}"]`).click();
    await form.locator(`button[data-color="${color}"]`).click();
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle();
  };
  const rowOf = (name: string) => page.locator('.ag-row[data-agent]', { hasText: name }).first();
  const openAgent = async (name: string): Promise<void> => {
    await rowOf(name).locator('.ag-row-hit').click();
    await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
  };
  const openChief = async (): Promise<void> => {
    await page.locator('.ch-tile-hit').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
  };
  const latest = () =>
    page.evaluate(() => {
      for (const view of document.querySelectorAll('.ag-room .th-scroll')) {
        view.scrollTop = view.scrollHeight;
      }
    });

  try {
    await resize(app, 1280, 800);
    // A chief, a specialist that offers a routine, one that asks a question.
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    await page.locator('[data-form="create-agent"] [data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle();
    await create('Writer', 'Drafts and edits', 'cloud', 'green');
    await create('Research', 'Finds and checks sources', 'kite', 'blue');

    if (ACTS.has('attention')) {
      const shot = shooter(page, 'attention');
      await openAgent('Writer');
      await sendAndWait(
        call('complot-routines.suggest_routine', {
          name: 'Morning drafts',
          prompt: 'Draft the notes of the day.',
          schedule: { kind: 'daily', time: '09:00' },
        }),
      );
      await page.waitForSelector('[data-proposal][data-kind="routine"][data-state="open"]');
      await openAgent('Research');
      await send('I have a question for you.');
      await page.waitForSelector(`${room} .th-request`);
      await openChief();
      await resize(app, 720, 600);
      await away(720, 600);
      const counts = await page.evaluate(() => ({
        badge: document.querySelector('.ch-tile [data-action="attention"]')?.textContent ?? '',
        line: document.querySelector('.ch-tile [data-team]')?.textContent ?? '',
        group: [...document.querySelectorAll('.ag-group')]
          .map((group) => group.textContent?.slice(0, 80) ?? '')
          .slice(0, 1),
      }));
      log(`  attention: ${JSON.stringify(counts)}`);
      await shot('tile-and-roster');
      await page.locator('.ch-tile [data-action="attention"]').click();
      await page.waitForSelector('[data-list="attention"]');
      await away(720, 600);
      const rows = await page.locator('[data-list="attention"] .ch-jump').count();
      log(`  attention list: ${rows} rows`);
      await shot('attention-list');
      await page.keyboard.press('Escape');
      await resize(app, 1280, 800);
    }

    if (ACTS.has('takeover')) {
      const shot = shooter(page, 'takeover');
      await openAgent('Writer');
      await page.locator('[data-control="browser"]').click();
      await page.waitForSelector('.ag-panel .ui-empty');
      if ((await page.locator('[data-section="about"]').count()) === 0) {
        await page.locator('[data-control="details"]').click();
        await page.waitForSelector('[data-section="about"]');
      }
      await page
        .locator('[data-section="computer"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.locator('[data-mode="free"]').click();
      await page.getByRole('alertdialog').waitFor();
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await page.locator('[data-control="browser"]').click();
      await sendAndWait(call('complot-browser.navigate', { url: `${site.origin}/forms.html` }));
      await page.waitForSelector('.ag-card');
      await send(
        call('complot-browser.ask_person', { reason: 'Please sign in to this page for me.' }),
      );
      // The Browser tab open: the request stands above the field, its page's card marked.
      await page.waitForSelector('.ag-card[data-state="asks"]');
      await away();
      await latest();
      await shot('computer-open');
      // The Browser tab closed: the request stands as a card in the dock.
      await page.locator('[data-control="browser"]').click();
      await page.waitForSelector('.ag-takeover');
      await resize(app, 720, 600);
      await away(720, 600);
      await latest();
      const steps = await page.locator(`${room} .th-col`).evaluate((element) => {
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
        const drawn = (element as HTMLElement).innerText;
        return drawn.split('\n').slice(-6);
      });
      log(`  last lines of the conversation: ${JSON.stringify(steps)}`);
      await shot('card-in-dock');
    }
  } catch (error) {
    failed = true;
    log(`  [stopped] ${error instanceof Error ? error.message : String(error)}`);
    await page
      .screenshot({ path: join(OUT, `zz-${values.tag}-${THEME}-${LANGUAGE}-agents-stopped.png`) })
      .catch(() => undefined);
  } finally {
    await leave(app);
    await site.close();
    removeDir(work);
  }
}

// ── The toast ──────────────────────────────────────────────────────────────

/** How far the toast's capsule reaches past what it draws: the gap after its last word. */
async function toastGap(page: Page) {
  return page.evaluate(() => {
    const toast = document.querySelector<HTMLElement>('.ui-toasts .ui-toast');
    if (toast === null) return null;
    const box = toast.getBoundingClientRect();
    const style = getComputedStyle(toast);
    const words = [...toast.querySelectorAll<HTMLElement>('.ui-toast-text > span')];
    const shown = words.filter((word) => getComputedStyle(word).display !== 'none');
    // The end of the last word as drawn: a word cut short ends at its box, a whole one at its text.
    const ends = shown.map((word) => {
      const range = document.createRange();
      range.selectNodeContents(word);
      const text = range.getBoundingClientRect();
      return Math.min(text.right, word.getBoundingClientRect().right);
    });
    const last = Math.max(...ends, box.left);
    return {
      toast: Math.round(box.width),
      slot: Math.round(toast.parentElement?.getBoundingClientRect().width ?? 0),
      gap: Math.round(box.right - Number.parseFloat(style.paddingRight) - last),
      cut: shown.map((word) => word.scrollWidth > word.clientWidth + 0.5),
    };
  });
}

async function toastAct(): Promise<void> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'fixes-toast-'));
  const { app, page } = await launch(join(work, 'data'));
  const shot = shooter(page, 'toast');
  try {
    await page.evaluate("window.location.hash = '#/dev/gallery/floating'");
    const raise = page.locator('[data-toast="about"]');
    await raise.waitFor();
    for (const width of [1280, 1040, 900, 800, 720, 640, 560, 480]) {
      for (const which of ['about', 'about-short']) {
        await resize(app, width, 600);
        await page.locator(`[data-toast="${which}"]`).scrollIntoViewIfNeeded();
        await page.locator(`[data-toast="${which}"]`).click();
        await page.locator('.ui-toasts .ui-toast').first().waitFor();
        await page.mouse.move(width - 6, 594);
        await settle(page, 450);
        log(`  ${which} at ${width}: ${JSON.stringify(await toastGap(page))}`);
        if ((width === 720 || width === 1280) && which === 'about') await shot(`toast-${width}`);
        await page.evaluate(() => {
          for (const close of document.querySelectorAll<HTMLElement>('.ui-toast-close')) {
            close.click();
          }
        });
        await page.locator('.ui-toasts .ui-toast').first().waitFor({ state: 'detached' });
      }
    }
  } catch (error) {
    failed = true;
    log(`  [stopped] ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await leave(app);
    removeDir(work);
  }
}

// ── The terminal's find ────────────────────────────────────────────────────

async function findAct(): Promise<void> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'fixes-find-'));
  const project = makeDockProject(join(work, 'project'), join(work, 'home'));
  const { app, page } = await launch(
    join(work, 'data'),
    { 'workspace.panelOpen': true, 'workspace.panelWidth': 0 },
    { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
  );
  const shot = shooter(page, 'find');
  const body = page.locator('#dock-body');
  const count = page.locator('.dock-find-count');
  /** Types a command once the shell has drawn its prompt, and waits until it ended. */
  const inShell = async (command: string): Promise<void> => {
    await body.locator('.xterm').first().click();
    await page
      .locator('.dock-tab[aria-selected="true"]:not([data-mark="busy"])')
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(5000);
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    await page
      .locator('.dock-tab[aria-selected="true"]:not([data-mark="busy"])')
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
  };
  try {
    await resize(app, 1100, 760);
    await page.evaluate("window.location.hash = '#/dev/dock'");
    await page.getByLabel('Folder').fill(project);
    await page.getByRole('button', { name: 'Use', exact: true }).click();
    await page.locator('.dock-tab[data-kind="terminal"]').first().click();
    await body.locator('.xterm').first().waitFor({ timeout: 30_000 });
    // Thirty lines with the word, then a thousand and a hundred more.
    await inShell('1..30 | ForEach-Object { "line $_ of the app" }');
    await page.getByRole('button', { name: t.find }).click();
    // What each key costs while the search runs over the whole scrollback.
    // Each key's work (its handlers, the search among them) and every long task of the page.
    await page.evaluate(() => {
      const seen = { keys: [] as number[], long: [] as number[] };
      (window as unknown as { __cost: typeof seen }).__cost = seen;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceEventTiming[]) {
          if (entry.name === 'keydown' || entry.name === 'input' || entry.name === 'keypress') {
            seen.keys.push(Math.round(entry.processingEnd - entry.processingStart));
          }
        }
      }).observe({
        type: 'event',
        durationThreshold: 16,
        buffered: false,
      } as PerformanceObserverInit);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) seen.long.push(Math.round(entry.duration));
      }).observe({ type: 'longtask', buffered: false });
    });
    const cost = async (what: string): Promise<void> => {
      const seen = await page.evaluate(() => {
        const all = (window as unknown as { __cost: { keys: number[]; long: number[] } }).__cost;
        const out = { keys: [...all.keys], long: [...all.long] };
        all.keys.length = 0;
        all.long.length = 0;
        return out;
      });
      log(
        `  cost, ${what}: key handlers max ${Math.max(0, ...seen.keys)} ms over ${seen.keys.length} slow keys; long tasks ${JSON.stringify(seen.long)}`,
      );
    };
    await page.keyboard.type('app');
    await settle(page, 600);
    log(`  count for "app": ${await count.textContent().catch(() => '(none)')}`);
    await shot('count');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await settle(page, 400);
    log(`  after two Enter: ${await count.textContent().catch(() => '(none)')}`);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('nowhere-to-be-found');
    await settle(page, 600);
    log(`  count for nothing: ${await count.textContent().catch(() => '(none)')}`);
    await shot('no-results');
    await page.keyboard.press('Escape');
    await inShell('1..1200 | ForEach-Object { "app $_" }');
    await page.getByRole('button', { name: t.find }).click();
    await cost('thirty lines, then a command of 1200');
    await page.keyboard.type('app');
    await settle(page, 800);
    log(`  count past the cap: ${await count.textContent().catch(() => '(none)')}`);
    await shot('past-the-cap');
    await cost('typing over 1200 lines');
    // Back from the first match: the last one, past what was counted.
    await page.keyboard.press('Shift+Enter');
    await settle(page, 400);
    log(`  the last match: ${await count.textContent().catch(() => '(none)')}`);
    await shot('past-the-cap-last');
    // Output that goes on arriving while the row is open: the count follows it.
    await page.keyboard.press('Control+a');
    await page.keyboard.type('tick');
    await settle(page, 400);
    log(`  before the ticks: ${await count.textContent().catch(() => '(none)')}`);
    await cost('typing "tick"');
    await inShell('1..150 | ForEach-Object { "tick $_"; Start-Sleep -Milliseconds 20 }');
    await settle(page, 600);
    log(`  after 150 ticks: ${await count.textContent().catch(() => '(none)')}`);
    await shot('count-follows-output');
    await cost('150 lines arriving with the row open');
    await page.getByRole('button', { name: t.find }).click();
    await page.keyboard.press('Escape');
  } catch (error) {
    failed = true;
    log(`  [stopped] ${error instanceof Error ? error.message : String(error)}`);
    await page
      .screenshot({ path: join(OUT, `zz-${values.tag}-${THEME}-${LANGUAGE}-find-stopped.png`) })
      .catch(() => undefined);
  } finally {
    await quitDockApp(app, page, join(work, 'data'));
    removeDir(work);
  }
}

if (ACTS.has('attention') || ACTS.has('takeover')) await agentsActs();
if (ACTS.has('toast')) await toastAct();
if (ACTS.has('find')) await findAct();
log(`Pictures in ${OUT}`);
process.exit(failed ? 1 : 0);
