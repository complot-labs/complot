/**
 * The chief of staff's interface in the real, built app, with a screenshot of
 * each thing a person judges it by: the first run that leads with the chief,
 * the roster with it on top, its presence in the title bar in both sections,
 * a task handed over seen from both conversations, the cards it offers (a
 * routine, an agent, a team with ticks; open, accepted, dismissed), the
 * briefing, a check-in, the list of what waits, a room with three agents, the
 * computer's wallpaper at several hours, and a narrow window. Both themes;
 * the demo tool; throwaway data in `.tmp/`.
 *
 *   node scripts/chief-shots.ts --out <folder> [--no-build] [--theme dark|light] [--until <step>] [--language en|es]
 *
 * In Spanish the pictures are named `<name>-<theme>-es.png`.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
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
    until: { type: 'string' },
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
/** The few words the script finds controls by, in the app's language. */
const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'What should it do?',
    replaceChief: 'Replace with another agent…',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: '¿Qué debe hacer?',
    replaceChief: 'Sustituir por otro agente…',
  },
}[language];

/** The steps, in order; `--until <step>` stops after one. */
const STEPS = [
  'first',
  'team',
  'presence',
  'delegation',
  'proposals',
  'attention',
  'briefing',
  'room',
  'wall',
  'narrow',
] as const;
type Step = (typeof STEPS)[number];
const last = (values.until ?? 'narrow') as Step;
if (!STEPS.includes(last)) {
  process.stderr.write(`--until takes one of: ${STEPS.join(', ')}\n`);
  process.exit(2);
}
const reaches = (step: Step): boolean => STEPS.indexOf(step) <= STEPS.indexOf(last);

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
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

const room = '.ag-room';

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

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

/** Creates a specialist through the dialog and waits for its first turn. */
async function create(
  page: Page,
  name: string,
  role: string,
  body: string,
  color: string,
): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel(WORDS.name, { exact: true }).fill(name);
  await form.getByLabel(WORDS.role, { exact: true }).fill(role);
  await form.getByLabel(WORDS.instructions).fill(`You are ${name}: ${role}. Be brief.`);
  await form.locator(`button[data-body="${body}"]`).click();
  await form.locator(`button[data-color="${color}"]`).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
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

