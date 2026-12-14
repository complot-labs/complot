/**
 * The Schedule, pictured with the demo tool: both places for its sidebar entry, the empty
 * screen, three agents with a dozen things (a day with a window, something running, a failed
 * and a skipped run), the field understood and not read, a mark being dragged, an opened row,
 * and the routines section with lives and the app's own time field. 1280×800 and 720×600.
 * Throwaway data in `.tmp/`; the agents and their routines are invented.
 *
 *   node scripts/schedule-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 *
 * Pictures are named `<name>-<theme>[-es].png`; `index.txt` says what each shows.
 */
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { dozen, seedRoutines } from './lib/schedule-seed.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const language = values.language === 'es' ? 'es' : 'en';
const theme = values.theme === 'light' ? 'light' : 'dark';
const suffix = language === 'es' ? `${theme}-es` : theme;

const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    colors: { Blue: 'Blue', Green: 'Green', Pink: 'Pink' },
    details: 'Details',
    understood: 'every weekday at 9 am summarize my inbox',
    unread: 'every other day at 9 read the news',
    edit: 'Edit',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    colors: { Blue: 'Azul', Green: 'Verde', Pink: 'Rosa' },
    details: 'Detalles',
    understood: 'de lunes a viernes a las 9 resumir mi correo',
    unread: 'cada dos días a las 9 leer las noticias',
    edit: 'Editar',
  },
}[language];

/** Resizes the window and waits until the page is drawn at the new size: a picture taken sooner keeps the old one. */
async function resize(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
  await page.waitForFunction((wanted) => window.innerWidth === wanted, width, { timeout: 10_000 });
  await settle(page);
}

async function settle(page: Page, ms = 400): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

async function idle(page: Page): Promise<void> {
  await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
}

async function create(page: Page, name: string, role: string, color: keyof typeof WORDS.colors) {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel(WORDS.name, { exact: true }).fill(name);
  await form.getByLabel(WORDS.role, { exact: true }).fill(role);
  await form.getByLabel(WORDS.instructions).fill(`You are ${name}: ${role}. Be brief.`);
  await form.getByRole('button', { name: WORDS.colors[color], exact: true }).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

const work = mkdtempSync(join(ROOT, '.tmp', 'schedule-shots-'));
const dataDir = join(work, 'data');
const settings = {
  'appearance.theme': theme,
  'workspace.section': 'agents',
  'general.language': language,
  'workspace.agentsPanelOpen': false,
};
const index = join(out, 'index.txt');

async function session(
  run: (app: ElectronApplication, page: Page) => Promise<void>,
  more: Record<string, unknown> = {},
) {
  const { app, page } = await launchApp({ dataDir, settings: { ...settings, ...more } });
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') say(`  [console] ${message.text()}`);
  });
  try {
    await run(app, page);
  } finally {
    await app.close().catch(() => undefined);
  }
}

function shooter(page: Page) {
  return async (name: string, what: string): Promise<void> => {
    await settle(page);
    const file = `${name}-${suffix}.png`;
    await page.screenshot({ path: join(out, file) });
    appendFileSync(index, `${file}: ${what}\n`);
    say(`  ${file}`);
  };
}

const openSchedule = async (page: Page) => {
  await page.locator('[data-action="open-schedule"]').click();
  await page.waitForSelector('.sc-screen[data-ready]');
};

