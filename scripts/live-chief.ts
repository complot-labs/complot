/**
 * The live check of the chief of staff leading a team, with one installed
 * coding tool in the real built app: the person asks the chief to make a
 * researcher, have it find something on a stand-in page served from the OS
 * temp folder on 127.0.0.1, then ask it for one more detail and report. The
 * script plays the person: it allows what a careful person would (one at a
 * time, never "always"), and otherwise only watches. One data folder in
 * `.tmp/`, a repository of its own so the tool never reads this one's
 * instructions; a step can run again on it.
 *
 *   node scripts/live-chief.ts --provider opencode --steps look
 *   node scripts/live-chief.ts --provider opencode --model "<part of its name>" --steps chief,team
 *
 * Every real turn is one line of `.tmp/live-ledger.jsonl`; turns are counted
 * from the app's own records, per agent; `--budget` (40) is a ceiling: the app
 * is ended once a turn past it begins. Spends the tool's own quota: run it by
 * hand.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { openRuns } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    'no-build': { type: 'boolean', default: false },
    budget: { type: 'string', default: '40' },
    /** Another data folder (under `.tmp/`), to try a wording again from the start. */
    data: { type: 'string' },
    /** The person's words to the chief, in place of the usual ones (`{url}` is the page). */
    prompt: { type: 'string' },
    minutes: { type: 'string', default: '20' },
  },
});
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const steps = values.steps.split(',').map((step) => step.trim());
const budget = Number.parseInt(values.budget, 10);
const masked = (text: string): string => text.replace(/[^\s@"'<>]*@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dataDir = resolve(values.data ?? join(ROOT, '.tmp', `live-chief-${provider}`));
if (!dataDir.startsWith(join(ROOT, '.tmp'))) {
  process.stderr.write('The data folder stays under .tmp/\n');
  process.exit(2);
}
mkdirSync(dataDir, { recursive: true });
// A repository of its own: the tool reads the instructions it finds up to the repository's
// root, and this one's are written for whoever builds Complot, not for the agents in it.
if (!existsSync(join(dataDir, '.git'))) execFileSync('git', ['init', '-q', dataDir]);
const shots = join(ROOT, '.tmp', 'live-chief-shots');
mkdirSync(shots, { recursive: true });
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');

// ── The stand-in page ──────────────────────────────────────────────────────
const siteDir = join(tmpdir(), 'complot-live-chief', 'site');
mkdirSync(siteDir, { recursive: true });
const pageFile = join(siteDir, 'index.html');
writeFileSync(
  pageFile,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbor Lantern Museum</title></head>
<body><h1>Harbor Lantern Museum</h1>
<p>Old lighthouse lenses, ship lanterns and the harbor's logbooks.</p>
<h2>Opening hours</h2><p>Tuesday to Sunday, 10:00 to 17:30. Closed on Mondays.</p>
<h2>Tickets</h2><p>Adults 12 coins. Children under 12 enter free.</p>
<h2>Where</h2><p>4 Quay Lane, by the north pier.</p>
<h2>Guided tours</h2><p>Saturdays at 11:00, 45 minutes, in the lens room.</p>
</body></html>`,
);
const server = createServer((request, response) => {
  if (request.url !== '/' && request.url !== '/index.html') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(readFileSync(pageFile));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const prompt = (
  values.prompt ??
  'Make me a researcher and have it find the opening hours of the Harbor Lantern Museum on {url}, then ask it for one more detail and tell me.'
).replace('{url}', siteUrl);

// ── What the app recorded ──────────────────────────────────────────────────
interface TurnRow {
  readonly id: string;
  readonly agent: string;
  readonly status: string;
  readonly model: string | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

function turnsRecorded(): TurnRow[] {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return db
      .prepare(
        `SELECT t.id AS id, COALESCE(a.name, th.scope_kind) AS agent, t.status AS status,
                t.model AS model, t.started_at AS startedAt, t.ended_at AS endedAt
           FROM sessions_turns t
           JOIN sessions_threads th ON th.id = t.thread_id
           LEFT JOIN agents_agents a ON a.id = th.scope_id
          ORDER BY t.started_at`,
      )
      .all() as unknown as TurnRow[];
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/** The tools each agent called, in order, with what it passed (cut short): for the report. */
function callsRecorded(): { agent: string; tool: string; input: string }[] {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db
      .prepare(
        `SELECT COALESCE(a.name, th.scope_kind) AS agent, i.data AS data
           FROM sessions_items i
           JOIN sessions_threads th ON th.id = i.thread_id
           LEFT JOIN agents_agents a ON a.id = th.scope_id
          WHERE i.kind = 'tool'
          ORDER BY i.rowid`,
      )
      .all() as { agent: string; data: string }[];
    return rows.map((row) => {
      const item = JSON.parse(row.data) as { tool?: Record<string, unknown> };
      const tool = item.tool ?? {};
      const name = String(tool.name ?? '?');
      const input = `${String(tool.title ?? '')} ${JSON.stringify(tool.detail ?? null)}`.slice(
        0,
        260,
      );
      return { agent: row.agent, tool: name, input };
    });
  } catch (error) {
    say(`  (the calls could not be read: ${(error as Error).message})`);
    return [];
  } finally {
    db?.close();
  }
}

const ledgered = new Set<string>(
  existsSync(`${dataDir}.ledgered.json`)
    ? (JSON.parse(readFileSync(`${dataDir}.ledgered.json`, 'utf8')) as string[])
    : [],
);

/** One ledger line per real turn the app recorded, written once each. */
function ledgerTurns(step: string, why: string): void {
  for (const turn of turnsRecorded()) {
    if (ledgered.has(turn.id)) continue;
    appendFileSync(
      ledger,
      `${masked(
        JSON.stringify({
          at: new Date().toISOString(),
          section: 'agents',
          tool: provider,
          model: values.model ?? null,
          level: null,
          turns: 1,
          step,
          prompt: step === 'team' ? prompt.replace(siteUrl, '<stand-in page>') : `(${step})`,
          why,
          agent: turn.agent,
          status: turn.status,
          seconds:
            turn.endedAt === null ? null : Math.round((turn.endedAt - turn.startedAt) / 1000),
        }),
      )}\n`,
    );
    ledgered.add(turn.id);
  }
  writeFileSync(`${dataDir}.ledgered.json`, JSON.stringify([...ledgered]));
}

// ── The app ────────────────────────────────────────────────────────────────
if (!values['no-build']) buildApp();
let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';

async function start(): Promise<void> {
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
    win?.setSize(1440, 900);
    win?.center();
  });
  await page
    .locator('.ag-row[data-agent], [data-meet], .ch-tile[data-chief]')
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);
  await page.waitForTimeout(3000);
}

let shotCount = 0;
const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(600);
  shotCount += 1;
  const file = `${String(shotCount).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: join(shots, file) });
  say(`  shot ${file}`);
};

async function pickModel(form: ReturnType<Page['locator']>): Promise<void> {
  await openRuns(form);
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  const list = page.getByRole('listbox');
  await control.click();
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const options = await list.getByRole('option').evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  if (values.model === undefined) {
    say(`models: ${options.map((option) => option.label).join(' | ')}`);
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

const chiefTile = () => page.locator('.ch-tile[data-chief]');
const openChief = async (): Promise<void> => {
  await page.locator('.ch-tile-hit').click();
  await page.locator('.ag-head-name .ch-mark').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(500);
};

/** Allows a request on screen with the narrowest choice that lets it run. */
async function allowOnScreen(where: string): Promise<boolean> {
  const card = page.locator(`${room} .th-request`).last();
  const buttons = card.locator('.th-request-actions button:enabled');
  if (
    (await buttons.count()) === 0 ||
    !(await buttons
      .first()
      .isVisible()
      .catch(() => false))
  ) {
    return false;
  }
  const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const choices = (await buttons.allTextContents()).map((label) => label.trim());
  say(`  ${where} asks: ${text.slice(0, 200)} [${choices.join(' | ')}]`);
  await shot(`${where.toLowerCase()}-asks`);
  const wide = /(always|session|all|don.t ask|every)/i;
  const pick =
    choices.find(
      (choice) => /^(allow|yes|approve|accept|run|open)\b/i.test(choice) && !wide.test(choice),
    ) ?? choices.find((choice) => /^(allow|yes|approve|accept|run|open)\b/i.test(choice));
  if (pick === undefined) {
    say(`  no choice allows it: ${choices.join(' | ')}`);
    return false;
  }
  await buttons.filter({ hasText: pick }).first().click();
  say(`  allowed with "${pick}"`);
  await page.waitForTimeout(800);
  return true;
}

// ── Steps ──────────────────────────────────────────────────────────────────
async function look(): Promise<void> {
  await page.locator('[data-action="create-chief"]').click();
  await pickModel(page.locator('[data-form="create-agent"]'));
  await page.keyboard.press('Escape');
}

async function chief(): Promise<void> {
  if ((await chiefTile().count()) > 0) {
    say('the chief is already there');
    return;
  }
  await page.locator('[data-action="create-chief"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await pickModel(form);
  await form.locator('[data-action="create"]').click();
  await chiefTile().waitFor({ timeout: 30_000 });
  await openChief();
  const end = Date.now() + 240_000;
  while (Date.now() < end) {
    await allowOnScreen('Chief');
    if ((await page.locator(`${room}[data-busy]`).count()) === 0) break;
    await page.waitForTimeout(1000);
  }
  await shot('chief');
  ledgerTurns('chief', 'the chief is made and greets');
}

async function team(): Promise<void> {
  await openChief();
  say(`the person: ${prompt.replace(siteUrl, '<stand-in page>')}`);
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(prompt);
  await page.keyboard.press('Enter');
  const seen = new Map<string, Set<string>>();
  const end = Date.now() + Number(values.minutes) * 60_000;
  let quietSince = 0;
  let over = false;
  while (Date.now() < end) {
    const turns = turnsRecorded();
    if (turns.length > budget) {
      say(`BUDGET: ${turns.length} turns recorded, past ${budget}: the app is ended`);
      over = true;
      break;
    }
    // The person answers what waits for them, in the conversation where it waits.
    await allowOnScreen('Chief');
    const waiting = page.locator('.ag-row[data-agent][data-state="waiting"]');
    if ((await waiting.count()) > 0) {
      const name = ((await waiting.first().locator('.ag-row-name').textContent()) ?? '').trim();
      await waiting.first().click();
      await page.waitForTimeout(1200);
      if (!(await allowOnScreen(name || 'Agent'))) {
        await shot(`${name || 'agent'}-waits`);
        say(`  ${name} waits on something the script does not allow`);
      }
      await openChief();
    }
    // What the chief's conversation shows of the team.
    const cards = await page
      .locator(`${room} [data-delegation][data-side="from"]`)
      .evaluateAll((items) =>
        items.map((item) => ({
          id: item.getAttribute('data-delegation') ?? '',
          state: item.getAttribute('data-state') ?? '',
        })),
      );
    for (const entry of cards) {
      const states = seen.get(entry.id) ?? new Set<string>();
      if (!states.has(entry.state)) say(`  card ${entry.id.slice(0, 8)}: ${entry.state}`);
      states.add(entry.state);
      seen.set(entry.id, states);
    }
    const busy =
      (await page.locator(`${room}[data-busy]`).count()) > 0 ||
      (await page.locator('.ag-row[data-agent][data-state="working"]').count()) > 0 ||
      cards.some((entry) => ['sent', 'working', 'waiting', 'answered'].includes(entry.state));
    if (busy) quietSince = 0;
    else if (quietSince === 0) quietSince = Date.now();
    else if (Date.now() - quietSince > 25_000) break;
    await page.waitForTimeout(1500);
  }
  await shot('chief-end');
  const made = await page.locator(`${room} [data-made]`).allInnerTexts();
  const news = await page.locator(`${room} [data-news]`).allInnerTexts();
  const said = await page.locator(`${room} .ab-agent .ab-bubble`).allInnerTexts();
  say(`made: ${JSON.stringify(made)}`);
  say(`news: ${JSON.stringify(news)}`);
  say(`cards: ${JSON.stringify([...seen].map(([id, states]) => [id.slice(0, 8), [...states]]))}`);
  say(`the chief said last: ${JSON.stringify(said.at(-1) ?? '').slice(0, 600)}`);
  const turns = turnsRecorded();
  const perAgent = new Map<string, number>();
  for (const turn of turns) perAgent.set(turn.agent, (perAgent.get(turn.agent) ?? 0) + 1);
  say(`turns per agent: ${JSON.stringify(Object.fromEntries(perAgent))}`);
  for (const entry of callsRecorded()) say(`  ${entry.agent} called ${entry.tool} ${entry.input}`);
  for (const row of await page.locator('.ag-row[data-agent]').all()) {
    await row.click();
    await page.waitForTimeout(1200);
    await shot(`agent-${((await row.locator('.ag-row-name').textContent()) ?? '').trim()}`);
  }
  ledgerTurns(
    'team',
    over
      ? 'the chief makes a researcher (stopped at the budget)'
      : 'the chief makes a researcher, hands it the task, follows it up and reports',
  );
}

await start();
try {
  for (const step of steps) {
    say(`── ${step}`);
    if (step === 'look') await look();
    else if (step === 'chief') await chief();
    else if (step === 'team') await team();
    else throw new Error(`No step ${step}`);
  }
} catch (error) {
  say(`FAILED: ${(error as Error).message}`);
  await shot('failed').catch(() => undefined);
  process.exitCode = 1;
} finally {
  ledgerTurns(steps.at(-1) ?? 'run', 'turns recorded before the app closed');
  await app.close().catch(() => undefined);
  server.close();
}
