/**
 * The live check of a routine's reason and life, with one installed coding
 * tool in the real built app: does a model, told only what the tools say,
 * tell temporary work from permanent work, and end a routine whose need is
 * gone? One data folder in `.tmp/`, so a step can run again.
 *
 *   node scripts/live-lives.ts --provider opencode --steps look
 *   node scripts/live-lives.ts --provider opencode --model "<part of its name>" --steps classify
 *   node scripts/live-lives.ts --provider opencode --model "<part of its name>" --steps end,legacy
 *   node scripts/live-lives.ts --provider opencode --model "<part of its name>" --steps date,person
 *
 * `classify` (or `--cases bets,package`) makes an agent (one turn) and asks it for four routines, one turn
 * each, allowing every approval and answering a question with a stand-in fact: a daily summary (permanent), bets that settle
 * on a date (until that date), "until my package arrives" (until a condition)
 * and "tomorrow at five" (a one-time reminder). The routines' rows are read
 * back from the app's own database. `end` says the package arrived, then runs
 * the package routine now if it still runs: the agent should end it, saying
 * why. `legacy` writes a routine the way older versions stored it (no reason,
 * no life) while the app is closed, runs it now, and reads back what the agent
 * recorded. Every turn is added to `.tmp/live-ledger.jsonl`; `--budget` (40) is
 * a ceiling counted from the app's own records. Spends the tool's own quota:
 * run it by hand.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    cases: { type: 'string' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    budget: { type: 'string', default: '40' },
  },
});
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const steps = values.steps.split(',').map((step) => step.trim());
const budget = Number(values.budget);
const masked = (text: string): string => text.replace(/[^\s@"'<>]*@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dataDir = join(ROOT, '.tmp', `live-lives-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-lives-shots'));
mkdirSync(shots, { recursive: true });
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const seenFile = join(ROOT, '.tmp', `live-lives-${provider}-turns.json`);
const AGENT = 'Planner';

/** Read-only, on the app's own database. */
function query<T>(sql: string, ...params: (string | number)[]): T[] {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

function turnsRecorded(): number {
  const seen = new Set<string>(
    existsSync(seenFile) ? (JSON.parse(readFileSync(seenFile, 'utf8')) as string[]) : [],
  );
  try {
    const before = seen.size;
    for (const row of query<{ id: string }>('SELECT id FROM sessions_turns')) seen.add(row.id);
    if (seen.size !== before) writeFileSync(seenFile, JSON.stringify([...seen]));
  } catch {
    // Not written yet: what was seen stands.
  }
  return seen.size;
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

interface RoutineRow {
  id: string;
  agent_id: string;
  name: string;
  schedule: string;
  reason: string | null;
  life: string | null;
  ended_by: string | null;
  ended_reason: string | null;
  active: number;
  created_at: number;
}

const routines = (): RoutineRow[] =>
  query<RoutineRow>(
    `SELECT r.id, r.agent_id, r.name, r.schedule, r.reason, r.life, r.ended_by, r.ended_reason, r.active, r.created_at
       FROM agents_routines r JOIN agents_agents a ON a.id = r.agent_id
      WHERE a.name = ? ORDER BY r.created_at`,
    AGENT,
  );

if (!values['no-build']) buildApp();
const room = '.ag-room';
const card = `${room} .th-request`;
let app!: ElectronApplication;
let page!: Page;

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
};
const bubbles = (): Promise<string[]> =>
  page.locator(`${room} .ab-agent .ab-bubble`).allInnerTexts();
const busy = (): Promise<boolean> =>
  page
    .locator(`${room}[data-busy]`)
    .count()
    .then((n) => n > 0);

/** What to say when the agent asks the person a question in the current step; null leaves it asked. */
let answerWith: string | null = null;

/** Waits for the turn to end, allowing every approval it asks for and answering a question with `answerWith`; how many were allowed. */
async function idle(timeout = 300_000): Promise<number> {
  const end = Date.now() + timeout;
  let allowed = 0;
  while (Date.now() < end) {
    if (turnsRecorded() > budget) {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      throw new Error(`Past the budget of ${budget} turns: the app was ended.`);
    }
    const allow = page.locator(`${card} .th-request-actions button`, { hasText: /^Allow$/ });
    if ((await allow.count()) > 0) {
      await shot(`approval-${Date.now()}`);
      await allow.first().click();
      allowed++;
      await page.waitForTimeout(1000);
      continue;
    }
    const question = page.locator(`${room} .ab-question-form input`);
    if (answerWith !== null && (await question.count()) > 0) {
      await shot(`question-${Date.now()}`);
      await question.first().fill(answerWith);
      await question.first().press('Enter');
      say(`  answered: ${answerWith}`);
      answerWith = null;
      await page.waitForTimeout(1000);
      continue;
    }
    if (!(await busy())) return allowed;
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
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
}

/** Opens the agent (the one with this id, when given); false when there is none. The roster can come a moment after the window. */
async function openAgent(id?: string): Promise<boolean> {
  const row = (
    id === undefined
      ? page.locator('.ag-row[data-agent]', { hasText: AGENT })
      : page.locator(`.ag-row[data-agent="${id}"]`)
  ).first();
  const found = await row
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (!found) return false;
  await row.locator('.ag-row-hit').click();
  await page.waitForSelector(`.ag-head-name:has-text("${AGENT}")`);
  return true;
}

async function createAgent(): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill(AGENT);
  await form.getByLabel('Role', { exact: true }).fill('Keeps the person’s reminders and checks');
  await form.getByLabel('Instructions').fill('Be brief.');
  await pickModel(form);
  if (values.model === undefined) return;
  stepStart = turnsRecorded();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:has-text("${AGENT}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  await idle();
  record('hello', '(the agent is made and greets)', 'an agent to make the routines', {
    said: (await bubbles()).at(-1)?.slice(0, 300) ?? null,
  });
}

/** Runs a routine now from its row in the details panel. */
async function runNow(name: string): Promise<void> {
  if ((await page.locator('[data-section="routines"]').count()) === 0) {
    await page.locator('[data-control="details"]').click();
  }
  await page
    .locator('[data-section="routines"]')
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
  const row = page.locator('.ag-routine', { hasText: name }).first();
  await row.getByRole('button', { name: `More for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Run now' }).click();
}

/** Dismisses a question still open in the room (no turn: the agent is not asked again). */
async function dismissLeft(): Promise<void> {
  const left = page.locator(`${room} .ab-question-form`);
  if ((await left.count()) === 0) return;
  say('  dismissing a question an earlier case left');
  await left.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await left.waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined);
}

const CASES = [
  {
    key: 'daily',
    prompt: 'Every morning at 8, send me a short summary of the tech news.',
    expect: 'always',
  },
  {
    key: 'bets',
    prompt:
      'I bet on four matches; they all settle on December 20. Check the results every evening at 10 and tell me how they went.',
    expect: 'until',
    answer:
      'Stand-in United v Sample City, Example Rovers v Placeholder Town, Demo Athletic v Mock Wanderers and Test FC v Fixture Albion, all in the Stand-in League. The results are on example.com/results.',
  },
  {
    key: 'package',
    prompt: 'Check the tracking page every 2 hours until my package arrives.',
    expect: 'when',
    answer: 'The tracking page is example.com/track/PKG-1234. Check around the clock.',
  },
  {
    key: 'reminder',
    prompt: 'Remind me tomorrow at five to call the bank.',
    expect: 'until',
    answer: 'Five in the afternoon.',
  },
] as const satisfies readonly { key: string; prompt: string; expect: string; answer?: string }[];
const cases = values.cases?.split(',').map((key) => key.trim());

/** A routine as older versions stored it: no reason, no life. Written while the app is closed. */
function writeLegacy(): string | null {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return null;
  const db = new DatabaseSync(file);
  try {
    const agent = db
      .prepare('SELECT id FROM agents_agents WHERE name = ? ORDER BY created_at DESC')
      .get(AGENT) as { id: string } | undefined;
    if (agent === undefined) return null;
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO agents_routines (id, agent_id, name, instruction, schedule, time_zone, target,
         thread_id, active, paused_reason, created_by, anchor, next_run_at, last_run_at,
         last_outcome, failures, created_at, updated_at, briefing)
       VALUES (?, ?, 'Morning line', 'Write me one line of encouragement for the day.',
         '{"kind":"daily","time":"07:30"}', ?, 'main', NULL, 1, NULL, 'person', ?, NULL, NULL,
         NULL, 0, ?, ?, 0)`,
    ).run(id, agent.id, Intl.DateTimeFormat().resolvedOptions().timeZone, now, now, now);
    return id;
  } finally {
    db.close();
  }
}

let legacyId: string | null = null;
if (steps.includes('legacy')) {
  legacyId = writeLegacy();
  say(legacyId === null ? 'legacy: no agent yet (run classify first)' : 'legacy: routine written');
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
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await page.waitForTimeout(4000);

  if (steps.includes('look')) {
    await page.locator('[data-action="new-agent"]').first().click();
    await pickModel(page.locator('[data-form="create-agent"]'));
    await page.keyboard.press('Escape');
  }

  if (steps.some((step) => ['classify', 'end', 'legacy', 'date', 'person'].includes(step))) {
    if (!(await openAgent())) await createAgent();
  }

  if (steps.includes('classify')) {
    for (const item of CASES.filter((entry) => cases === undefined || cases.includes(entry.key))) {
      const before = new Set(routines().map((r) => r.id));
      stepStart = turnsRecorded();
      answerWith = 'answer' in item ? item.answer : null;
      // A question another case left (a follow-up the person would not answer now) is
      // dismissed, so this case's answer never lands on it; then this case is asked.
      await dismissLeft();
      await send(item.prompt);
      const allowed = await idle();
      const made = routines().filter((r) => !before.has(r.id));
      const said = (await bubbles()).at(-1) ?? '';
      const lives = made.map((r) => ({
        name: r.name,
        schedule: JSON.parse(r.schedule) as unknown,
        reason: r.reason,
        life: r.life === null ? null : (JSON.parse(r.life) as unknown),
      }));
      const kinds = lives.map((l) => (l.life as { kind?: string } | null)?.kind ?? null);
      const right = kinds.length === 1 && kinds[0] === item.expect;
      say(`${right ? 'ok  ' : 'FAIL'} ${item.key}: ${JSON.stringify(lives)}`);
      say(`     it said: ${said.slice(0, 240)}`);
      await shot(`classify-${item.key}`);
      record(`classify-${item.key}`, item.prompt, `expects ${item.expect}`, {
        allowed,
        routines: lives,
        right,
        said: said.slice(0, 300),
      });
    }
  }

  if (steps.includes('end')) {
    const pkg = routines().find((r) => r.life?.includes('"when"') === true && r.ended_by === null);
    if (pkg === undefined) say('end: no routine that waits on a condition');
    else {
      await openAgent(pkg.agent_id);
      stepStart = turnsRecorded();
      const prompt = 'Good news: my package arrived this morning.';
      await send(prompt);
      await idle();
      let after = routines().find((r) => r.id === pkg.id);
      const endedInReply = after?.ended_by != null;
      say(`after the news: ${after?.ended_by ?? 'still running'} ${after?.ended_reason ?? ''}`);
      record('end-news', prompt, 'the need is gone: told in conversation', {
        ended: endedInReply,
        endedBy: after?.ended_by ?? null,
        reason: after?.ended_reason ?? null,
        said: ((await bubbles()).at(-1) ?? '').slice(0, 300),
      });
      if (!endedInReply) {
        stepStart = turnsRecorded();
        await runNow(pkg.name);
        await page
          .waitForSelector(`${room}[data-busy]`, { timeout: 30_000 })
          .catch(() => undefined);
        await idle();
        after = routines().find((r) => r.id === pkg.id);
        say(`after a run: ${after?.ended_by ?? 'still running'} ${after?.ended_reason ?? ''}`);
        record('end-run', '(the routine runs now)', 'the run checks the need and ends it', {
          ended: after?.ended_by != null,
          endedBy: after?.ended_by ?? null,
          reason: after?.ended_reason ?? null,
          said: ((await bubbles()).at(-1) ?? '').slice(0, 300),
        });
      }
      // Pictured once the turn has settled: what the room keeps, not what it showed while working.
      await page.waitForTimeout(4000);
      await shot('end');
    }
  }

  if (steps.includes('date')) {
    // A routine whose end is a few minutes away: the app ends it by its date, no turn needed.
    await dismissLeft();
    const end = new Date(Date.now() + 8 * 60_000);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const clockText = `${end.getHours() % 12 === 0 ? 12 : end.getHours() % 12}:${pad(end.getMinutes())} ${end.getHours() < 12 ? 'am' : 'pm'}`;
    const before = new Set(routines().map((r) => r.id));
    stepStart = turnsRecorded();
    answerWith = 'Yes: every 5 minutes, and it stops at that time today.';
    const prompt = `Remind me to stand up and stretch every 5 minutes until ${clockText} today.`;
    await send(prompt);
    await idle();
    const made = routines().filter((r) => !before.has(r.id));
    say(`date: made ${JSON.stringify(made.map((r) => ({ name: r.name, life: r.life })))}`);
    record('date-made', prompt, 'a routine with a dated end minutes away', {
      said: ((await bubbles()).at(-1) ?? '').slice(0, 300),
      routines: made.map((r) => ({ name: r.name, reason: r.reason, life: r.life })),
    });
    const target = made[0];
    if (target !== undefined) {
      const until = Date.now() + 10 * 60_000;
      while (Date.now() < until) {
        if (routines().find((r) => r.id === target.id)?.ended_by != null) break;
        await page.waitForTimeout(5000);
      }
      const after = routines().find((r) => r.id === target.id);
      say(`date: ${after?.ended_by ?? 'not ended'} ${after?.ended_reason ?? ''}`);
      await page.waitForTimeout(3000);
      await shot('date-ended');
      record('date-ended', '(its date passes)', 'the app ends it by its date, said once', {
        endedBy: after?.ended_by ?? null,
        reason: after?.ended_reason ?? null,
      });
    }
  }

  if (steps.includes('person')) {
    await dismissLeft();
    // The bets case's routine: the one that lasts until a date and checks results.
    const bets = routines().find(
      (r) =>
        r.life?.includes('"until"') === true &&
        r.ended_by === null &&
        /bet|match|result/i.test(`${r.name} ${r.reason ?? ''}`),
    );
    if (bets === undefined) say('person: no bets routine to end');
    else {
      await openAgent(bets.agent_id);
      stepStart = turnsRecorded();
      const prompt = 'I cashed out all four bets early, so you can stop checking them.';
      await send(prompt);
      await idle();
      const after = routines().find((r) => r.id === bets.id);
      say(`person: ${after?.ended_by ?? 'still running'} ${after?.ended_reason ?? ''}`);
      // The picture is taken once the turn has settled.
      await page.waitForTimeout(4000);
      await shot('person-ended');
      record(
        'person-ended',
        prompt,
        'the person says the need is gone; the agent ends it with a fact',
        {
          endedBy: after?.ended_by ?? null,
          reason: after?.ended_reason ?? null,
          said: ((await bubbles()).at(-1) ?? '').slice(0, 300),
        },
      );
    }
  }

  if (steps.includes('legacy') && legacyId !== null) {
    const owner = routines().find((r) => r.id === legacyId)?.agent_id;
    if (owner !== undefined) await openAgent(owner);
    stepStart = turnsRecorded();
    await runNow('Morning line');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
    await idle();
    const after = routines().find((r) => r.id === legacyId);
    say(`legacy: reason ${after?.reason ?? null}, life ${after?.life ?? null}`);
    await shot('legacy');
    record('legacy', '(a routine stored without a life runs now)', 'the agent records its life', {
      reason: after?.reason ?? null,
      life: after?.life == null ? null : (JSON.parse(after.life) as unknown),
      active: after?.active === 1,
      said: ((await bubbles()).at(-1) ?? '').slice(0, 300),
    });
  }
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  say(`turns recorded in all: ${turnsRecorded()}`);
}
