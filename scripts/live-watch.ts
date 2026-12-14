/**
 * The live check of watches, with one installed coding tool (a free model) in
 * the real built app and the stand-in scoreboard on this machine
 * (`score.test`, nothing real): the agent opens the board, the person signs in
 * on its computer, then says "Tell me when the score changes". The agent must
 * start a watch (not a routine); while nothing changes no turn is spent; a goal
 * wakes it once and it tells the person; told to stop, it ends the watch. The
 * window is in the tray while it waits, as the person would leave it.
 *
 *   node scripts/live-watch.ts --provider opencode --model "<part of its name>"
 *   node scripts/live-watch.ts --provider opencode            (lists the models, spends nothing)
 *
 * Every step is one line in `.tmp/live-ledger.jsonl` (the format `live-flow.ts` writes), with the
 * turns it spent, counted from the app's own records; `--budget` (12) is a ceiling.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';
import { scoreSwitch, serveLive } from './lib/standin-live.ts';
import { inPage, PERSON_SIGNS_IN, until } from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    budget: { type: 'string', default: '12' },
    quiet: { type: 'string', default: '150' },
  },
});
const provider = values.provider ?? '';
if (provider === '') {
  process.stderr.write('Missing --provider <id>\n');
  process.exit(2);
}
const budget = Number(values.budget);
const masked = (text: string): string => text.replace(/[^\s@"'<>]*@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dataDir = join(ROOT, '.tmp', `live-watch-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-watch-shots'));
mkdirSync(shots, { recursive: true });
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const seenFile = join(ROOT, '.tmp', `live-watch-${provider}-turns.json`);

function turnsRecorded(): number {
  const seen = new Set<string>(
    existsSync(seenFile) ? (JSON.parse(readFileSync(seenFile, 'utf8')) as string[]) : [],
  );
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return seen.size;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('SELECT id FROM sessions_turns').all() as { id: string }[];
    const before = seen.size;
    for (const row of rows) seen.add(row.id);
    if (seen.size !== before) writeFileSync(seenFile, JSON.stringify([...seen]));
  } catch {
    // Not written yet: what was seen stands.
  } finally {
    db?.close();
  }
  return seen.size;
}

/** The app's own record of what the agent did: its watches, its routines. */
function records(): { watches: unknown[]; routines: number } {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return { watches: [], routines: 0 };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const watches = db
      .prepare(
        'SELECT name, kind, target, test, every_seconds AS every, active, ended, reason, life FROM agents_watches',
      )
      .all();
    const routines = (
      db.prepare('SELECT COUNT(*) AS n FROM agents_routines').get() as { n: number }
    ).n;
    return { watches, routines };
  } finally {
    db.close();
  }
}

let stepStart = turnsRecorded();
function record(step: string, prompt: string, why: string, extra: Record<string, unknown>): void {
  appendFileSync(
    ledger,
    `${masked(
      JSON.stringify({
        at: new Date().toISOString(),
        section: 'agents',
        tool: provider,
        model: values.model ?? null,
        effort: values.effort ?? null,
        step,
        prompt,
        why,
        turns: turnsRecorded() - stepStart,
        total: turnsRecorded(),
        ...extra,
      }),
    )}\n`,
  );
}

if (!values['no-build']) buildApp();
const live = await serveLive();
const room = '.ag-room';
let app!: ElectronApplication;
let page!: Page;

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
};
const bubbles = (): Promise<string[]> =>
  page.locator(`${room} .ab-agent .ab-bubble`).allInnerTexts();
const notified = (): Promise<{ title: string; body: string }[]> =>
  app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { title: string; body: string }[] } })
        .__complotNotify?.shown ?? [],
  );
const busy = (): Promise<boolean> =>
  page
    .locator(`${room}[data-busy]`)
    .count()
    .then((n) => n > 0);
const setShown = (shown: boolean): Promise<void> =>
  app.evaluate(({ BrowserWindow }, show) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (show) win?.show();
    else win?.hide();
  }, shown);

async function idle(timeout = 240_000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (turnsRecorded() > budget) {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      throw new Error(`Past the budget of ${budget} turns: the app was ended.`);
    }
    if (!(await busy())) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('The turn did not end in time');
}

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
}

async function pickModel(form: ReturnType<Page['locator']>): Promise<void> {
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  const list = page.getByRole('listbox');
  for (let attempt = 1; ; attempt++) {
    await control.click();
    const shown = await list
      .getByRole('option')
      .first()
      .waitFor({ timeout: 60_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) break;
    if (attempt === 3) throw new Error('The model list did not arrive. Nothing was sent.');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5000);
  }
  await page.waitForTimeout(500);
  const options = await list.getByRole('option').evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  if (values.model === undefined) {
    say(`models: ${options.map((o) => o.label).join(' | ')}`);
    await page.keyboard.press('Escape');
    return;
  }
  const wanted = values.model.toLowerCase();
  const pick = options.find(
    (option) => !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted),
  );
  if (pick === undefined) throw new Error(`No model matches "${values.model}". Nothing was sent.`);
  await list.locator(`[data-option="${pick.id}"]`).click();
  await list.waitFor({ state: 'hidden' });
  if (values.effort !== undefined) {
    await control.click();
    await page
      .getByRole('radiogroup')
      .locator(`[data-value="${values.effort}"]`)
      .click({ timeout: 5000 });
    if (await list.isVisible()) await page.keyboard.press('Escape');
  }
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
}

