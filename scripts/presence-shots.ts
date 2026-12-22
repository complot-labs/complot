/**
 * The chief of staff speaking first, pictured in the real built app with the
 * demo tool, a stand-in mailbox and two throwaway repositories, all inside
 * `.tmp/`: the greeting of a new day with three things and with none, the
 * return after hours (led to from Code's quiet line), each card's states (a
 * reply prepared for a mail, the question whether a project goes on, one thing
 * the chief can do with its row of marks, a routine another agent suggested)
 * and the setting.
 *
 *   node scripts/presence-shots.ts --out <folder> [--no-build] [--all]
 *
 * Two pictures per scene by default: dark English in a 1280×800 window and
 * light Spanish in a 720×600 one. `--all` adds light English and dark Spanish,
 * every set at 1280, 720 and in a 320 px window. Pictures are
 * `<name>-<theme>-<language>[-<size>].png`, listed with what each proves in index.txt.
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    all: { type: 'boolean', default: false },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

const { agentsStrings } = await import('../src/renderer/features/agents/strings.ts');
const { shellStrings } = await import('../src/renderer/features/shell/strings.ts');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const room = '.ag-room';
const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;

const SETS: readonly { theme: 'dark' | 'light'; language: 'en' | 'es' }[] = values.all
  ? [
      { theme: 'dark', language: 'en' },
      { theme: 'light', language: 'es' },
      { theme: 'light', language: 'en' },
      { theme: 'dark', language: 'es' },
    ]
  : [
      { theme: 'dark', language: 'en' },
      { theme: 'light', language: 'es' },
    ];

const SIZES = {
  1280: { width: 1280, height: 800 },
  720: { width: 720, height: 600 },
  320: { width: 320, height: 720 },
} as const;
type Size = keyof typeof SIZES;

const index = join(OUT, 'index.txt');
writeFileSync(
  index,
  'The chief of staff speaks first: <name>-<theme>-<language>[-<size>].png\n' +
    'Sizes: 1280 = 1280×800 window, 720 = 720×600 window, 320 = a 320 px window. A picture with no size is the card alone, in its set’s window.\n' +
    'Every item of a greeting is drawn from a gathered fact (the facts here: a question an agent asks, a Code thread waiting for an approval, a reply prepared for a mail); the demo tool writes the words.\n\n',
);

/** A throwaway repository with one commit, under the run's own folder. */
function repo(dir: string, name: string): string {
  const root = join(dir, name);
  mkdirSync(join(root, 'src'), { recursive: true });
  const config = join(dir, 'gitconfig');
  writeFileSync(
    config,
    '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n',
  );
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' },
      windowsHide: true,
    });
  git('init', '--quiet', '--initial-branch=main');
  writeFileSync(join(root, 'README.md'), `# ${name}\n`);
  writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
  git('add', '--all');
  git('commit', '--quiet', '-m', 'Initial commit');
  return root;
}

async function resize(app: ElectronApplication, size: Size): Promise<void> {
  await app.evaluate(({ BrowserWindow }, s) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    win.unmaximize();
    win.setMinimumSize(320, 400);
    win.setSize(s.width, s.height);
    win.center();
    win.setAlwaysOnTop(true);
    win.focus();
  }, SIZES[size]);
  await new Promise((done) => setTimeout(done, 500));
}

async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

interface Probe {
  jump(shiftMs: number): Promise<{ decision: string; gatherMs: number }>;
  prepare(reply: {
    app: string;
    to: string;
    subject: string;
    body: string;
    about: string | null;
    source?: string | null;
  }): Promise<{ decision: string; gatherMs: number }>;
}