const openChief = async (page: Page): Promise<void> => {
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await latest(page);
};

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  const work = mkdtempSync(join(ROOT, '.tmp', 'chief-shots-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'appearance.theme': theme,
      'workspace.section': 'agents',
      'general.language': language,
    },
  });
  const suffix = language === 'es' ? `${theme}-es` : theme;
  const file = (name: string): string => join(out, `${name}-${suffix}.png`);
  const shot = async (name: string, part?: Locator): Promise<void> => {
    await settle(page);
    if (part === undefined) await page.screenshot({ path: file(name) });
    else await part.screenshot({ path: file(name) });
    say(`  ${name}-${suffix}.png`);
  };
  page.on('console', (message) => {
    if (message.type() === 'error') say(`  [console] ${message.text()}`);
  });
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  // The pointer rests away from everything: a character under it looks back.
  const away = (): Promise<void> => page.mouse.move(1400, 880);
  try {
    say(theme);
    await resize(app, 1440, 900);

    // ── First run: the chief greets ─────────────────────────────────────
    await page.waitForSelector('.ag-starts[data-ready]');
    await away();
    await shot('first-run');
    await page.locator('[data-action="create-chief"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await away();
    await shot('create-chief');
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);
    await away();
    await shot('chief-alone');
    if (!reaches('team')) continue;

    // ── The team, and the chief on top of it ────────────────────────────
    await create(page, 'Research', 'Finds and checks sources', 'kite', 'blue');
    await create(page, 'Writer', 'Drafts and edits', 'cloud', 'green');
    await create(page, 'Clerk', 'Files the paperwork', 'tile', 'pink');
    await openChief(page);
    await away();
    await shot('roster-window');
    await shot('roster', page.locator('.ag-roster'));
    await page.locator('.ch-tile').click({ button: 'right' });
    await page.getByRole('menuitem').first().waitFor();
    await shot('chief-menu');
    await page.getByRole('menuitem', { name: WORDS.replaceChief }).click();
    await page.locator('[data-list="lead"]').waitFor();
    await away();
    await shot('replace-chief');
    await page.keyboard.press('Escape');
    if (!reaches('presence')) continue;

    // ── In the title bar, in both sections ──────────────────────────────
    const bar = page.locator('.shell-titlebar');
    await shot('titlebar-agents', bar);
    await page.locator('[data-presence]').hover();
    await page.waitForTimeout(900);
    await shot('titlebar-agents-hover', page.locator('.shell-titlebar'));
    await page.screenshot({ path: file('presence-hover-agents') });
    await away();
    await page.keyboard.press('Control+1');
    await page
      .waitForSelector('html[data-section="code"], .code-main, [data-section="code"]', {
        timeout: 5000,
      })
      .catch(() => undefined);
    await settle(page);
    await shot('titlebar-code', bar);
    await page.locator('[data-presence]').hover();
    await page.waitForTimeout(900);
    await page.screenshot({ path: file('presence-hover-code') });
    say(`  presence-hover-code-${suffix}.png`);
    await page.locator('[data-presence]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await away();
    if (!reaches('delegation')) continue;

    // ── A task handed over, from both conversations ─────────────────────
    await sendAndWait(
      page,
      call('complot-agents.assign', {
        agent: 'Research',
        task: 'Find the three sources for the launch note',
      }),
    );
    await page.waitForSelector('[data-delegation][data-state="replied"]', { timeout: 60_000 });
    await idle(page);
    await away();
    await shot('delegation-chief');
    await page.locator('[data-delegation] .ch-deleg-chip').first().click();
    await page.waitForSelector('.ag-head-name:has-text("Research")');
    await settle(page, 900);
    await away();
    await shot('delegation-specialist');
    await page.locator('[data-delegation] .ch-deleg-chip').first().click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await settle(page, 400);
    await shot('delegation-back');
    // One at work, one that fails: the tile's line, the event's state, and the check-in.
    await send(
      page,
      call('complot-agents.assign', { agent: 'Writer', task: 'slow summary of the week' }),
    );
    await page.waitForSelector('[data-delegation][data-state="working"]', { timeout: 30_000 });
    await latest(page);
    await away();
    await shot('delegation-working');
    await shot('roster-working', page.locator('.ag-roster'));
    await page.waitForSelector('[data-delegation][data-state="working"]', {
      state: 'detached',
      timeout: 90_000,
    });
    await idle(page);
    await sendAndWait(
      page,
      call('complot-agents.assign', { agent: 'Clerk', task: 'fail on purpose' }),
    );
    await page.waitForSelector('[data-delegation][data-state="failed"]', { timeout: 60_000 });
    await idle(page);
    await latest(page);
    await away();
    await shot('delegation-failed');
    // A specialist that stops by itself while the person is elsewhere: the chief checks in.
    await sendAndWait(
      page,
      call('complot-agents.send_message', { to: 'Clerk', text: 'fail on purpose' }),
    );
    await page.waitForSelector('[data-check-in]', { timeout: 60_000 });
    await idle(page);
    await away();
    await shot('check-in');
    if (!reaches('proposals')) continue;

    // ── What it offers: a routine, an agent, a team ─────────────────────
    const offers = [
      call('complot-routines.suggest_routine', {
        name: 'Morning inbox',
        prompt: 'Check the inbox and tell me what needs me.',
        schedule: { kind: 'daily', time: '09:00' },
      }),
      call('complot-agents.propose_agent', {
        name: 'Editor',
        role: 'Tightens every draft',
        instructions: 'Edit for clarity and brevity. Keep the voice of the author.',
      }),
      call('complot-agents.propose_team', {
        members: [
          { name: 'Planner', role: 'Breaks work into steps', instructions: 'Plan the work.' },
          { name: 'Builder', role: 'Writes the code', instructions: 'Build what was planned.' },
          { name: 'Tester', role: 'Checks every change', instructions: 'Test what was built.' },
        ],
      }),
    ].join('\n');
    await sendAndWait(page, offers);
    await page.waitForSelector('[data-proposal][data-kind="team"]');
    await away();
    await shot('proposals-open');
    const team = page.locator('[data-proposal][data-kind="team"][data-state="open"]').last();
    await team.locator('[data-member="2"] .ui-check, [data-member="2"] label').first().click();
    await away();
    await shot('proposal-team-ticked', team);
    await team.locator('[data-action="accept"]').click();
    await page
      .locator('[data-proposal][data-kind="routine"][data-state="open"] [data-action="accept"]')
      .click();
    await page
      .locator('[data-proposal][data-kind="agent"][data-state="open"] [data-action="accept"]')
      .click();
    await page.waitForSelector('[data-proposal][data-state="open"]', { state: 'detached' });
    await openChief(page);
    await away();
    await shot('proposals-accepted');
    await sendAndWait(page, offers);
    await page.waitForSelector('[data-proposal][data-kind="team"][data-state="open"]');
    for (const kind of ['routine', 'agent', 'team']) {
      await page
        .locator(`[data-proposal][data-kind="${kind}"][data-state="open"] [data-action="dismiss"]`)
        .click();
    }
    await page.waitForSelector('[data-proposal][data-state="open"]', { state: 'detached' });
    await away();
    await shot('proposals-dismissed');
    if (!reaches('attention')) continue;

    // ── What waits for the person ───────────────────────────────────────
    await page.locator('.ag-row', { hasText: 'Research' }).first().click();
    await page.waitForSelector('.ag-head-name:has-text("Research")');
    await sendAndWait(
      page,
      `${call('complot-person.ask', {
        question: 'Which of the three sources should lead the note?',
        options: ['The survey', 'The interview'],
      })} within 300`,
    );
    await openChief(page);
    await sendAndWait(
      page,
      call('complot-agents.propose_agent', {
        name: 'Archivist',
        role: 'Keeps the records in order',
        instructions: 'File and label everything.',
      }),
    );
    await page.waitForSelector('[data-action="attention"]');
    await away();
    await shot('roster-needs-you', page.locator('.ag-roster'));
    await page.locator('[data-action="attention"]').click();
    await page.locator('[data-list="attention"]').waitFor();
    await away();
    await shot('attention');
    await page.locator('[data-list="attention"] .ch-jump').first().click();
    await settle(page, 900);
    await shot('attention-jump');
    await openChief(page);
    if (!reaches('briefing')) continue;

    // ── The briefing ────────────────────────────────────────────────────
    await page.locator('[data-action="brief-now"]').click();
    await page.waitForSelector('[data-briefing]', { timeout: 30_000 });
    await page
      .waitForSelector('[data-briefing][data-state="done"], [data-briefing][data-state="failed"]', {
        timeout: 90_000,
      })
      .catch(() => undefined);
    await idle(page);
    await away();
    await shot('briefing');
    await page.locator('[data-action="brief-now"]').click();
    await settle(page, 2500);
    await idle(page);
    await away();
    await shot('briefing-again');
    if (!reaches('room')) continue;

    // ── A room with three agents ────────────────────────────────────────
    await page.locator('[data-action="new-room"]').click();
    const roomForm = page.locator('[data-form="room"]');
    await roomForm.waitFor();
    await roomForm.locator('input').first().fill('Launch');
    await away();
    await shot('room-dialog');
    await roomForm.locator('[data-action="save-room"]').click();
    await page.waitForSelector('.rm-room');
    await away();
    await shot('room-empty');
    const post = async (text: string): Promise<void> => {
      await page.locator('.rm-room .composer-editor').click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
      await settle(page, 600);
    };
    const quiet = (): Promise<unknown> =>
      page.waitForSelector('.rm-room[data-busy]', { state: 'detached', timeout: 120_000 });
    // "slow" makes the demo tool take its time: who is answering is on screen long enough to see.
    await post('Good morning. A slow walk through where the launch note stands?');
    await page.waitForSelector('.rm-room[data-busy]', { timeout: 20_000 }).catch(() => undefined);
    await away();
    await shot('room-answering');
    await quiet();
    await page.locator('.rm-room .composer-editor').click();
    await page.keyboard.insertText('@');
    await page.waitForSelector('.composer-trigger-name');
    await away();
    await shot('room-mention-menu');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
    await post('@Writer can you draft the opening line?');
    await quiet();
    await post('@everyone one line each on what you need from me');
    await quiet();
    await page.locator('.rm-said').first().hover();
    await page.locator('.rm-said').first().locator('[data-action="reply"]').click();
    await page.waitForSelector('[data-replying]');
    await away();
    await shot('room-replying');
    await post('Thanks. Say that again in five words.');
    await quiet();
    await post('@Research approve');
    await page.waitForSelector('.rm-notice[data-notice="request"]', { timeout: 60_000 });
    await away();
    await shot('room');
    await shot('room-thread', page.locator('.rm-room'));
    await page.locator('.rm-notice [data-action="open-own"]').first().click();
    await page.waitForSelector('.ag-head-name:has-text("Research")');
    await settle(page, 900);
    await away();
    await shot('room-request-own');
    await shot('roster-rooms', page.locator('.ag-roster'));
    if (!reaches('wall')) continue;

    // ── The computer at rest, through the day ───────────────────────────
    // A specialist's browser is on and has no page yet (the chief's is off until asked for).
    await page.locator('.ag-row[data-agent]:has-text("Writer") .ag-row-hit').first().click();
    await page.waitForSelector('.ag-head-name:has-text("Writer")');
    await page.locator('[data-control="computer"]').click();
    await page.waitForSelector('.ag-wall svg');
    for (const hour of [7, 13, 19, 23]) {
      await page.clock.setFixedTime(new Date(2026, 5, 15, hour, 30));
      await page.locator('[data-control="details"]').click();
      await page.locator('[data-control="computer"]').click();
      await page.waitForSelector('.ag-wall svg');
      await away();
      await shot(`wallpaper-${String(hour).padStart(2, '0')}h`, page.locator('.ag-screen'));
      if (hour === 7 || hour === 23)
        await shot(`wallpaper-window-${String(hour).padStart(2, '0')}h`);
    }
    await page.locator('[data-control="computer"]').click();
    if (!reaches('narrow')) continue;

    // ── Narrow ──────────────────────────────────────────────────────────
    await resize(app, 480, 800);
    await settle(page, 900);
    await shot('narrow-chief');
    await page.locator('.shell-titlebar button').first().click();
    await settle(page, 700);
    await shot('narrow-roster');
    await page.locator('.rm-row .ag-row-hit').first().click();
    await settle(page, 900);
    await shot('narrow-room');
  } finally {
    // Agents may still be at work: leave without the "agents are working" question.
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(work);
  }
}
say(`Screenshots in ${out}`);