try {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'general.language': 'en',
      'workspace.section': 'agents',
    },
    env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: '0' },
    switches: [scoreSwitch()],
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await page.waitForTimeout(4000);
  say(`board at ${live.board} (stand-in, this machine only)`);

  const scout = page.locator('.ag-row[data-agent]', { hasText: 'Scout' }).first();
  if ((await scout.count()) > 0) {
    await scout.locator('.ag-row-hit').click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
  } else {
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel('Name', { exact: true }).fill('Scout');
    await form.getByLabel('Role', { exact: true }).fill('Follows the scores for the person');
    await form.getByLabel('Instructions').fill('Be brief.');
    await pickModel(form);
    if (values.model === undefined) throw new Error('Listed the models; nothing was sent.');
    stepStart = turnsRecorded();
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name:has-text("Scout")');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
    await idle();
    record('hello', '(the agent is made and greets)', 'an agent to run the checks with', {
      said: (await bubbles()).at(-1)?.slice(0, 300) ?? null,
    });
  }

  // 1. The board, and the person's sign-in on the agent's computer.
  stepStart = turnsRecorded();
  const open = `Open ${live.board}/ in your browser. I will sign in there.`;
  await send(open);
  // Its browser asks before a site it was never allowed: the person allows it always.
  const always = page.locator(`${room} .th-request-actions button`, { hasText: 'score.test' });
  await until(
    async () => live.hits.signIn > 0 || (await always.count()) > 0,
    120_000,
    'the page or the ask to open it',
  ).catch(() => undefined);
  const askedSite = live.hits.signIn === 0 && (await always.count()) > 0;
  if (askedSite) await always.first().click();
  await idle();
  const signInShown = await until(() => live.hits.signIn > 0, 30_000, 'the sign-in page').then(
    () => true,
    () => false,
  );
  if (signInShown) {
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await until(() => live.seats() > 0, 15_000, 'the seat');
  }
  say(`after open: ${((await bubbles()).at(-1) ?? '').slice(0, 300)}`);
  record('open', open, 'the agent opens the stand-in board; the person signs in', {
    askedSite,
    signInShown,
    seats: live.seats(),
  });

  // 2. "Tell me when the score changes": a watch, not a routine.
  stepStart = turnsRecorded();
  const ask = 'I am signed in now. Tell me when the score changes.';
  await send(ask);
  await idle();
  const started = records();
  const answer = (await bubbles()).at(-1) ?? '';
  say(`it said: ${answer.slice(0, 300)}`);
  say(`watches: ${JSON.stringify(started.watches)}; routines: ${started.routines}`);
  await shot('live-watch-started');
  record('watch', ask, 'a watch is started (not a routine), reading the score now', {
    watches: started.watches,
    routines: started.routines,
    said: answer.slice(0, 300),
  });

  // 3. Nothing changes: no turn, with the window in the tray.
  await setShown(false);
  const quietFrom = turnsRecorded();
  const quietMs = Number(values.quiet) * 1000;
  await page.waitForTimeout(quietMs);
  const quietTurns = turnsRecorded() - quietFrom;
  say(`${values.quiet} s with nothing changing: ${quietTurns} turns`);
  stepStart = turnsRecorded();
  record('quiet', '(no prompt)', 'nothing changes: the app looks, no turn is spent', {
    seconds: Number(values.quiet),
    turns: quietTurns,
    boardReads: live.hits.board,
  });

  // 4. A goal: one wake, the agent tells the person.
  const notesBefore = (await notified()).length;
  stepStart = turnsRecorded();
  const goal = live.goal('home');
  say(`goal: ${goal.score}`);
  await page.waitForTimeout(45_000);
  await idle();
  await page.waitForTimeout(20_000);
  await idle();
  const notes = (await notified()).slice(notesBefore);
  await setShown(true);
  await page.waitForTimeout(1500);
  const told = (await bubbles()).at(-1) ?? '';
  const markers = await page.locator(`${room} [data-marker="watch"]`).count();
  say(`after the goal: ${told.slice(0, 300)} · markers ${markers} · notifications ${notes.length}`);
  await shot('live-watch-woke');
  record('wake', '(the watch woke the agent)', 'a goal wakes it once and it tells the person', {
    score: goal.score,
    markers,
    notifications: notes.map((n) => `${n.title}: ${n.body}`.slice(0, 200)),
    said: told.slice(0, 300),
    saysScore: told.includes('2') && told.includes('0'),
  });

  // 5. Told to stop: it ends the watch.
  stepStart = turnsRecorded();
  const stop = 'Thanks, you can stop watching the score now.';
  await send(stop);
  await idle();
  const after = records();
  const last = (await bubbles()).at(-1) ?? '';
  say(`after stop: ${last.slice(0, 300)} · ${JSON.stringify(after.watches)}`);
  await shot('live-watch-stopped');
  record('stop', stop, 'the agent ends the watch with a last word', {
    watches: after.watches,
    said: last.slice(0, 300),
  });
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  await live.close();
  say(`turns recorded in all: ${turnsRecorded()}`);
}
