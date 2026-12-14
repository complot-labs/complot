/**
 * The Schedule, pictured with the demo tool from one fixture: the sidebar entry and the palette,
 * the empty screen, three agents with a dozen things (the whole of today on the ruler, a window,
 * close marks, something running, a failed and a held run), the field, a drag and its toast, an
 * opened row with Edit and Delete, the routines card and its form with the kit's date field, and
 * a routine that fires by itself with the screen open. One size a run: 1280×800, or 720×600
 * with `--size narrow` (the set is dark English wide and light Spanish narrow).
 * Throwaway data in `.tmp/`; the agents and their routines are invented.
 *
 *   node scripts/schedule-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es] [--size wide|narrow]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`; `index.txt` says what each shows.
 */
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { dozen, runAnswers, seedRoutines, seedWatch } from './lib/schedule-seed.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    size: { type: 'string' },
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
const [W, H] = values.size === 'narrow' ? [720, 600] : [1280, 800];
const suffix = `${theme}-${language}-${W}`;

const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    colors: { Blue: 'Blue', Green: 'Green', Pink: 'Pink' },
    details: 'Details',
    understood: 'every weekday at 9 am sum up my inbox',
    unread: 'every other day at 9 read the news',
    once: 'tomorrow at 5 pm remind me to call the shop',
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
    once: 'mañana a las 5 recordarme llamar a la tienda',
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
  const { app, page } = await launchApp({
    dataDir,
    settings: { ...settings, ...more },
    // Every run says what fits it, slowly enough to be pictured while it runs.
    env: {
      COMPLOT_TEST_DEMO_CALLS: JSON.stringify(runAnswers(language)),
      COMPLOT_TEST_DEMO_PACE_MS: '500',
    },
  });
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
    await resize(app, page, W, H);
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
  });

  const seeded = seedRoutines(dataDir, dozen(language));
  say(`  ${seeded} routines written`);
  // A watch in Now, beside the routines.
  seedWatch(
    dataDir,
    'Courier',
    language === 'es'
      ? 'Mirar el correo de prueba por la confirmación del pedido'
      : 'Watch the stand-in mail for the order confirmation',
  );

  await session(
    async (app, page) => {
      const shot = shooter(page);
      const top = () =>
        page.locator('.sc-view').evaluate((element) => element.scrollTo({ top: 0 }));
      const to = (part: string) =>
        page
          .locator(`.sc-part[data-part="${part}"]`)
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      const away = () => page.mouse.move(5, 5);

      await resize(app, page, W, H);
      await page.locator('.ag-row', { hasText: 'Ledger' }).first().click();
      await page.waitForSelector('.ag-schedule-entry');
      await shot(
        '02-entry-foot',
        'The entry at the sidebar foot always says the next time (its shortcut only in its tooltip); a roster line says what its agent last said, or “Next …” when it said nothing',
      );

      // The palette's command.
      await page.keyboard.press('Control+K');
      await page
        .waitForSelector('.ui-palette, [data-palette]', { timeout: 5000 })
        .catch(() => undefined);
      await page.keyboard.type(language === 'es' ? 'agenda' : 'schedule');
      await shot('03-palette', 'The palette finds “Open the schedule”, with its shortcut');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.sc-screen[data-ready]');

      await shot(
        '04-dozen',
        'A dozen things: the week strip marks the days that hold something others do not and dims empty ones; today’s ruler is the whole day, what ran dimmed where it ran; Now; Next',
      );
      await to('now');
      await shot(
        '05-now-watch',
        'Now: a watch its agent keeps, how often it looks and when it last did; no “nothing is running” beside it',
      );
      await to('next');
      await shot(
        '05-next',
        'Next: every row’s line is its schedule in words, then its life (“Weekdays at …”, “Once”, “… in New York”); rows past tomorrow lead with their day; the paused row says since when',
      );
      await to('before');
      await shot(
        '06-before',
        'Before: each row’s last run from the same record as the panel; a failed one says why and offers Run again on the row; marks by form, not colour',
      );
      await to('ended');
      await shot(
        '06-ended',
        'Ended: the name alone, why and when once, Start again; the 30-day note whole',
      );

      // A failed and a held run, said on hover.
      await to('before');
      await page.locator('.sc-mark[data-mark="failed"]').first().hover();
      await page.waitForSelector('.ui-tip');
      await shot(
        '07-mark-failed',
        'A failed run’s hover: when, and why; the cross reads in grey as in colour',
      );
      await page.locator('.sc-mark[data-mark="skipped"]').first().hover();
      await page.waitForTimeout(400);
      await shot('08-mark-skipped', 'A held run’s hover names the run that was still going');
      await away();

      // Today's ruler: a past time says what it did.
      await top();
      const past = page.locator('.sc-ruler-mark[data-past][data-mark]').first();
      if ((await past.count()) > 0) {
        await past.hover();
        await page.waitForSelector('.ui-tip');
        await page.waitForTimeout(400);
        await shot(
          '09-ruler-past',
          'Today’s ruler keeps what already ran, dimmed, its result on hover',
        );
        await away();
      }
      const cluster = page.locator('.sc-ruler-mark[data-cluster]').first();
      if ((await cluster.count()) > 0) {
        await cluster.focus();
        await page.waitForSelector('.ui-tip');
        await page.waitForTimeout(400);
        await shot(
          '09-ruler-cluster',
          'Marks closer than their width are one mark with its count; focus lists them',
        );
        await page.locator('.sc-title').click();
      }

      // A weekday shows the window of the headlines check.
      const weekday = await page.evaluate(() => {
        const days = [...document.querySelectorAll<HTMLElement>('.sc-day')];
        const today = new Date().getDay();
        return days.findIndex((_, i) => {
          const day = (today + i) % 7;
          return i > 0 && day >= 1 && day <= 5;
        });
      });
      await page.locator(`.sc-day[data-day="${weekday}"]`).click();
      await page.locator('.sc-band').first().hover();
      await page.waitForSelector('.ui-tip');
      await shot(
        '09-window',
        'A window drawn from its true start to its true end (9 to 5), its hover above it',
      );
      await away();

      // Draggable and fixed told apart; a drag, its toast with the new schedule and Undo.
      await page.locator('.sc-day[data-day="1"]').click();
      const budget = language === 'es' ? 'Presupuesto' : 'Budget check';
      const drag = async (name: string, what: string) => {
        const mark = page
          .locator(`.sc-ruler-mark[data-drag="yes"][aria-label^="${budget}"]`)
          .first();
        const box = await mark.boundingBox();
        if (box === null) {
          say(`  no draggable ${budget} mark on the ruler: no drag pictures`);
          return false;
        }
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        for (let step = 1; step <= 8; step += 1) {
          await page.mouse.move(box.x + box.width / 2 + step * 14, box.y + box.height / 2);
        }
        await shot(name, what);
        await page.mouse.up();
        await page.waitForSelector('.ui-toast');
        return true;
      };
      if (
        await drag(
          '10-drag',
          'A draggable mark (solid) being dragged beside fixed ones (outlined): the time it would land on',
        )
      ) {
        await shot(
          '11-drag-undo',
          'Moved: the toast names the routine and its new schedule in words (it moves every day), with Undo',
        );
        await page
          .locator('.ui-toast button', { hasText: language === 'es' ? 'Deshacer' : 'Undo' })
          .first()
          .click();
        await page.waitForTimeout(800);
      }
      await page.locator('.sc-ruler-mark[data-drag="no"]').first().hover();
      await page.waitForSelector('.ui-tip');
      await page.waitForTimeout(600);
      await shot('12-no-drag', 'A fixed mark: outlined, its hover says why it does not drag');
      await away();
      await page.locator('.sc-ruler-mark[data-drag="yes"]').first().focus();
      await page.waitForTimeout(600);
      await shot('12-mark-focus', 'Keyboard focus on a ruler mark: the ring, and its tooltip');
      // A click on an empty time opens the form there.
      const track = page.locator('.sc-track').first();
      const tbox = await track.boundingBox();
      if (tbox !== null) {
        await page.mouse.move(tbox.x + tbox.width * 0.93, tbox.y + tbox.height / 2);
        await page.waitForTimeout(300);
        await shot(
          '12-ruler-hover',
          'The time under the pointer, written above the lanes, covering none',
        );
        await page.mouse.click(tbox.x + tbox.width * 0.93, tbox.y + tbox.height / 2);
        await page.waitForSelector('.ag-routine-form');
        await shot(
          '12-empty-click',
          'A click on an empty ruler time: the form opens there, at that time',
        );
        await page.keyboard.press('Escape');
      }
      await page.locator('.sc-day[data-day="0"]').click();

      // The field.
      const field = page.locator('[data-field="say"]');
      await field.fill(WORDS.understood);
      await page.waitForSelector('.sc-add-reading[data-reading="ok"]');
      await shot(
        '13-field-understood',
        'The field read, each moment once: “Weekdays at 9:00 am · next tomorrow”',
      );
      await field.fill(WORDS.once);
      await page.waitForSelector('.sc-add-reading[data-reading="ok"]');
      await shot('13-field-once', 'The field reading a one-time reminder');
      await field.fill(WORDS.unread);
      await page.waitForSelector('.sc-add-reading[data-reading="unread"]');
      await shot(
        '14-field-unread',
        'Unread text: what it could not read and what it can, in one line',
      );
      await field.fill('');
      await shot('15-field-empty', 'The empty field: its placeholder whole');

      // A row opened: no time said twice; Edit and Delete from the schedule.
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
        'A row opened: its reason, its runs, its actions; its time is said once, in the column',
      );
      await row.locator('[data-action="edit"]').click();
      await page.waitForSelector('.ag-routine-form');
      await shot('17-edit', 'Edit opened from the Schedule: the form under the row');
      await page.keyboard.press('Escape');
      await row.locator('[data-action="delete"]').click();
      await page.waitForSelector('[role="alertdialog"], .ui-dialog');
      await shot('17-delete', 'Delete asks first, its button in the danger colour');
      await page.keyboard.press('Escape');
      await row.locator('.ui-switch, [role="switch"]').first().focus();
      await page.waitForTimeout(300);
      await shot('17-switch-focus', 'Keyboard focus on a row’s switch');
      await page.keyboard.press('Space');
      await page.waitForSelector('.sc-group[data-group="paused"] .sc-row');
      await shot(
        '17-switch-space',
        'Space on the switch pauses it: the row goes to Paused, its line says since when',
      );
      await page
        .locator('.sc-group[data-group="paused"] .sc-row', {
          has: page.locator('.sc-row-name', {
            hasText: language === 'es' ? /^Paquete$/ : /^Package watch$/,
          }),
        })
        .locator('[role="switch"]')
        .click();
      await page.waitForTimeout(600);
      // Moved between groups, the row may have closed: open it again.
      if ((await row.locator('.sc-row-more').count()) === 0)
        await row.locator('.sc-row-hit').click();
      await row.locator('.sc-row-more').waitFor();

      // Something running: only its row wears the working face; Now says what it does.
      await row.locator('[data-action="run-now"]').click();
      await page.waitForSelector('.sc-row[data-now]');
      await page
        .locator('.sc-part[data-part="now"]')
        .evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await shot(
        '18-running',
        'Run now: Now says what the agent does (“Writing”) and since when; only that row wears the working face',
      );
      await page.waitForSelector('.sc-row[data-now]', { state: 'detached', timeout: 120_000 });
      // Its run is in Before now: a click on its mark opens the conversation at that run.
      await to('before');
      const ran = page
        .locator('.sc-row[data-before]', {
          has: page.locator('.sc-row-name', {
            hasText: language === 'es' ? /^Paquete$/ : /^Package watch$/,
          }),
        })
        .locator('.sc-mark')
        .last();
      await ran.click();
      await page.waitForSelector('.ag-room');
      await page.waitForTimeout(800);
      await shot('18-open-at-run', 'A click on a run’s mark opens the conversation at that run');

      // The routines card in the side panel.
      await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
      await page.waitForSelector('.ag-room');
      await page.getByRole('tab', { name: WORDS.details }).click();
      await page.waitForSelector('[data-section="routines"]');
      const card = () =>
        page
          .locator('[data-section="routines"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await card();
      await shot(
        '19-routines-section',
        'The Routines card: one grey line a row, Open never alone, the way to the schedule one quiet action on the button’s baseline',
      );
      await page
        .locator('.ag-routine', { hasText: language === 'es' ? 'Partido' : 'Match tracker' })
        .locator('[data-reason]')
        .hover();
      await page.waitForSelector('.ui-tip');
      await page.waitForTimeout(400);
      await shot('19-reason-hover', 'A routine’s reason, on hover of its name');
      await page.mouse.move(5, 5);
      await page
        .locator('.ag-routine', { hasText: language === 'es' ? 'Partido' : 'Match tracker' })
        .getByRole('button', { name: WORDS.edit, exact: true })
        .click();
      await page.waitForSelector('.ag-routine-form');
      await shot(
        '20-routine-form',
        'The form of a routine that ran (“Next run …”, not “First run”), under its row and inside the panel and the window, its actions in sight; the end date in the kit’s field, written as dates are',
      );
      await page.locator('[data-field="end-date"]').click();
      await page.waitForSelector('.ui-date-grid');
      await shot(
        '20-date-picker',
        'The kit’s date field: a month to pick from, by pointer or keys',
      );
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(200);
      await shot('20-date-keys', 'The month by keyboard: the focused day moves with the arrows');
      await page.keyboard.press('Escape');
      await page.locator('.ag-routine-form .ui-select').nth(1).click();
      await page.waitForTimeout(400);
      await shot(
        '20-form-lives',
        'The form’s three lives: Always, Until a date, Until something happens',
      );
      await page.keyboard.press('Escape');
    },
    { 'workspace.agentsPanelOpen': true },
  );

  // A routine that fires by itself with the screen open goes from Next to Now to Before.
  await session(async (app, page) => {
    const shot = shooter(page);
    await resize(app, page, W, H);
    await page.locator('.ag-row', { hasText: 'Courier' }).first().click();
    await openSchedule(page);
    const soon = new Date(Date.now() + 150_000);
    const hh = soon.getHours();
    const mm = String(soon.getMinutes()).padStart(2, '0');
    const field = page.locator('[data-field="say"]');
    await field.fill(
      language === 'es'
        ? `hoy a las ${hh}:${mm} anotar el número del pedido`
        : `today at ${hh % 12 === 0 ? 12 : hh % 12}:${mm} ${hh < 12 ? 'am' : 'pm'} note the order number`,
    );
    const read = await page
      .waitForSelector('.sc-add-reading[data-reading="ok"]', { timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    if (!read) {
      say('  the field did not read the one-time note: no firing pictures');
      return;
    }
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ui-toast');
    await page
      .locator('.sc-part[data-part="next"]')
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await shot(
      '21-fires-next',
      'A one-time note due in two minutes, in Next, the screen left open',
    );
    await page.waitForSelector('.sc-row[data-now]', { timeout: 240_000 });
    await page
      .locator('.sc-part[data-part="now"]')
      .evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await shot('21-fires-now', 'It fired by itself: in Now while it runs');
    await page.waitForSelector('.sc-row[data-now]', { state: 'detached', timeout: 120_000 });
    await page
      .locator('.sc-part[data-part="before"]')
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await shot('21-fires-before', 'Done: it went to Before on its own, with its mark');
  });
} finally {
  removeDir(work);
}
say('done');
