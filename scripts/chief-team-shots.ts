/**
 * The chief of staff leading its team, in the real built app with the demo
 * tool. The person writes plain sentences; the demo tool plays them as the
 * chief's calls (`COMPLOT_TEST_DEMO_CALLS`), so no bubble shows a call. Each
 * picture is one thing a person judges the chief by: an agent it created and
 * its row arriving, a task's card in each state (handed out, working, done, a
 * follow-up under way and done, waits for your answer, waits for your review,
 * failed, not taken while paused, not taken at its plan limit), the agent's
 * side of a task, the question it answered for the person, the approval it
 * passed on, Remove's confirmation, and the settings. Dark English and light
 * Spanish, at 1280×800 and 720×600. The chief's wakes are shortened for the
 * run (`COMPLOT_TEST_CHIEF_WAITS`); throwaway data in `.tmp/`.
 *
 *   node scripts/chief-team-shots.ts --out <folder> [--no-build] [--only dark-en|light-es]
 *
 * A window picture is `<name>-<width>x<height>-<theme>-<language>.png`; a crop
 * of one part is `<name>-crop-<theme>-<language>.png`. The folder's
 * `index.txt` says what each one shows.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { panelTab } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    only: { type: 'string' },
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
    'The person writes plain sentences; the demo tool plays them as the chief’s calls.\n' +
    'A window picture is <picture>-<width>x<height>-<theme>-<language>.png;\n' +
    'a crop of one part is <picture>-crop-<theme>-<language>.png (taken in the 1280×800 window).\n\n',
);
const described = new Set<string>();
const describe = (name: string, what: string): void => {
  if (described.has(name)) return;
  described.add(name);
  appendFileSync(index, `${name}: ${what}\n`);
};

/** What the person writes, the tasks the chief hands out, and the words the script finds controls by. */
const WORDS = {
  en: {
    pause: 'Pause',
    hire: 'Find someone to look up the harbor museum’s opening hours',
    role: 'Finds facts online',
    hours: 'Find the opening hours of the harbor museum',
    slowly: 'Take it slow and check two sources.',
    ownPlan: 'Make a plan for a visit to the museum',
    address: 'Ask Scout for the museum’s address too',
    addressTask: 'Find the address of the museum',
    closes: 'Ask Scout which day it closes',
    closesTask: 'One more detail: the day it closes',
    tone: 'Have Scout pick the tone of the note',
    toneTask: 'Pick the tone of the note',
    toneAsk: 'Ask the person which tone they prefer.',
    question: 'Which tone should the note take?',
    options: ['Warm', 'Plain'],
    toneAnswer: 'Tell Scout: warm',
    repo: 'Have Scout check the state of the repository',
    repoTask: 'Check the state of the repository',
    repoDecide: 'Decide whether it needs an install.',
    yes: 'Tell Scout yes',
    yesWord: 'Yes',
    summary: 'Ask Scout to draft the summary',
    summaryTask: 'Draft the summary',
    summaryFail: 'It may fail; say so if it does.',
    price: 'Ask Scout for the ticket price',
    priceTask: 'Find the ticket price',
    kiosk: 'Decide on the kiosk install meanwhile',
    sources: 'Ask Scout to find three sources',
    sourcesTask: 'Find three sources',
    visitors: 'Ask Scout to count last year’s visitors',
    visitorsTask: 'Count last year’s visitors',
    opened: 'Ask Scout for the year the museum opened',
    openedTask: 'Find the year the museum opened',
  },
  es: {
    pause: 'Pausar',
    hire: 'Buscar a alguien que consulte el horario del museo del puerto',
    role: 'Busca datos en internet',
    hours: 'Buscar el horario del museo del puerto',
    slowly: 'Hacer un plan y citar dos fuentes.',
    ownPlan: 'Hacer un plan de visita al museo',
    address: 'Pedir a Scout también la dirección del museo',
    addressTask: 'Buscar la dirección del museo',
    closes: 'Preguntar a Scout qué día cierra',
    closesTask: 'Un dato más: qué día cierra',
    tone: 'Que Scout elija el tono de la nota',
    toneTask: 'Elegir el tono de la nota',
    toneAsk: 'Preguntar a la persona qué tono prefiere.',
    question: '¿Qué tono debe tener la nota?',
    options: ['Cálido', 'Sobrio'],
    toneAnswer: 'Para Scout: cálido',
    repo: 'Que Scout revise el estado del repositorio',
    repoTask: 'Revisar el estado del repositorio',
    repoDecide: 'Se decide después si hace falta instalar.',
    yes: 'Para Scout: sí',
    yesWord: 'Sí',
    summary: 'Que Scout redacte el resumen',
    summaryTask: 'Redactar el resumen',
    summaryFail: 'Si sale mal (fail), decirlo.',
    price: 'Que Scout busque el precio de la entrada',
    priceTask: 'Buscar el precio de la entrada',
    kiosk: 'Mientras tanto, se decide la instalación del quiosco',
    sources: 'Que Scout busque tres fuentes',
    sourcesTask: 'Buscar tres fuentes',
    visitors: 'Que Scout cuente los visitantes del año pasado',
    visitorsTask: 'Contar los visitantes del año pasado',
    opened: 'Que Scout busque el año de apertura del museo',
    openedTask: 'Buscar el año de apertura del museo',
  },
} as const;

