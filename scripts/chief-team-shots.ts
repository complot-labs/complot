/**
 * The chief of staff leading its team, in the real built app with the demo
 * tool, a picture of each thing a person judges it by: an agent it created
 * (its card, its row arriving in the roster), a task's card in each state
 * (working, a follow-up, done, needs you, failed, refused, answered while the
 * chief is busy), the news the chief was woken for, a question it answered for
 * the person, an approval it passed on to the person, and the settings (its
 * Team section, the ceilings, the line where its permission asks nothing).
 * Both themes, both languages, at 1280×800 and 720×600. The chief's wakes are
 * shortened for the run (`COMPLOT_TEST_CHIEF_WAITS`); throwaway data in `.tmp/`.
 *
 *   node scripts/chief-team-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 *
 * Pictures are named `<name>-<width>x<height>-<theme>-<language>.png`; the
 * folder's `index.txt` says what each one shows.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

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
const index = join(out, 'index.txt');
writeFileSync(
  index,
  'The chief of staff leading its team (lane ag-chief). Demo tool, invented names, stand-in tasks.\n' +
    'Each name is <picture>-<width>x<height>-<theme>-<language>.png.\n\n',
);
const described = new Set<string>();
const describe = (name: string, what: string): void => {
  if (described.has(name)) return;
  described.add(name);
  appendFileSync(index, `${name}: ${what}\n`);
};

/** The few words the script finds controls by, in the app's language. */
const WORDS = {
  en: { pause: 'Pause', resume: 'Resume' },
  es: { pause: 'Pausar', resume: 'Reanudar' },
} as const;

const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
type Size = (typeof SIZES)[number];
const WIDE: readonly Size[] = [SIZES[0]];
const NARROW: readonly Size[] = [SIZES[1]];

const room = '.ag-room';
const card = `${room} [data-delegation][data-side="from"]`;
const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

async function resize(app: ElectronApplication, [width, height]: Size): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