try {
  say(`${theme} ${language}`);
  // Three agents, nothing scheduled: the empty screen.
  await session(async (app, page) => {
    await resize(app, page, 1280, 800);
    await page.waitForSelector('.ag-starts[data-ready]');
    await create(
      page,
      'Scout',
      language === 'es' ? 'Sigue las noticias' : 'Follows the news',
      'Blue',
    );
    await create(
      page,
      'Ledger',
      language === 'es' ? 'Lleva las cuentas' : 'Keeps the accounts',
      'Green',
    );
    await create(
      page,
      'Courier',
      language === 'es' ? 'Sigue los envíos' : 'Tracks deliveries',
      'Pink',
    );
    const shot = shooter(page);
    await openSchedule(page);
    await shot('01-empty', 'Nothing scheduled: one line and the field');
    await resize(app, page, 720, 600);
    await shot('01-empty-narrow', 'The empty screen at 720×600');
  });

  const seeded = seedRoutines(dataDir, dozen(language));
  say(`  ${seeded} routines written`);

  await session(
    async (app, page) => {
      const shot = shooter(page);
      await resize(app, page, 1280, 800);
      await page.locator('.ag-row', { hasText: 'Ledger' }).first().click();
      await page.waitForSelector('.ag-schedule-entry');
      await shot(
        '02-entry-foot',
        'The chosen place: the entry at the foot, above Settings; the roster says “Next …”',
      );
      // The other place, pictured by moving the same entry under "New agent": the roster moves down.
      await page.evaluate(() => {
        const entry = document.querySelector('.ag-schedule-entry');
        const top = document.querySelector('.ag-roster-top');
        const parent = entry?.parentElement;
        if (!entry || !top || !parent) return;
        (window as unknown as { __entryHome: Element }).__entryHome = parent;
        top.firstElementChild?.after(entry);
        entry.setAttribute('data-placed', 'top');
      });
      await shot(
        '03-entry-top',
        'The place not chosen: the entry under “New agent”, the roster pushed down',
      );
      await page.evaluate(() => {
        const entry = document.querySelector('.ag-schedule-entry');
        const home = (window as unknown as { __entryHome?: Element }).__entryHome;
        if (entry && home) home.append(entry);
      });

      await openSchedule(page);
      await shot(
        '04-dozen',
        'Three agents, a dozen things: field, week, today’s ruler, Now and Next',
      );
      await page
        .locator('.sc-part[data-part="next"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await shot('05-next', 'Next by day, the nearest counting down, Paused');
      await page
        .locator('.sc-part[data-part="before"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await shot(
        '06-before',
        'Before: the last runs as marks; Ended, kept 30 days, with Start again',
      );

      // A failed and a skipped run, said on hover.
      await page.locator('.sc-mark[data-mark="failed"]').first().hover();
      await page.waitForSelector('.ui-tip');
      await shot('07-mark-failed', 'A failed run: when, and why');
      await page.locator('.sc-mark[data-mark="skipped"]').first().hover();
      await page.waitForTimeout(300);
      await shot('08-mark-skipped', 'A skipped run: when, and the reason recorded');
      await page.mouse.move(5, 5);

      // A weekday shows the window of the headlines check.
      await page.locator('.sc-view').evaluate((element) => element.scrollTo({ top: 0 }));
      const weekday = await page.evaluate(() => {
        const days = [...document.querySelectorAll<HTMLElement>('.sc-day')];
        const today = new Date().getDay();
        return days.findIndex((_, i) => {
          const day = (today + i) % 7;
          return day >= 1 && day <= 5;
        });
      });
      await page.locator(`.sc-day[data-day="${weekday}"]`).click();
      await page.locator('.sc-band').first().hover();
      await page.waitForSelector('.ui-tip');
      await shot('09-window', 'A day with a window: every 30 minutes from 9 to 5, drawn as a band');
      await page.mouse.move(5, 5);

      // A drag in progress, then its Undo.
      await page.locator('.sc-day[data-day="1"]').click();
      const budget = language === 'es' ? 'Presupuesto' : 'Budget check';
      const mark = page.locator(`.sc-ruler-mark[aria-label^="${budget}"]`).first();
      const box = await mark.boundingBox();
      if (box !== null) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        for (let step = 1; step <= 8; step += 1) {
          await page.mouse.move(box.x + box.width / 2 + step * 14, box.y + box.height / 2);
        }
        await shot('10-drag', 'A mark being dragged: the time it would land on');
        await page.mouse.up();
        await page.waitForSelector('.ui-toast');
        await shot('11-drag-undo', 'Moved, with Undo in the toast');
        await page
          .locator('.ui-toast button', { hasText: language === 'es' ? 'Deshacer' : 'Undo' })
          .first()
          .click();
      }
      // A cycle does not drag and says why.
      await page.locator('.sc-ruler-mark[data-drag="no"]').first().hover();
      await page.waitForSelector('.ui-tip');
      // The tip fades in.
      await page.waitForTimeout(600);
      await shot('12-no-drag', 'A cycle does not drag: the hover says why');
      await page.mouse.move(5, 5);

      // The field.
      const field = page.locator('[data-field="say"]');
      await field.fill(WORDS.understood);
      await page.waitForSelector('.sc-add-reading[data-reading="ok"]');
      await shot('13-field-understood', 'The field read: what it understood and the next time');
      await field.fill(WORDS.unread);
      await page.waitForSelector('.sc-add-reading[data-reading="unread"]');
      await shot('14-field-unread', 'The field not read: the words it could not place');
      await resize(app, page, 720, 600);
      await shot('15-field-narrow', 'The field at 720×600');
      await field.fill('');
      await page.locator('.sc-view').evaluate((element) => element.scrollTo({ top: 0 }));
      await shot('16-dozen-narrow', 'The schedule at 720×600');
      await resize(app, page, 1280, 800);

      // A row opened: why it exists (editable), its runs, its actions.
      const row = page
        .locator('.sc-row', {
          has: page.locator('.sc-row-name', {
            hasText: language === 'es' ? /^Paquete$/ : /^Package watch$/,
          }),
        })
        .first();
      await row.locator('.sc-row-hit').focus();
      await page.keyboard.press('Enter');
      await row.locator('.sc-row-more').waitFor();
      await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await shot(
        '17-row-open',
        'A row opened with Enter: reason to edit, its runs, Run now, Edit, Open, Delete',
      );

      // Something running: Run now moves it to Now.
      await row.locator('[data-action="run-now"]').click();
      await page.waitForSelector('.sc-row[data-now]');
      await page.locator('.sc-view').evaluate((element) => element.scrollTo({ top: 0 }));
      await page
        .locator('.sc-part[data-part="now"]')
        .evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await shot(
        '18-running',
        'Run now: the row stands in Now; the sidebar entry shows the working mark',
      );
      await page.waitForSelector('.sc-row[data-now]', { state: 'detached', timeout: 120_000 });

      // The routines section: lives in the second ink, an ended one, the app's time field.
      await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
      await page.waitForSelector('.ag-room');
      await page.getByRole('tab', { name: WORDS.details }).click();
      await page.waitForSelector('[data-section="routines"]');
      await page
        .locator('[data-section="routines"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await shot(
        '19-routines-section',
        'The routines section: lives, an ended one with Start again, the way to the schedule',
      );
      await page
        .locator('.ag-routine', { hasText: language === 'es' ? 'Partido' : 'Match tracker' })
        .getByRole('button', { name: WORDS.edit, exact: true })
        .click();
      await page.waitForSelector('.ag-routine-form');
      await shot(
        '20-routine-form',
        'The form: why, how long (until a date), the time written as the app writes it',
      );
    },
    { 'workspace.agentsPanelOpen': true },
  );
} finally {
  removeDir(work);
}
say('done');