type Words = (typeof WORDS)[keyof typeof WORDS];

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;
const assign = (task: string, more: Record<string, unknown> = {}): string =>
  call('complot-agents.assign', { agent: 'Scout', task, ...more });

/**
 * The plain sentences and the calls they play. The chief's own wakes (an answer back, a task
 * that failed, an agent that waits) only look at the team: the card says the rest.
 */
function demoCalls(w: Words): Record<string, string> {
  const look = call('complot-agents.team_status', {});
  return {
    [w.hire]: [
      call('complot-agents.create_agent', {
        name: 'Scout',
        role: w.role,
        instructions: 'Find facts and say where each came from. Be brief.',
      }),
      assign(`${w.hours}\n${w.slowly}`),
    ].join('\n'),
    [w.address]: assign(w.addressTask),
    [w.closes]: assign(`${w.closesTask}\n${w.slowly}`, { follow_up: true }),
    [w.tone]: assign(`${w.toneTask}\n${w.toneAsk}`),
    [w.toneAsk]: call('complot-person.ask', { question: w.question, options: w.options }),
    [w.toneAnswer]: call('complot-agents.answer_question', {
      agent: 'Scout',
      answer: w.options[0],
    }),
    [w.repo]: assign(`${w.repoTask}\n${w.repoDecide}`),
    [w.yes]: call('complot-agents.answer_question', { agent: 'Scout', answer: w.yesWord }),
    [w.summary]: assign(`${w.summaryTask}\n${w.summaryFail}`),
    [w.price]: assign(`${w.priceTask}\n${w.slowly}`),
    [w.sources]: assign(w.sourcesTask),
    [w.visitors]: assign(`${w.visitorsTask}\nlimit reached in 150 seconds`),
    [w.opened]: assign(w.openedTask),
    'answered the task you assigned': look,
    'could not finish the task you assigned': look,
    'is waiting for the person': look,
  };
}

const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
type Size = (typeof SIZES)[number];

const room = '.ag-room';
const card = `${room} [data-delegation][data-side="from"]`;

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
  await page.waitForTimeout(300);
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

const RUNS = [
  ['dark', 'en'],
  ['light', 'es'],
] as const;
const runs =
  values.only === undefined ? RUNS : RUNS.filter(([t, l]) => `${t}-${l}` === values.only);
let failed = false;