/** Lets a transition end and two frames paint. */
async function settle(page: Page, ms = 500): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function sendAndWait(page: Page, text: string): Promise<void> {
  await send(page, text);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

/** Back to the end of the conversation on screen. */
async function latest(page: Page): Promise<void> {
  await page.evaluate(() => {
    const view = document.querySelector('.ag-room .th-scroll');
    if (view !== null) view.scrollTop = view.scrollHeight;
  });
  await page.waitForTimeout(250);
}

/**
 * The card of the task handed out last: the first one not seen before. Cards are held by their
 * task, never counted from the top: a long conversation draws only the rows near the view.
 */
async function newest(page: Page, seen: Set<string>): Promise<string> {
  const found = await page.waitForFunction(
    ({ selector, known }) =>
      [...document.querySelectorAll(selector)]
        .map((element) => element.getAttribute('data-delegation') ?? '')
        .find((id) => id !== '' && !known.includes(id)) ?? null,
    { selector: card, known: [...seen] },
    { timeout: 60_000 },
  );
  const id = (await found.jsonValue()) as string;
  seen.add(id);
  return id;
}

async function stateOf(page: Page, id: string, state: RegExp, timeout = 60_000): Promise<void> {
  await page.waitForFunction(
    ({ selector, source }) => {
      const element = document.querySelector(selector);
      return element !== null && new RegExp(source).test(element.getAttribute('data-state') ?? '');
    },
    { selector: `${card}[data-delegation="${id}"]`, source: state.source },
    { timeout },
  );
}

const themes = values.theme === undefined ? (['dark', 'light'] as const) : [values.theme];
const languages = values.language === undefined ? (['en', 'es'] as const) : [values.language];
let failed = false;

for (const language of languages as readonly ('en' | 'es')[]) {
  for (const theme of themes as readonly ('dark' | 'light')[]) {
    const words = WORDS[language];
    const work = mkdtempSync(join(ROOT, '.tmp', 'chief-team-shots-'));
    const { app, page } = await launchApp({
      dataDir: join(work, 'data'),
      settings: {
        'appearance.theme': theme,
        'workspace.section': 'agents',
        'general.language': language,
      },
      env: { COMPLOT_TEST_CHIEF_WAITS: '2500,300' },
    });
    page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') say(`  [console] ${message.text()}`);
    });
    let size: Size = SIZES[0];
    const seen = new Set<string>();
    const away = (): Promise<void> => page.mouse.move(size[0] - 8, size[1] - 8);
    /** A picture at each size asked; `part` is found again at each size. */
    const pic = async (
      name: string,
      what: string,
      sizes: readonly Size[] = SIZES,
      part?: () => Locator,
      /** The task card the picture is about, brought to the middle of the view at each size. */
      at?: () => Locator,
    ): Promise<void> => {
      describe(name, what);
      const was = size;
      for (const each of sizes) {
        if (each !== size) {
          await resize(app, each);
          size = each;
          await settle(page, 700);
        }
        await away();
        if (part === undefined && at === undefined) await latest(page);
        if (part === undefined && at !== undefined) {
          await at().evaluate((element) => element.scrollIntoView({ block: 'center' }));
        }
        await settle(page, 350);
        const file = join(out, `${name}-${each[0]}x${each[1]}-${theme}-${language}.png`);
        if (part === undefined) await page.screenshot({ path: file });
        else {
          await part().scrollIntoViewIfNeeded();
          await part().screenshot({ path: file });
        }
        say(`  ${name}-${each[0]}x${each[1]}-${theme}-${language}.png`);
      }
      if (size !== was) {
        await resize(app, was);
        size = was;
        await settle(page, 500);
      }
    };
    const openChief = async (): Promise<void> => {
      await page.locator('.ch-tile-hit').click();
      await page.waitForSelector('.ag-head-name .ch-mark');
      await idle(page);
      await latest(page);
    };
    const openScout = async (): Promise<void> => {
      await page.locator('.ag-row[data-agent]', { hasText: 'Scout' }).first().click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await idle(page);
      await latest(page);
    };
    const details = async (section: string): Promise<Locator> => {
      if ((await page.locator(`[data-section="${section}"]`).count()) === 0) {
        await page.locator('[data-control="details"]').click();
      }
      const found = page.locator(`[data-section="${section}"]`);
      await found.waitFor();
      await found.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      return found;
    };
    const closeDetails = async (): Promise<void> => {
      if ((await page.locator('[data-section="about"]').count()) > 0) {
        await page.locator('[data-control="details"]').click();
      }
    };
    try {
      say(`${theme} ${language}`);
      await resize(app, size);
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await page.waitForSelector('.ch-tile[data-chief]');
      await idle(page);

      // ── It creates an agent and hands it work in the same turn ─────────
      await send(
        page,
        [
          call('complot-agents.create_agent', {
            name: 'Scout',
            role: language === 'es' ? 'Busca datos en la web' : 'Finds facts on the web',
            instructions: 'Find facts and say where each came from. Be brief.',
          }),
          call('complot-agents.assign', {
            agent: 'Scout',
            task: `${language === 'es' ? 'Buscar el horario del museo del puerto' : 'Find the opening hours of the harbor museum'}\nslow`,
          }),
        ].join('\n'),
      );
      await page.waitForSelector(`${room} [data-made]`, { timeout: 60_000 });
      const first = await newest(page, seen);
      await stateOf(page, first, /^working$/);
      await pic(
        '01-made-and-working',
        'the chief created Scout (its card: face, name, role, Open, Remove) and handed it a task in the same turn; the task card is working, the roster says "Working for Vera"',
        WIDE,
      );
      await stateOf(page, first, /^(answered|done)$/, 90_000);
      await idle(page);
      await pic(
        '02-done',
        "the task card done: the first lines of Scout's answer, no second bubble saying it",
        SIZES,
        undefined,
        () => page.locator(`${card}[data-delegation="${first}"]`),
      );

      // ── At work, in the narrow window ─────────────────────────────────
      await resize(app, SIZES[1]);
      size = SIZES[1];
      await settle(page, 700);
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Buscar la dirección del museo' : 'Find the address of the museum'}\nslow`,
        }),
      );
      const second = await newest(page, seen);
      await stateOf(page, second, /^working$/);
      await pic('03-working-narrow', 'a task card working, in the narrow window', NARROW);
      await stateOf(page, second, /^(answered|done)$/, 90_000);
      await idle(page);
      await resize(app, SIZES[0]);
      size = SIZES[0];
      await settle(page, 700);

      // ── A follow-up on the same card, in the same conversation ────────
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Un dato más: qué día cierra' : 'One more detail: the day it closes'}\nslow`,
          follow_up: true,
        }),
      );
      await page.waitForSelector(`${card} .ch-task-more`, { timeout: 60_000 });
      await stateOf(page, second, /^working$/).catch(() => undefined);
      await pic('04-follow-up-working', 'a follow-up added to the same card, at work', WIDE);
      await stateOf(page, second, /^(answered|done)$/, 90_000);
      await idle(page);
      await pic(
        '05-follow-up-done',
        'the follow-up answered: the card holds its answer',
        SIZES,
        undefined,
        () => page.locator(`${card}[data-delegation="${second}"]`),
      );
      await page.locator(`${card}[data-delegation="${second}"] .ch-task`).click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await idle(page);
      await latest(page);
      await pic(
        '06-agent-side',
        "Scout's own conversation: the task and its follow-up in one conversation, each from Vera",
      );
      await openChief();

      // ── A question: news for the chief, answered for the person ───────
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Elegir el tono de la nota' : 'Pick the tone of the note'}\n${call(
            'complot-person.ask',
            {
              question:
                language === 'es'
                  ? '¿Qué tono debe tener la nota?'
                  : 'Which tone should the note take?',
              options: language === 'es' ? ['Cálido', 'Sobrio'] : ['Warm', 'Plain'],
            },
          )}`,
        }),
      );
      const third = await newest(page, seen);
      await stateOf(page, third, /^waiting$/);
      await page.waitForSelector(`${room} .ch-news`, { timeout: 30_000 });
      await idle(page);
      await pic(
        '07-needs-you-news',
        'Scout waits on a question: its card says "Needs you" with the question; the chief was woken once, the line under it',
      );
      await sendAndWait(
        page,
        call('complot-agents.answer_question', {
          agent: 'Scout',
          answer: language === 'es' ? 'Cálido' : 'Warm',
        }),
      );
      await stateOf(page, third, /^(answered|done)$/, 90_000);
      await idle(page);
      await pic(
        '08-answered-for-person',
        'the chief answered the plain question; the task went on and ended',
      );
      await openScout();
      await pic(
        '09-chief-answered-in-agent',
        'in Scout\'s conversation, the question settled and "Answered by Vera" under it',
        SIZES,
        () =>
          page
            .locator(`${room} .ch-answered-for`)
            .last()
            .locator('xpath=ancestor::div[contains(@class,"ab-row")][1]'),
      );
      await openChief();

      // ── An approval: never the chief's; it tells the person ───────────
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Revisar el estado del repositorio' : 'Check the state of the repository'}\napprove`,
        }),
      );
      const fourth = await newest(page, seen);
      await stateOf(page, fourth, /^waiting$/);
      await idle(page);
      await sendAndWait(
        page,
        call('complot-agents.answer_question', { agent: 'Scout', answer: 'Yes' }),
      );
      await page.waitForFunction(
        () => document.querySelectorAll('.ag-room .ch-news').length >= 2,
        undefined,
        { timeout: 30_000 },
      );
      await idle(page);
      await pic(
        '10-approval-to-person',
        'the chief tried to allow it and was refused; the news line tells the person Scout waits for them to allow it',
      );
      await page.locator(`${card}[data-delegation="${fourth}"] .ch-task`).click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await latest(page);
      await pic(
        '11-approval-in-agent',
        "the approval in Scout's own conversation, the person's to give",
      );
      await page.locator(`${room} .th-request .th-request-actions button`).first().click();
      await idle(page);
      await openChief();

      // ── A task that failed ────────────────────────────────────────────
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Redactar el resumen' : 'Draft the summary'}\nfail`,
        }),
      );
      const fifth = await newest(page, seen);
      await stateOf(page, fifth, /^failed$/);
      await idle(page);
      await pic(
        '12-failed',
        'a task card that failed: what failed and why, in the failure ink',
        SIZES,
        undefined,
        () => page.locator(`${card}[data-delegation="${fifth}"]`),
      );

      // ── Answered while the chief is busy: the answer waits for it ─────
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `${language === 'es' ? 'Buscar el precio de la entrada' : 'Find the ticket price'}\nslow`,
        }),
      );
      const sixth = await newest(page, seen);
      await idle(page);
      await send(page, 'approve');
      await stateOf(page, sixth, /^answered$/, 60_000);
      await pic(
        '13-answered-waiting-for-chief',
        'the answer is back while the chief itself waits on the person: the card says Answered until the chief reads it',
        SIZES,
        undefined,
        () => page.locator(`${card}[data-delegation="${sixth}"]`),
      );
      await page.locator(`${room} .th-request .th-request-actions button`).first().click();
      await stateOf(page, sixth, /^done$/, 90_000);
      await idle(page);

      // ── Refused: the agent is paused (pausing stays the person's) ─────
      await page
        .locator('.ag-row[data-agent]', { hasText: 'Scout' })
        .first()
        .click({ button: 'right' });
      await page.getByRole('menuitem', { name: words.pause, exact: true }).click();
      await openChief();
      await sendAndWait(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: language === 'es' ? 'Buscar tres fuentes' : 'Find three sources',
        }),
      );
      const seventh = await newest(page, seen);
      await stateOf(page, seventh, /^refused$/);
      await pic(
        '14-refused',
        'a task refused: Scout is paused, and the card says so',
        SIZES,
        undefined,
        () => page.locator(`${card}[data-delegation="${seventh}"]`),
      );
      await page
        .locator('.ag-row[data-agent]', { hasText: 'Scout' })
        .first()
        .click({ button: 'right' });
      await page.getByRole('menuitem', { name: words.resume, exact: true }).click();
      await openChief();

      // ── The settings ─────────────────────────────────────────────────
      await details('team');
      await pic(
        '15-setting-team',
        'the chief\'s details, Team: "New agents" — creates them itself (the default) or asks first',
        SIZES,
        () => page.locator('[data-section="team"]'),
      );
      await page.evaluate(`window.location.hash = '#/settings/agents'`);
      const ceilings = page.locator('#settings-row-agents-new-agents-per-day');
      await ceilings.waitFor({ timeout: 15_000 });
      await page.waitForTimeout(600);
      // Both ceilings in sight at each size: the last of them, then the window's own picture.
      await pic(
        '16-setting-ceilings',
        'Settings › Agents › Chief of staff: new agents a day and team size, the ceilings the engine holds',
        SIZES,
        undefined,
        () => page.locator('#settings-row-agents-team-size'),
      );
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      await openChief();

      // ── Where its permission asks nothing, the choice is not drawn ────
      const permission = await details('permission');
      await permission.locator('.ag-mode[data-mode="free"]').click();
      const confirm = page.getByRole('alertdialog');
      if (
        await confirm.waitFor({ timeout: 4000 }).then(
          () => true,
          () => false,
        )
      ) {
        await confirm.locator('button').last().click();
      }
      await page.waitForSelector('[data-section="team"] [data-field="new-agents-free"]', {
        timeout: 30_000,
      });
      await details('team');
      await pic(
        '17-setting-asks-nothing',
        'its permission asks nothing: the choice is not drawn, one line says why',
        SIZES,
        () => page.locator('[data-section="team"]'),
      );
      await closeDetails();
      await openChief();
      await pic('18-whole', 'the whole conversation at the end, every card in its last state');
    } catch (error) {
      failed = true;
      say(`FAILED ${theme} ${language}: ${(error as Error).message}`);
      await page
        .screenshot({ path: join(out, `zz-failed-${theme}-${language}.png`) })
        .catch(() => undefined);
    } finally {
      // The app closes before its folder goes.
      await app.close().catch(() => undefined);
      removeDir(work);
    }
  }
}
process.exit(failed ? 1 : 0);