async function run(theme: 'dark' | 'light', language: 'en' | 'es'): Promise<void> {
  const a = agentsStrings[language];
  const sh = shellStrings[language];
  const es = language === 'es';
  // Each set in its own window: dark English wide, light Spanish narrow (every size with --all).
  const MAIN: Size = theme === 'dark' ? 1280 : 720;
  const sizes: readonly Size[] = values.all ? [1280, 720, 320] : [MAIN];
  const work = mkdtempSync(join(ROOT, '.tmp', 'presence-shots-'));
  const signIns = join(work, 'sign-ins.txt');
  const opened = (): string[] => {
    try {
      return readFileSync(signIns, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    } catch {
      return [];
    }
  };
  const mail: StandIn = await startStandIn({
    name: 'Fastmail stand-in',
    seed: [
      es
        ? {
            from: 'ana@example.com',
            subject: 'Comida el viernes',
            body: '¿Dónde quedamos para comer el viernes?',
          }
        : {
            from: 'ada@example.com',
            subject: 'Lunch on Friday',
            body: 'Where are we meeting for lunch on Friday?',
          },
      // What the chief read: the booking it can quote, and name.
      es
        ? {
            from: 'reservas@casalola.example',
            subject: 'Su mesa del viernes',
            body: 'Mesa para dos el viernes a las 12:30. Casa Lola, calle Mill 12.',
          }
        : {
            from: 'bookings@casalola.example',
            subject: 'Your table on Friday',
            body: 'Table for two on Friday at 12:30. Casa Lola, 12 Mill Street.',
          },
    ],
  });
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
    },
    env: {
      COMPLOT_TEST_PRESENCE: '1',
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
    },
  });
  page.on('pageerror', (error) => {
    failed = true;
    log(`  [page error] ${error.message}`);
  });
  const tag = `${theme}-${language}`;
  // The run works in a wide window (a narrow one covers the conversation with the details
  // panel); each picture is taken in its own size, and the window goes back wide after it.
  const shot = async (name: string, about: string, size?: Size): Promise<void> => {
    // Where the conversation stands is the caller's to set (its newest message, or a greeting).
    if (size !== undefined && size !== 1280) await resize(app, size);
    await settle(page);
    const file = `${name}-${tag}${size === undefined ? '' : `-${size}`}.png`;
    await page.screenshot({ path: join(OUT, file) });
    appendFileSync(index, `${file}  ${about}\n`);
    log(`  ${file}`);
    if (size !== undefined && size !== 1280) await resize(app, 1280);
  };
  const shotOf = async (target: Locator, name: string, about: string): Promise<void> => {
    if (MAIN !== 1280) await resize(app, MAIN);
    // In the middle of the thread: the way back to the latest floats at its foot, clear of the card.
    await target.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await settle(page);
    const file = `${name}-${tag}.png`;
    await target.screenshot({ path: join(OUT, file) });
    appendFileSync(index, `${file}  ${about}\n`);
    log(`  ${file}`);
    if (MAIN !== 1280) await resize(app, 1280);
  };
  const probe = <K extends keyof Probe>(key: K, arg: Parameters<Probe[K]>[0]) =>
    page.evaluate(
      ([k, value]) =>
        (
          (window as unknown as { __complotPresence: Record<string, (v: unknown) => unknown> })
            .__complotPresence[k as string] as (v: unknown) => Promise<{ decision: string }>
        )(value),
      [key, arg] as const,
    );
  const jump = async (ms: number, expected?: string): Promise<void> => {
    const { decision } = await probe('jump', ms);
    log(`  jump ${ms / HOUR} h: ${decision}`);
    if (expected !== undefined && decision !== expected) {
      throw new Error(`expected ${expected}, the chief decided ${decision}`);
    }
  };
  const idle = async (): Promise<void> => {
    // A turn just asked for may not have started yet: give it the moment to.
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 5_000 }).catch(() => undefined);
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
  };
  const details = () => page.locator('[data-control="details"]').click();
  const latest = () =>
    page.evaluate(() => {
      for (const view of document.querySelectorAll('.ag-room .th-scroll')) {
        view.scrollTop = view.scrollHeight;
      }
    });
  // The newest greeting from its top (face and hello), just under the conversation's header.
  const showGreeting = () =>
    page
      .locator(`${room} .ab-agent[data-greeting]`)
      .last()
      .evaluate((element) => {
        const view = element.closest('.th-scroll');
        if (view === null) return;
        view.scrollTop +=
          element.getBoundingClientRect().top - view.getBoundingClientRect().top - 64;
      });
  const openChief = async (): Promise<void> => {
    await page.locator('.ch-tile-hit').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
  };
  const greetings = page.locator(`${room} .ab-agent[data-greeting]`);
  const card = (kind: string): Locator => page.locator(`${room} [data-card="${kind}"]`);
  const away = () => page.mouse.move(4, 400);

  try {
    await resize(app, 1280);
    log(`${theme} ${language}`);

    // ── Day 0: the team, the work, the mailbox ──────────────────────────────
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    await page.locator('[data-form="create-agent"] [data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await idle();
    const chief = ((await page.locator('.ag-head-name').textContent()) ?? '').trim();

    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel(a.fieldName, { exact: true }).fill(es ? 'Redacción' : 'Writer');
    await form
      .getByLabel(a.fieldRole, { exact: true })
      .fill(es ? 'Escribe las entradas del blog' : 'Drafts the blog posts');
    await form.getByLabel(a.fieldInstructions).fill('Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector(`.ag-head-name:has-text("${es ? 'Redacción' : 'Writer'}")`);
    await idle();
    // It asks the person something and waits (its own room; not pictured).
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(
      `call complot-person.ask ${JSON.stringify({
        question: es
          ? '¿Qué tono debe tener la entrada del lanzamiento?'
          : 'Which tone should the launch post take?',
      })}`,
    );
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room} .th-request`, { timeout: 30_000 });

    // A Code thread that waits for an approval.
    const storefront = repo(work, 'storefront');
    await page.getByRole('tab', { name: sh.code }).click();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, storefront);
    await page
      .locator('.code-side')
      .getByRole('button', { name: es ? 'Agregar proyecto' : 'Add project' })
      .first()
      .click();
    await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('Please approve the status check');
    await page.keyboard.press('Enter');
    await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
    const billing = repo(work, 'billing');
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, billing);
    await page
      .locator('.code-side')
      .getByRole('button', { name: es ? 'Agregar proyecto' : 'Add project' })
      .first()
      .click();
    await page.locator('[data-project]', { hasText: 'billing' }).waitFor();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('Explain the retry policy');
    await page.keyboard.press('Enter');
    await page.locator('.th-footer').first().waitFor({ timeout: 60_000 });
    await page.getByRole('tab', { name: sh.agents }).click();

    // The mailbox, connected and switched on for the chief.
    await page.evaluate(`window.location.hash = '#/settings/apps'`);
    const dialog = page.getByRole('dialog');
    await dialog.locator('.ag-cell[data-service="fastmail"]').click();
    const entry = dialog.locator('.ag-page[data-service="fastmail"]');
    const seen = opened().length;
    await entry.locator('[data-action="connect"]').click();
    while (opened().length <= seen) await page.waitForTimeout(200);
    await fetch(await mail.approve(opened().at(-1) as string));
    await entry
      .locator('[data-held="Fastmail"][data-state="connected"]')
      .waitFor({ timeout: 15_000 });
    await entry.getByRole('switch', { name: chief }).click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await openChief();
    await details();
    const apps = page.locator('[data-section="tools"]').getByRole('switch', { name: a.toolApps });
    if (!(await apps.isChecked())) await apps.click();
    await details();

    // The chief prepares a reply to the mail (as its tool would), and the day ends.
    await probe('prepare', {
      app: 'Fastmail',
      to: es ? 'ana@example.com' : 'ada@example.com',
      subject: es ? 'Re: Comida el viernes' : 'Re: Lunch on Friday',
      // Only what the chief read: the booking says where and when; it names the booking.
      body: es
        ? 'Comemos en Casa Lola, calle Mill 12, el viernes a las 12:30.'
        : 'We’re at Casa Lola, 12 Mill Street, on Friday at 12:30.',
      about: es ? 'Ana pregunta dónde comer el viernes' : 'Ada asked where lunch is on Friday',
      source: es ? 'la reserva de Casa Lola' : 'Casa Lola’s booking',
    });
    await card('draft').waitFor();

    // ── Day 1: the greeting with three things ───────────────────────────────
    await jump(DAY, 'greet:first');
    await greetings.first().waitFor({ timeout: 60_000 });
    await idle();
    await card('tip').waitFor({ timeout: 15_000 });
    await away();
    for (const size of sizes) {
      await resize(app, size);
      await showGreeting();
      await shot(
        'greeting-3',
        'the first activity of a new day: the chief’s face in its mood beside a hello, one line on the state of things, then three rows one click away, the most useful first (the question Writer asks, the Code thread that waits for an approval, the reply ready to send); under it one thing it can do today',
        size,
      );
    }
    await resize(app, 1280);
    await shotOf(
      card('tip'),
      'tip-offered',
      'one thing the chief can do, made from the person’s first activity (a briefing at that half hour): a neutral badge, the title, one line, the row of marks (this one current, three dots to come), Schedule it / Not now',
    );
    await shotOf(
      card('draft').first(),
      'draft-ready',
      'a reply prepared for a mail: mail badge, Reply to <who>, what the mail was about, To / Subject / the text in an inset, and under the text one quiet line naming where its fact comes from (the booking the chief read); Edit and Send; nothing is sent until Send is pressed',
    );
    if (values.all) {
      await resize(app, 320);
      await card('draft').first().scrollIntoViewIfNeeded();
      await shot(
        'draft-ready',
        'the reply card in a 320 px window: labels as wide as the longest, values aligned, the two buttons a row each',
        320,
      );
      await resize(app, 1280);
    }

    // The offer accepted becomes the daily briefing routine.
    await card('tip').locator('[data-action="accept"]').click();
    await page.locator(`${room} [data-card="tip"][data-state="accepted"]`).waitFor();
    await shotOf(
      card('tip'),
      'tip-accepted',
      'the offer accepted: Scheduled in one line, no buttons; the daily briefing is now a routine in the chief’s details',
    );

    // The reply edited, then sent through the app.
    const draft = card('draft').first();
    await draft.locator('[data-action="edit"]').click();
    await draft
      .locator('[data-edit="body"]')
      .fill(
        es
          ? 'Comemos en Casa Lola, calle Mill 12, el viernes a las 12:30. Nos vemos allí.'
          : 'We’re at Casa Lola, 12 Mill Street, on Friday at 12:30. See you there.',
      );
    await shotOf(
      draft,
      'draft-editing',
      'the reply being edited in place: To, Subject and the text as fields, Save and Cancel',
    );
    await draft.locator('[data-action="save"]').click();
    await draft.locator('[data-action="send"]').click();
    await page
      .locator(`${room} [data-card="draft"][data-state="sent"]`)
      .waitFor({ timeout: 30_000 });
    await shotOf(
      page.locator(`${room} [data-card="draft"][data-state="sent"]`),
      'draft-sent',
      `the reply sent on the person’s press, through the mailbox’s own tool: one line with a check (Sent at <time> through Fastmail), no buttons; the stand-in mailbox received ${mail.sent.length} message`,
    );

    // ── Back after hours, from Code ─────────────────────────────────────────
    await probe('prepare', {
      app: 'Fastmail',
      to: 'ben@example.com',
      subject: es ? 'Re: Factura de noviembre' : 'Re: November invoice',
      // Ben said it is paid: the reply states nothing new, so it names no source.
      body: es ? 'Gracias por avisar, Ben.' : 'Thanks for letting me know, Ben.',
      about: null,
    });
    await page.getByRole('tab', { name: sh.code }).click();
    await page.locator('[data-section="code"]').waitFor();
    // The person is at work in Code: the thread that waits for their approval is on screen.
    await page.locator('.code-side').getByText('Please approve the status check').first().click();
    await page.locator('.code-main .th-request').first().waitFor();
    await jump(3 * HOUR, 'greet:back');
    const line = page.locator('.ui-toast');
    await line.first().waitFor({ timeout: 60_000 });
    // A line keeps four seconds on screen unless the pointer rests on it, as a person reading it
    // would: it rests on the chief's name, so the line is still there to open after the picture.
    await line.first().locator('.ui-toast-about').hover();
    await shot(
      'code-toast',
      'in Code, at work on a thread, a new greeting is one quiet line (the chief’s name, its first line, Open); nothing else moves',
      MAIN,
    );
    if (values.all) {
      await resize(app, 320);
      await shot(
        'code-toast',
        'in a 320 px window the line folds into the bell beside the presence, as every toast does there',
        320,
      );
      await resize(app, 1280);
    }
    // Opened from the line; were it gone on a slow run, from the title bar, and the log says so.
    if (await line.first().isVisible()) {
      await line.first().getByRole('button').first().click();
    } else {
      log('  the line had gone before Open; the greeting is opened from the title bar');
      await page.locator('.ch-presence').click();
    }
    await page.waitForSelector(`${room} .ab-agent[data-greeting="back"]`);
    await idle();
    await away();
    for (const size of sizes) {
      await resize(app, size);
      await settle(page, 600);
      await shot(
        'greeting-back',
        'the return after hours, opened from Code’s line at the greeting: welcome back after 3 hours, one line, and only what is new (the second reply); what was said this morning is not said again',
        size,
      );
    }
    await resize(app, 1280);

    // The mailbox stops taking the sign-in: the second reply does not go, and says why.
    mail.revoke();
    const second = page.locator(`${room} [data-card="draft"][data-state="ready"]`).first();
    await second.locator('[data-action="send"]').click();
    await page
      .locator(`${room} [data-card="draft"][data-state="failed"]`)
      .waitFor({ timeout: 30_000 });
    await shotOf(
      page.locator(`${room} [data-card="draft"][data-state="failed"]`),
      'draft-failed',
      'a reply that could not be sent because the mailbox sign-in lapsed: said in the screen language in the failure color, Reconnect (opens Settings › Apps) beside Send again',
    );

    // ── Day 2: nothing new ──────────────────────────────────────────────────
    await jump(DAY, 'greet:first');
    await page
      .locator(`${room} .ab-agent[data-greeting="first"]`)
      .nth(1)
      .waitFor({ timeout: 60_000 });
    await idle();
    await away();
    // The conversation must still be the one on screen (a run once found Code there instead).
    if ((await page.locator('#section-code:not([hidden])').count()) > 0) {
      log('  !! Code was on screen after the greeting of day 2; back to the chief');
      failed = true;
      await page.getByRole('tab', { name: sh.agents }).click();
      await openChief();
    }
    for (const size of sizes) {
      await resize(app, size);
      await showGreeting();
      await shot(
        'greeting-none',
        'a new day with nothing new: two lines and no list (what was said before is not listed again)',
        size,
      );
    }
    await resize(app, 1280);
    const tipToday = card('tip').last();
    if ((await tipToday.count()) > 0 && (await tipToday.getAttribute('data-state')) === 'open') {
      await shotOf(
        tipToday,
        'tip-next',
        'the next day’s one thing, the row of marks one further along (the first a mark, the current one outlined)',
      );
      await tipToday.locator('[data-action="later"]').click();
      await page.waitForTimeout(500);
      await shotOf(tipToday, 'tip-dismissed', 'the offer put off: Not now in one line, no buttons');
    }

    // ── The setting ─────────────────────────────────────────────────────────
    await details();
    await page.locator('[data-section="team"]').evaluate((element) => element.scrollIntoView());
    await settle(page);
    await shotOf(
      page.locator('[data-section="team"]'),
      'setting',
      'Speaks first in the chief’s details: When I come back / Once a day / Never, what it means with the ceiling of greetings a day, and the daily one-thing switch',
    );
    if (values.all) {
      await resize(app, 320);
      await page.locator('[data-section="team"]').evaluate((element) => element.scrollIntoView());
      await shot('setting', 'the setting in a 320 px window', 320);
      await resize(app, 1280);
    }
    await details();

    // ── Days later: a project left aside, two days running ──────────────────
    await jump(3 * DAY);
    await idle();
    const going = card('stillGoing').last();
    await going.waitFor({ timeout: 15_000 });
    await shotOf(
      going,
      'stillgoing-offered',
      'still going on with a project untouched for days: folder badge, the question, untouched for N days · threads open, Open it / Not now',
    );
    await going.locator('[data-action="later"]').click();
    await page.locator(`${room} [data-card="stillGoing"][data-state="later"]`).waitFor();
    await shotOf(
      page.locator(`${room} [data-card="stillGoing"][data-state="later"]`),
      'stillgoing-dismissed',
      'Not now, remembered: asked again in 3 weeks, in one line, no buttons',
    );
    await jump(DAY);
    await idle();
    const other = page.locator(`${room} [data-card="stillGoing"][data-state="open"]`);
    await other.waitFor({ timeout: 15_000 });
    await other.locator('[data-action="accept"]').click();
    await page.locator('[data-section="code"]').waitFor();
    await shot(
      'stillgoing-opened',
      'Open it leads straight to the project’s latest thread in Code',
      MAIN,
    );
    await page.getByRole('tab', { name: sh.agents }).click();
    await openChief();
    await latest();
    await shotOf(
      page.locator(`${room} [data-card="stillGoing"][data-state="accepted"]`),
      'stillgoing-accepted',
      'the question answered with Open it: Opened, in one line, no buttons',
    );

    // ── A routine Writer suggested, brought under the next greeting ─────────
    const writer = es ? 'Redacción' : 'Writer';
    await page.locator('.ag-row', { hasText: writer }).locator('.ag-row-hit').click();
    await page.waitForSelector(`.ag-head-name:has-text("${writer}")`);
    await idle();
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(
      `call complot-routines.suggest_routine ${JSON.stringify({
        name: es ? 'Exportación nocturna' : 'Nightly export',
        prompt: es
          ? 'Comprobar que llegó la exportación de anoche y decir qué falta.'
          : 'Check that last night’s export arrived and say what is missing.',
        schedule: { kind: 'daily', time: '07:00' },
      })}`,
    );
    await page.keyboard.press('Enter');
    await page.locator(`${room} [data-proposal]`).waitFor({ timeout: 30_000 });
    await idle();
    await openChief();
    await jump(DAY, 'greet:first');
    const offered = card('offer').last();
    await offered.waitFor({ timeout: 60_000 });
    await idle();
    await shotOf(
      offered,
      'offer-offered',
      'a routine another agent suggested, brought under the day’s greeting: its name, when it runs and who suggested it, what it will be told each time, Set it up / Not now',
    );
    await offered.locator('[data-action="accept"]').click();
    const made = page.locator(`${room} [data-card="offer"][data-state="accepted"]`);
    await made.waitFor({ timeout: 15_000 });
    await shotOf(
      made,
      'offer-accepted',
      'Set it up accepted the suggestion itself: Set up, in one line with a check, no buttons; the routine is the suggesting agent’s',
    );
  } finally {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    await mail.close();
    removeDir(work);
  }
}

for (const set of SETS) {
  await run(set.theme, set.language);
}
log(`Pictures in ${OUT}`);
if (failed) process.exit(1);