for (const [theme, language] of runs) {
  const w = WORDS[language];
  const work = mkdtempSync(join(ROOT, '.tmp', 'chief-team-shots-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'appearance.theme': theme,
      'workspace.section': 'agents',
      'general.language': language,
    },
    env: {
      COMPLOT_TEST_CHIEF_WAITS: '2500,300',
      COMPLOT_TEST_DEMO_CALLS: JSON.stringify(demoCalls(w)),
      // A long answer takes about 12 s: long enough to picture its card at work at both sizes.
      COMPLOT_TEST_DEMO_PACE_MS: '70',
    },
  });
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') say(`  [console] ${message.text()}`);
  });
  let size: Size = SIZES[0];
  const seen = new Set<string>();
  const away = (): Promise<void> => page.mouse.move(size[0] - 8, size[1] - 8);
  const sized = async (each: Size): Promise<void> => {
    if (each === size) return;
    await resize(app, each);
    size = each;
    await settle(page, 700);
  };
  /** What is on screen besides the picture's subject: a toast would be left over from before. */
  const toasts = async (): Promise<void> => {
    const left = await page.locator('.ui-toast').allInnerTexts();
    if (left.length > 0) say(`    toast on screen: ${JSON.stringify(left)}`);
  };
  /**
   * The end of the conversation, or the card `at` brought fully into view when the end does not
   * show it whole (between the head and the dock); `top` puts `at` at the top of the view.
   */
  const frame = async (at?: () => Locator, top = false): Promise<void> => {
    if (!top || at === undefined || (await at().count()) === 0) await latest(page);
    if (at === undefined) return;
    if (top) {
      // A long conversation draws only the rows near the view: up from the end until it is drawn.
      for (let tries = 0; tries < 60 && (await at().count()) === 0; tries++) {
        await page.evaluate(() => {
          const view = document.querySelector('.ag-room .th-scroll');
          if (view !== null) view.scrollTop -= view.clientHeight * 0.8;
        });
        await page.waitForTimeout(150);
      }
      await at().evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(300);
      return;
    }
    const whole = await at().evaluate((element) => {
      const view = element.closest('.th-scroll');
      if (view === null) return false;
      const box = element.getBoundingClientRect();
      const port = view.getBoundingClientRect();
      const style = getComputedStyle(view);
      const head = Number.parseFloat(style.getPropertyValue('--th-head-h')) || 0;
      const dock = Number.parseFloat(style.getPropertyValue('--th-dock-h')) || 0;
      return box.top >= port.top + head && box.bottom <= port.bottom - dock;
    });
    if (!whole) {
      await at().evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(300);
    }
  };
  /** The whole window at both sizes. */
  const pic = async (
    name: string,
    what: string,
    at?: () => Locator,
    top = false,
  ): Promise<void> => {
    describe(name, what);
    for (const each of SIZES) {
      await sized(each);
      await away();
      await frame(at, top);
      await settle(page, 350);
      await toasts();
      const file = `${name}-${each[0]}x${each[1]}-${theme}-${language}.png`;
      await page.screenshot({ path: join(out, file) });
      say(`  ${file}`);
    }
    await sized(SIZES[0]);
  };
  /** One part, in the wide window, named as a crop. */
  const crop = async (name: string, what: string, part: () => Locator): Promise<void> => {
    describe(name, what);
    await sized(SIZES[0]);
    await away();
    await part().scrollIntoViewIfNeeded();
    await settle(page, 200);
    const file = `${name}-crop-${theme}-${language}.png`;
    await part().screenshot({ path: join(out, file) });
    say(`  ${file}`);
  };
  const openChief = async (): Promise<void> => {
    await page.locator('.ch-tile-hit').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await idle(page);
    await latest(page);
  };
  const scoutRow = (): Locator => page.locator('.ag-row[data-agent]', { hasText: 'Scout' }).first();
  const openScout = async (): Promise<void> => {
    await scoutRow().click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
  };
  const cardOf = (id: string): Locator => page.locator(`${card}[data-delegation="${id}"]`);
  const details = async (section: string): Promise<Locator> => {
    if ((await page.locator(`[data-section="${section}"]`).count()) === 0) {
      await panelTab(page, 'details');
    }
    const found = page.locator(`[data-section="${section}"]`);
    await found.waitFor();
    await found.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    return found;
  };
  const closeDetails = async (): Promise<void> => {
    if ((await page.locator('[data-section="about"]').count()) > 0) {
      await panelTab(page, 'details');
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
    await send(page, w.hire);
    await page.waitForSelector('.ag-row[data-agent]', { timeout: 60_000 });
    await page.waitForTimeout(120);
    await crop(
      '01a-roster-entrance',
      'the roster the moment the chief created Scout: its row arriving under the chief’s tile',
      () => page.locator('.ag-roster'),
    );
    await page.waitForSelector(`${room} [data-made]`, { timeout: 60_000 });
    const first = await newest(page, seen);
    await stateOf(page, first, /^working$/);
    await pic(
      '01-made-and-working',
      'the person asked in plain words; the chief created Scout (its card: face, name, role, Open, Remove) and handed it a task in the same turn; the card is working, with the working mark; the roster says Working for Vera',
      () => cardOf(first),
    );
    await stateOf(page, first, /^(answered|done)$/, 120_000);
    await idle(page);
    await pic(
      '02-done',
      'the task done: a quiet check, Scout’s answer in the card and no bubble saying it again; no unread dot on Scout',
      () => cardOf(first),
    );

    // ── Handed out: the agent is busy with the person's own request ───
    await openScout();
    await send(page, w.ownPlan);
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await page.locator('.ch-tile-hit').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    // Not waited for: the card is pictured while Scout's own turn still runs.
    await send(page, w.address);
    const second = await newest(page, seen);
    await stateOf(page, second, /^sent$/);
    await idle(page);
    await pic(
      '03-handed-out',
      'Scout is busy with something the person asked it directly, so the chief’s task waits its turn: its card says Handed out',
      () => cardOf(second),
    );
    await stateOf(page, second, /^(answered|done)$/, 180_000);
    await idle(page);

    // ── A follow-up on the same card, in the same conversation ────────
    await send(page, w.closes);
    await page.waitForSelector(`${card}[data-delegation="${second}"] .ch-task-more`, {
      timeout: 60_000,
    });
    await stateOf(page, second, /^working$/);
    await idle(page);
    await pic(
      '04-follow-up-working',
      'a follow-up on the same card, under way; the earlier answer folded behind “Earlier answer”, still reachable',
      () => cardOf(second),
    );
    await stateOf(page, second, /^(answered|done)$/, 120_000);
    await idle(page);
    await latest(page);
    await cardOf(second).locator('[data-earlier]').first().click();
    await pic(
      '05-follow-up-done',
      'the follow-up answered: its answer open, and the earlier answer opened under its own round; each clamped answer has Show all',
      () => cardOf(second),
    );
    await cardOf(second).locator('.ch-task-hit').click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
    await idle(page);
    await pic(
      '06-agent-side',
      'Scout’s own conversation, opened from the card, at that work: “Task from Vera” over the task as the message and its answer, then “Follow-up from Vera” over the follow-up (at 720×600, the task, its answer and what fits below)',
      () => page.locator(`${room} [data-delegation="${second}"][data-side="to"]`),
      true,
    );
    await openChief();

    // ── A question: the card says it and carries the action ──────────
    await send(page, w.tone);
    const third = await newest(page, seen);
    await stateOf(page, third, /^waiting$/);
    // The chief was woken (it only looks at the team): nothing under the card repeats it.
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
    await idle(page);
    await pic(
      '07-waits-for-answer',
      'Scout asked a question during the task: the card says Waits for your answer, the question, and Answer; no line under it says it again; the roster keeps Scout under Needs you with its chip; the tile says it in words',
      () => cardOf(third),
    );
    await sendAndWait(page, w.toneAnswer);
    await stateOf(page, third, /^(answered|done)$/, 90_000);
    await idle(page);
    await pic(
      '08-answered-for-person',
      'the person told the chief the answer in plain words; the chief answered Scout (its step), and the card ended Done',
      () => cardOf(third),
    );
    await cardOf(third).locator('.ch-task-hit').click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
    await idle(page);
    await pic(
      '09-answered-in-agent',
      'in Scout’s conversation, one row for the settled question: Answered by Vera · the question · Warm',
    );
    await openChief();

    // ── An approval: never the chief's; it passes it on ──────────────
    await send(page, w.repo);
    const fourth = await newest(page, seen);
    await stateOf(page, fourth, /^waiting$/);
    await idle(page);
    await sendAndWait(page, w.yes);
    await pic(
      '10-review-passed-on',
      'the person said yes to the chief, but an approval is the person’s own: the step says “Passed Scout’s approval to you”, not a failure; the card says Waits for your review, with Review',
      () => cardOf(fourth),
    );
    await cardOf(fourth).locator('[data-action="answer-task"]').click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
    await page.waitForSelector(`${room} .th-request`);
    await pic(
      '11-review-in-agent',
      'Review opened Scout’s conversation at the request, the person’s to allow; the request clears the dock',
    );
    await page.locator(`${room} .th-request .th-request-actions button`).first().click();
    await idle(page);
    await openChief();
    await stateOf(page, fourth, /^(answered|done)$/, 90_000);
    await idle(page);

    // ── A task that failed ────────────────────────────────────────────
    await send(page, w.summary);
    const fifth = await newest(page, seen);
    await stateOf(page, fifth, /^failed$/);
    await idle(page);
    await pic(
      '12-failed',
      'a task that failed: the failure ink, what failed, and Open; no toast and no failed mark on Scout',
      () => cardOf(fifth),
    );

    // ── Answered while the chief itself waits on the person ──────────
    await send(page, w.price);
    const sixth = await newest(page, seen);
    await idle(page);
    await send(page, w.kiosk);
    await page.waitForSelector(`${room} .th-request`, { timeout: 60_000 });
    await stateOf(page, sixth, /^answered$/, 120_000);
    await pic(
      '13-answered-while-chief-waits',
      'Scout’s answer is back while the chief itself waits on the person: the card says Done; the chief’s own request clears the dock, nothing floats over it',
    );
    await page.locator(`${room} .th-request .th-request-actions button`).first().click();
    await stateOf(page, sixth, /^done$/, 90_000);
    await idle(page);

    // ── Not taken: the agent is paused (pausing stays the person's) ──
    await scoutRow().click({ button: 'right' });
    await page.getByRole('menuitem', { name: w.pause, exact: true }).click();
    await openChief();
    await sendAndWait(page, w.sources);
    const seventh = await newest(page, seen);
    await stateOf(page, seventh, /^refused$/);
    await pic(
      '14-not-taken-paused',
      'a task not taken: Scout is paused; the reason once, and Resume Scout',
      () => cardOf(seventh),
    );
    await cardOf(seventh).locator('[data-action="resume-task"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-action="resume-task"]') === null,
    );

    // ── Not taken: the agent is at its plan limit ─────────────────────
    await sendAndWait(page, w.visitors);
    const eighth = await newest(page, seen);
    await stateOf(page, eighth, /^(answered|done)$/, 90_000);
    await idle(page);
    await sendAndWait(page, w.opened);
    const ninth = await newest(page, seen);
    await stateOf(page, ninth, /^refused$/);
    await pic(
      '15-not-taken-limit',
      'a task not taken: Scout is at its plan limit (the stand-in tool’s limit, which the chief shares); the reason with its reset',
      () => cardOf(ninth),
    );

    // ── The settings ─────────────────────────────────────────────────
    await details('team');
    await crop(
      '16-setting-team',
      'the chief’s details, Team: New agents, created by itself (the default) or asked first',
      () => page.locator('[data-section="team"]'),
    );
    await page.evaluate(`window.location.hash = '#/settings/advanced'`);
    await page.locator('#settings-row-advanced-new-agents-per-day').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(600);
    await pic(
      '17-setting-ceilings',
      'Settings › Agents › Chief of staff: the ceilings the engine holds, each unit at its number (New agents | 5 a day, Team size | 12 agents)',
      () => page.locator('#settings-row-agents-team-size'),
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await openChief();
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
    await crop(
      '18-setting-asks-nothing',
      'its permission asks nothing: the choice is not drawn; one line names the level, and Permission leads to it',
      () => page.locator('[data-section="team"]'),
    );
    await closeDetails();

    // ── Remove asks first once the agent has worked ──────────────────
    await openChief();
    const made = page.locator(`${room} [data-made]`);
    for (let tries = 0; tries < 30 && (await made.count()) === 0; tries++) {
      await page.evaluate(() =>
        document.querySelector('.ag-room .th-scroll')?.scrollTo({ top: 0 }),
      );
      await page.waitForTimeout(400);
    }
    await made.locator('[data-action="remove-made"]').click();
    await page.getByRole('dialog').waitFor();
    describe('19-remove-confirm', 'Remove on the card of an agent that has worked asks first');
    for (const each of SIZES) {
      await sized(each);
      await away();
      await settle(page, 400);
      const file = `19-remove-confirm-${each[0]}x${each[1]}-${theme}-${language}.png`;
      await page.screenshot({ path: join(out, file) });
      say(`  ${file}`);
    }
    await sized(SIZES[0]);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await crop(
      '20-tile-and-roster',
      'the end: the chief’s tile summing the team up, and the roster',
      () => page.locator('.ag-roster'),
    );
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
process.exit(failed ? 1 : 0);
