/**
 * The live check of the Agents section with one installed coding tool, in the
 * real built app, step by step on one data folder so a step can run again
 * after a fix without spending the ones before it. The page the agent opens is
 * served from a throwaway folder under the OS temp folder, on 127.0.0.1.
 *
 *   node scripts/live-agents.ts --provider <id> --steps look
 *   node scripts/live-agents.ts --provider <id> --model "<part of its name>" [--effort <value>]
 *                               --steps hello,remember,browser,routine
 *   node scripts/live-agents.ts --provider <id> --model "<part of its name>" --steps chief,specialist,message,delegate
 *   node scripts/live-agents.ts --provider demo --steps hello,remember,browser,routine
 *
 * Each step is one turn: `hello` (the agent is made and greets), `remember`
 * (the memory tool), `browser` (its browser opens a local page and reads the
 * title; the person takes it over and hands it back), `routine` (a routine
 * run now, with its notification). Every turn is added to
 * `.tmp/live-ledger.jsonl`. Spends the tool's own quota: run it by hand.
 *
 * The whole walk, in order: `chief`, `specialist`, `second` (Scout), `delegate`, `memory`
 * (no turn), `message`, `room`, `fail` (a failed turn and its Retry, with a question),
 * `brief`, `scheduled` (a routine that fires by itself and uses its browser), `pause`,
 * `late` (a room question answered late), `transfer` (export, delete, import), `deleteAsk` (the delete dialog for Research, which
 * would take a room of two with it; cancelled) and `tour` (pictures only). `reading` (after
 * `hello`): a routine every minute reads a stand-in orders page five times; the page changes
 * once, between the third and the fourth run, and the conversation is pictured. Turns are counted from
 * the app's own records in the data folder; `--budget` (15) is a ceiling: a step that could
 * pass it does not start, and the app is ended if a turn past it begins.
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
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    /** A data folder of its own, when another run already uses the default one. */
    data: { type: 'string' },
    /** The number the delegation asks to remember: another one when a run is repeated on its data folder. */
    fact: { type: 'string', default: '7' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    /**
     * The most turns this data folder may hold, counted from what the app recorded: a step
     * that could pass it does not start, and the app is ended if a turn past it begins.
     */
    budget: { type: 'string', default: '15' },
  },
});
const theme = values.theme === 'light' ? 'light' : 'dark';
const language = values.language === 'es' ? 'es' : 'en';
const budget = Number.parseInt(values.budget, 10);
if (!/^[0-9]+$/.test(values.fact)) {
  process.stderr.write('Give --fact <number>\n');
  process.exit(2);
}
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const dry = provider === 'demo';
const steps = values.steps.split(',').map((step) => step.trim());
/** Nothing that looks like an address reaches the output. */
const masked = (text: string): string => text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);
let failed = false;
const check = (what: string, ok: boolean): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

/**
 * A real tool's agents work in a folder under the data folder: kept inside this
 * repository, they would take its instructions as theirs (recorded: a new chief
 * greeted as an engineer of this codebase) and could edit it. The OS temp folder.
 */
const dataDir = values.data
  ? resolve(values.data)
  : dry
    ? join(ROOT, '.tmp', `live-agents-${provider}`)
    : join(tmpdir(), `complot-live-agents-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'agents', provider));
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
mkdirSync(shots, { recursive: true });

/**
 * Turns the app recorded in the data folder: every run of a tool on one message, whoever
 * started it. Kept beside the folder too, since deleting an agent deletes its turns.
 */
const seenFile = `${dataDir}.turns.json`;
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
/** The most turns a step may start, for the budget's check before it. */
const COST: Readonly<Record<string, number>> = {
  hello: 1,
  remember: 1,
  browser: 1,
  routine: 1,
  chief: 1,
  specialist: 1,
  second: 1,
  delegate: 3,
  message: 2,
  room: 2,
  fail: 2,
  answer: 1,
  brief: 1,
  scheduled: 1,
  late: 2,
  reading: 5,
};
let stepStart = 0;

// The page the agent is asked about, from a folder of its own.
const siteDir = join(tmpdir(), 'complot-live', 'site');
mkdirSync(siteDir, { recursive: true });
const TITLE = 'Harbor Lantern Notes';
const pageFile = join(siteDir, 'index.html');
writeFileSync(
  pageFile,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${TITLE}</title></head><body><h1>Tide table</h1><p>High water at 06:40.</p></body></html>`,
);
/** The stand-in orders page of the `reading` step: it changes once, when the step says so. */
let ordersNews = false;
const ordersPage = (): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Open orders</title></head><body><h1>Open orders</h1><ul><li>Lamp: waiting</li><li>Chairs: ${ordersNews ? 'SHIPPED' : 'waiting'}</li><li>Rug: waiting</li></ul></body></html>`;
const server = createServer((request, response) => {
  if (request.url === '/orders') {
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(ordersPage());
    return;
  }
  if (request.url !== '/' && request.url !== '/index.html') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(readFileSync(pageFile));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';
const row = () => page.locator('.ag-row').first();

async function start(): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
    },
    env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: dry ? '1' : '0' },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
  });
  // The section reopens what was on screen last, a moment after it is drawn: a click
  // before that is undone by it (recorded: a message meant for Scout went to a room).
  await page
    .locator('.ag-row[data-agent], [data-meet]')
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);
  await page.waitForTimeout(4000);
}

const shot = async (name: string): Promise<void> => {
  // Past the 500 ms a line of activity lingers after its turn ends.
  await page.waitForTimeout(800);
  // No address is ever pictured: every one on the page is written over first.
  await page.evaluate(() => {
    const address = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue ?? '';
      if (text.search(address) >= 0) node.nodeValue = text.replace(address, '•••@•••');
    }
    for (const field of document.querySelectorAll<HTMLInputElement>('input, textarea')) {
      if (field.value.search(address) >= 0) field.value = field.value.replace(address, '•••@•••');
    }
  });
  const file = `${name}-${theme}-${language}.png`;
  await page.screenshot({ path: join(shots, file) });
  say(`  shot ${file}`);
};

function record(step: string, prompt: string, why: string, extra: Record<string, unknown>): void {
  if (dry) return;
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
        // What the app recorded since the step began, and in the data folder in all.
        turns: turnsRecorded() - stepStart,
        total: turnsRecorded(),
        ...extra,
      }),
    )}\n`,
  );
}

const bubbles = (): Promise<string[]> => page.locator('.ab-agent .ab-bubble').allInnerTexts();

/**
 * Waits for the turn to end. Requests are answered with the narrowest choice that lets
 * the call run when `allow` is set, and stop the step otherwise. Samples the roster row.
 */
async function settle(
  allow: boolean,
  stateOf: () => Promise<string | null> = () => row().getAttribute('data-state'),
): Promise<{ states: string[]; requests: string[] }> {
  const states = new Set<string>();
  const requests: string[] = [];
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const state = await stateOf().catch(() => null);
    if (state !== null) states.add(state);
    const card = page.locator(`${room} .th-request`).last();
    const buttons = card.locator('.th-request-actions button:enabled');
    if ((await buttons.count()) > 0 && (await buttons.first().isVisible())) {
      const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
      const choices = (await buttons.allTextContents()).map((label) => label.trim());
      requests.push(`${text} [${choices.join(' | ')}]`);
      say(`  the agent asks: ${text} [${choices.join(' | ')}]`);
      await shot(`${current}-request`);
      if (!allow) throw new Error('stopped at a request (by design)');
      const wide = /(always|session|all|don.t ask|every)/i;
      const pick =
        choices.find(
          (choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice) && !wide.test(choice),
        ) ?? choices.find((choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice));
      if (pick === undefined) throw new Error('no choice that allows the call');
      await buttons.filter({ hasText: pick }).first().click();
      await page.waitForTimeout(800);
      continue;
    }
    if ((await page.locator(`${room}[data-busy]`).count()) === 0) break;
    await page.waitForTimeout(300);
  }
  const state = await stateOf().catch(() => null);
  if (state !== null) states.add(state);
  return { states: [...states], requests };
}

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function details(section: string): Promise<void> {
  if ((await page.locator(`[data-section="${section}"]`).count()) === 0) {
    await page.locator('[data-control="details"]').click();
  }
  await page
    .locator(`[data-section="${section}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

let current = '';

async function look(): Promise<void> {
  // The first run leads with the chief of staff; after it, a new agent.
  const chiefFirst = page.locator('[data-action="create-chief"]');
  await page.waitForTimeout(3000);
  if (await chiefFirst.isVisible().catch(() => false)) await chiefFirst.click();
  else await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  await control.click();
  const list = page.getByRole('listbox');
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  const models = await list.getByRole('option').allTextContents();
  say(`models: ${models.map((text) => text.trim()).join(' | ')}`);
  const levels = page.getByRole('radiogroup').getByRole('radio');
  const offered = await levels.evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-value') ?? ''),
  );
  say(`efforts: ${offered.join(' | ') || 'none'}`);
  await shot('00-models');
  await page.keyboard.press('Escape');
  if (values.model !== undefined) {
    // The levels the chosen model offers, read before anything is sent.
    await pickModel(form);
    await control.click();
    const its = await page
      .getByRole('radiogroup')
      .getByRole('radio')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-value') ?? ''));
    say(`its efforts: ${its.join(' | ') || 'none'}`);
    await shot('00-model-chosen');
    await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Escape');
}

/** The model (and effort) of the form, by part of its name; nothing is sent without one. */
async function pickModel(form: ReturnType<Page['locator']>): Promise<void> {
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  if (values.model === undefined) {
    if (!dry) throw new Error('Give --model for a step that sends. Nothing was sent.');
    return;
  }
  const list = page.getByRole('listbox');
  await control.click();
  // The tool's own list arrives a moment after the menu opens.
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const options = await list.getByRole('option').evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  const wanted = values.model.toLowerCase();
  const pick = options.find(
    (option) => !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted),
  );
  if (pick === undefined)
    throw new Error(
      `No model matches "${values.model}" in ${JSON.stringify(options).slice(0, 600)}. Nothing was sent.`,
    );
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

const chiefTile = () => page.locator('.ch-tile[data-chief]');

/** An agent's conversation, when there is one by that name. */
async function openAgent(name: string): Promise<void> {
  const agent = page.locator('.ag-row[data-agent]', { hasText: name }).first();
  if ((await agent.count()) === 0) return;
  await agent.locator('.ag-row-hit').click();
  const head = page.locator('.ag-room:not(.rm-room) .ag-head-name', { hasText: name });
  await head.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1000);
  if ((await head.count()) === 0) throw new Error(`${name}'s conversation did not stay on screen`);
}

/** The specialist's conversation, when there is one. */
const openResearch = (): Promise<void> => openAgent('Research');

/**
 * Text written for the model that must never be drawn as an agent's words: the
 * app's own instructions to the chief, tool names, call syntax, ids.
 */
const LEAKS: readonly RegExp[] = [
  /\(delegation [0-9a-f-]{8,}/i,
  /answer arrives as your next message/i,
  /\bcomplot-[a-z]+\b/,
  /\bcall [a-z-]+\.[a-z_]+/i,
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  /"(agent|task|delegationId|toolCallId)"\s*:/,
  // Recorded with a real tool: the wrapper of a message one agent sends another.
  /\(another agent here\) sends you this/i,
  /final message in this turn is passed back/i,
];

/** Everything the person reads as the agents' words, each checked against `LEAKS`. */
async function leakCheck(where: string): Promise<void> {
  const places: Record<string, string[]> = {
    // Every bubble: a message from another agent is drawn as that agent's words.
    bubbles: await page.locator('.ab-bubble').allInnerTexts(),
    roster: await page.locator('.ag-row-preview, .ch-tile-team').allInnerTexts(),
    toasts: await page.locator('.ui-toast').allInnerTexts(),
    notifications: (
      await app.evaluate(
        () =>
          (globalThis as { __complotNotify?: { shown: { title: string; body: string }[] } })
            .__complotNotify?.shown ?? [],
      )
    ).map((shown) => `${shown.title}: ${shown.body}`),
  };
  for (const [place, texts] of Object.entries(places)) {
    for (const text of texts) {
      const hit = LEAKS.find((pattern) => pattern.test(text));
      say(`  ${where} ${place}: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
      check(`${where}: no text for the model in the ${place}`, hit === undefined);
    }
  }
}

/** The first run leads with the chief of staff: made from its own dialog. One turn. */
async function chief(): Promise<void> {
  await page.locator('[data-meet]').waitFor({ timeout: 60_000 });
  await shot('10-first-run');
  await page.locator('[data-action="create-chief"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await pickModel(form);
  await shot('10-create-chief');
  await form.locator('[data-action="create"]').click();
  await chiefTile().waitFor({ timeout: 30_000 });
  const outcome = await settle(false, () => chiefTile().getAttribute('data-state'));
  const said = await bubbles();
  say(`the chief: ${JSON.stringify(said)} · states: ${outcome.states.join(', ')}`);
  record('chief', '(the chief’s first turn)', 'the chief is made and greets', {
    answer: said.join(' / ').slice(0, 200),
    states: outcome.states,
  });
  check('the chief greeted', said.length > 0);
  await leakCheck('chief made');
  await shot('10-chief');
}

/** An agent's roster row, by its name. */
const rowOf = (name: string) =>
  page.locator('.ag-row[data-agent]', { has: page.locator('.ag-row-name', { hasText: name }) });

/** A specialist below the chief. One turn. */
async function specialist(
  name = 'Research',
  role = 'Finds and checks facts',
  picture = '11-specialist',
): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await pickModel(form);
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Role').fill(role);
  await form.getByLabel('Instructions').fill('Answer in one short sentence.');
  await form.locator('[data-action="create"]').click();
  await rowOf(name).first().waitFor({ timeout: 30_000 });
  const outcome = await settle(false, () => rowOf(name).first().getAttribute('data-state'));
  const said = await bubbles();
  say(`${name}: ${JSON.stringify(said)} · states: ${outcome.states.join(', ')}`);
  record(current, '(its first turn)', `a specialist (${name}) joins below the chief`, {
    answer: said.join(' / ').slice(0, 200),
    states: outcome.states,
  });
  check(`${name} greeted`, said.length > 0);
  check('the roster showed it working', outcome.states.includes('working'));
  await leakCheck(`${name} made`);
  await shot(picture);
}

/**
 * The chief passes the specialist a plain message, not a task: no delegation card on
 * either side, and the specialist sees "From <chief>" with only what was said. Up to
 * three turns: the chief's, the specialist's reply, the chief's answer.
 */
async function message(): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.locator('.ag-head-name .ch-mark').waitFor({ timeout: 15_000 });
  const chiefName = ((await page.locator('.ag-head-name').first().textContent()) ?? '').trim();
  const cards = page.locator(`${room} [data-delegation]`);
  const before = await cards.count();
  // Delegations that already exist (a delegate step run first) show on both sides; only a
  // new one would mean the message became a task.
  const known = new Set(
    await cards.evaluateAll((items) => items.map((item) => item.getAttribute('data-delegation'))),
  );
  const prompt = 'Let Research know that high water moved to 07:10. No task, just so it knows.';
  await send(
    dry
      ? 'call complot-agents.send_message {"to":"Research","text":"High water moved to 07:10."}'
      : prompt,
  );
  const outcome = await settle(true, () => chiefTile().getAttribute('data-state'));
  const said = await bubbles();
  say(`the chief: ${JSON.stringify(said.slice(-2))}`);
  const steps = await page.locator(`${room} .th-item`).evaluateAll((items) =>
    items.map(
      (item) =>
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
        `[${item.getAttribute('data-kind')}] ${(item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`,
    ),
  );
  for (const step of steps.slice(-4)) say(`  chief side: ${step.slice(0, 300)}`);
  const after = await cards.count();
  check('a plain message makes no delegation card on the chief’s side', after === before);
  const notes = page.locator(`${room} [data-message][data-side="from"]`);
  say(
    `  the message card: ${(
      (await notes
        .last()
        .textContent()
        .catch(() => '')) ?? ''
    ).trim()}`,
  );
  check('the message shows as its own card on the chief’s side', (await notes.count()) > 0);
  await shot('13-message-chief');
  await leakCheck('the message, chief side');
  await plumbingCheck('the chief, after the message');
  await shot('13-message-chief-steps-open');
  await openResearch();
  await settle(false).catch(() => undefined);
  const peer = page.locator(`${room} .ab-peer`).last();
  const caption = (
    (await peer
      .locator('.ab-caption')
      .textContent()
      .catch(() => '')) ?? ''
  ).trim();
  const words = (
    (await peer
      .locator('.ab-bubble')
      .textContent()
      .catch(() => '')) ?? ''
  ).trim();
  say(`  specialist side: ${caption} · ${words}`);
  check(`the specialist sees "From ${chiefName}"`, caption === `From ${chiefName}`);
  check('the specialist sees only what was said', /07:10/.test(words) && words.length < 300);
  const theirs = await page
    .locator(`${room} [data-delegation]`)
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-delegation')));
  check(
    'a plain message makes no delegation card on the specialist’s side',
    theirs.every((id) => known.has(id)),
  );
  record('message', prompt, 'the chief sends a plain message; both sides drawn from its origin', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
    specialistSaw: `${caption} · ${words}`.slice(0, 200),
  });
  await shot('13-message-specialist');
  await leakCheck('the message, specialist side');
}

/**
 * Every step of the conversation on screen opened, as a person would: nothing of the app's
 * plumbing may be read there (a tool's identifier, a lookup of the app's own tools, data in
 * braces). No turn.
 */
async function plumbingCheck(where: string): Promise<void> {
  for (let round = 0; round < 12; round++) {
    const closed = page.locator(`${room} .th-item button[aria-expanded="false"]`);
    if ((await closed.count()) === 0) break;
    await closed.first().click();
    await page.waitForTimeout(300);
  }
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
  const text = await page.locator(room).evaluate((element) => (element as HTMLElement).innerText);
  const found = PLUMBING.filter((pattern) => pattern.test(text)).map(String);
  say(`  ${where}: opened every step; plumbing on screen: ${found.join(', ') || 'none'}`);
  check(
    `${where}: no identifier, lookup or data on screen with every step opened`,
    found.length === 0,
  );
}

const PLUMBING: readonly RegExp[] = [
  /mcp__/,
  /\bcomplot-[a-z]+\b/,
  /\bToolSearch\b/,
  /select:/,
  /\{\s*"[^"]+"\s*:/,
];

/**
 * The chief is handed work that belongs to the specialist, and one that uses the memory
 * tool there. Either way it is visible on the chief's side as its own card: a task handed
 * over (assign) or a message (send_message); the check says which the model chose. Up to
 * three turns: the chief's, the specialist's, the chief's reply.
 */
async function delegate(): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.locator('.ag-head-name .ch-mark').waitFor({ timeout: 15_000 });
  const fact = values.fact;
  const prompt = `Ask Research to remember that my favorite number is ${fact}, then tell me it is done.`;
  const tasks = page.locator(`${room} [data-delegation][data-side="from"]`);
  const notes = page.locator(`${room} [data-message][data-side="from"]`);
  const tasksBefore = await tasks.count();
  const notesBefore = await notes.count();
  await send(
    dry
      ? `call complot-agents.assign {"agent":"Research","task":"Remember that my favorite number is ${fact}."}`
      : prompt,
  );
  // Whichever card comes first is the tool the model chose.
  let used: 'assign' | 'send_message' | null = null;
  const until = Date.now() + 240_000;
  while (used === null && Date.now() < until) {
    if ((await tasks.count()) > tasksBefore) used = 'assign';
    else if ((await notes.count()) > notesBefore) used = 'send_message';
    else await page.waitForTimeout(500);
  }
  const card = used === 'assign' ? tasks.last() : notes.last();
  let replied = false;
  if (used !== null) {
    const end = Date.now() + 300_000;
    while (Date.now() < end) {
      if ((await card.getAttribute('data-state')) === 'replied') {
        replied = true;
        break;
      }
      await page.waitForTimeout(1000);
    }
  }
  const outcome = await settle(true, () => chiefTile().getAttribute('data-state'));
  const said = await bubbles();
  say(`the chief: ${JSON.stringify(said.slice(-3))}`);
  const cardText =
    used === null ? '' : ((await card.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ');
  say(`  the chief used ${used ?? 'neither tool'}: ${cardText}`);
  record('delegate', prompt, 'the chief hands work to the specialist; it is answered', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
    used,
    replied,
  });
  check(
    `the work handed over shows as its own card on the chief's side (${used === 'assign' ? 'a task, by assign' : used === 'send_message' ? 'a message, by send_message' : 'none'})`,
    used !== null,
  );
  check('the specialist answered it', replied);
  await shot('12-chief-conversation');
  await leakCheck('after the delegation');
  await plumbingCheck('the chief, after the delegation');
  await shot('12-chief-steps-open');
  if (used === null) return;
  // The specialist's side, and the memory it now holds.
  // A task's card opens as a whole; a message's line by its chip.
  await card.locator(used === 'assign' ? '.ch-task-hit' : '.ch-deleg-chip').click();
  await page.locator('.ag-head-name', { hasText: 'Research' }).waitFor({ timeout: 15_000 });
  await settle(false).catch(() => undefined);
  await shot('12-specialist-side');
  if (used === 'assign') {
    const received = page.locator(`${room} [data-delegation][data-side="to"]`);
    say(
      `  the specialist's card: ${(
        (await received
          .first()
          .textContent()
          .catch(() => '')) ?? ''
      ).replace(/\s+/g, ' ')}`,
    );
    check('the specialist side shows the delegation card', (await received.count()) > 0);
  } else {
    const peer = page.locator(`${room} .ab-peer`).last();
    const caption = (
      (await peer
        .locator('.ab-caption')
        .textContent()
        .catch(() => '')) ?? ''
    ).trim();
    say(`  the specialist's side: ${caption}`);
    check('the specialist side reads who it is from', caption.startsWith('From '));
  }
  await leakCheck('the specialist side');
  await plumbingCheck('the specialist, after the delegation');
  await shot('12-specialist-steps-open');
  const undo = page.locator('[data-action="undo-remember"]');
  check('the specialist offers to undo the memory', (await undo.count()) > 0);
  await details('memory');
  const facts = page.locator('[data-section="memory"] .ag-fact');
  const text = (await facts.allInnerTexts()).join(' / ');
  say(`memory: ${text}`);
  check(`the memory holds ${fact}`, text.split(/[^0-9]+/).includes(fact));
  await shot('12-memory');
}

async function hello(): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  if (values.model !== undefined) {
    const list = page.getByRole('listbox');
    await control.click();
    // The tool's own list arrives a moment after the menu opens.
    await list.getByRole('option').first().waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    const options = await list.getByRole('option').evaluateAll((items) =>
      items.map((item) => ({
        id: item.getAttribute('data-option') ?? '',
        label: (item.textContent ?? '').trim(),
        off: item.hasAttribute('data-disabled'),
      })),
    );
    const wanted = values.model.toLowerCase();
    const pick = options.find(
      (option) => !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted),
    );
    if (pick === undefined)
      throw new Error(
        `No model matches "${values.model}" in ${JSON.stringify(options).slice(0, 900)}. Nothing was sent.`,
      );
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
  }
  await form.getByLabel('Name').fill('Pilot');
  await form.getByLabel('Role').fill('Harbor pilot');
  await form
    .getByLabel('Instructions')
    .fill('You are a calm harbor pilot. Answer in one short sentence.');
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
  await shot('01-create');
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(room);
  const outcome = await settle(false);
  const said = await bubbles();
  say(`hello: ${JSON.stringify(said)} · states seen: ${outcome.states.join(', ')}`);
  record('hello', '(the agent’s first turn)', 'made and greets in its character', {
    answer: said.join(' / ').slice(0, 200),
    states: outcome.states,
  });
  check('it greeted', said.length > 0);
  check('the roster showed it working', outcome.states.includes('working'));
  await shot('01-hello');
}

async function remember(): Promise<void> {
  const prompt = 'Remember that my favorite number is 7.';
  await send(dry ? 'call complot-memory.remember {"text":"My favorite number is 7."}' : prompt);
  const outcome = await settle(true);
  const said = await bubbles();
  record('remember', prompt, 'memory tool; the fact shows; undo', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  const undo = page.locator('[data-action="undo-remember"]');
  check('the conversation offers to undo the memory', (await undo.count()) > 0);
  await details('memory');
  const facts = page.locator('[data-section="memory"] .ag-fact');
  const text = (await facts.allInnerTexts()).join(' / ');
  say(`memory: ${text}`);
  check('the memory holds 7', /\b7\b/.test(text));
  await shot('02-remembered');
  if ((await undo.count()) > 0) {
    await undo.first().click();
    await page.waitForTimeout(1000);
    check('undo forgets it', (await facts.count()) === 0);
    await shot('02-undone');
  }
}

async function browser(): Promise<void> {
  await openResearch();
  const prompt = `Open ${siteUrl} and tell me its title.`;
  await page.locator('[data-control="browser"]').click();
  await send(dry ? `call complot-browser.navigate {"url":"${siteUrl}"}` : prompt);
  const outcome = await settle(true);
  const said = await bubbles();
  record('browser', prompt, 'its browser, the Browser tab, the title', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  check('the answer names the title', dry || (said.at(-1) ?? '').includes(TITLE));
  const title = ((await page.locator('.ag-card-title').first().textContent()) ?? '').trim();
  check('the Browser tab shows the page as a card', title === TITLE);
  await shot('03-browser');
  await page.locator('.ag-card').first().click();
  await page.locator('.ag-cs-pill [data-action="take-over"]').click();
  await page.locator('.ag-cs-pill[data-held]').waitFor({ timeout: 15_000 });
  await shot('03-taken-over');
  await page.locator('[data-action="hand-back"]').click();
  await page.locator('.ag-cs-pill[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
  await page.locator('[data-action="back-to-chat"]').click();
  check('taken over and handed back', true);
}

async function routine(): Promise<void> {
  await openResearch();
  const prompt = 'Say the time.';
  await details('routines');
  await page.locator('[data-action="new-routine"]').click();
  const form = page.locator('.ag-routine-form');
  await form.locator('input').first().fill('Clock');
  await form.locator('textarea').fill(prompt);
  await form.locator('[data-action="save-routine"]').click();
  const item = page.locator('.ag-routine');
  await item.first().waitFor();
  // Routines speak "in app" unless the person chose otherwise: the person looks at the
  // Code section while it runs, so its end is one line in the window.
  await item.first().getByRole('button', { name: 'More for Clock' }).click();
  await page.getByRole('menuitem', { name: 'Run now' }).click();
  await page.keyboard.press('Control+1');
  const line = page.locator('.ui-toast', { hasText: 'Clock' });
  const arrived = await line
    .first()
    .waitFor({ timeout: 240_000 })
    .then(() => true)
    .catch(() => false);
  const text = arrived ? ((await line.first().textContent()) ?? '').trim() : '';
  say(`  the line in the window: ${text}`);
  if (arrived) await shot('04-routine-line');
  const desktop = await app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { kind: string; title: string }[] } })
        .__complotNotify?.shown ?? [],
  );
  say(`  desktop notifications: ${JSON.stringify(desktop)}`);
  await page.keyboard.press('Control+2');
  await settle(false).catch((error: unknown) => say(`  ${String(error)}`));
  const said = await bubbles();
  say(`the routine: ${((await item.first().textContent()) ?? '').replace(/\s+/g, ' ')}`);
  record('routine', prompt, 'a routine run now; listed; notification', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
  });
  check(
    'the run is marked in the conversation',
    (await page.locator('.ab-marker-chip').count()) > 0,
  );
  check('its end is announced in the window', arrived);
  await details('routines');
  await shot('04-routine');
}

// ------------------------------------------------------------------ the whole walk

/** Turns that began and have not ended. */
function turnsRunning(): number {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return 0;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return (
      db.prepare('SELECT COUNT(*) AS n FROM sessions_turns WHERE ended_at IS NULL').get() as {
        n: number;
      }
    ).n;
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

/** Until at least `count` turns began since the step did and none is running, for three seconds. */
async function quiet(count: number, timeout = 300_000): Promise<void> {
  const deadline = Date.now() + timeout;
  let calm = 0;
  while (Date.now() < deadline) {
    if (turnsRecorded() - stepStart >= count && turnsRunning() === 0) calm += 1;
    else calm = 0;
    if (calm >= 6) return;
    await page.waitForTimeout(500);
  }
  throw new Error(`the turns did not settle in ${timeout / 1000} s`);
}

/** Answers the request on screen with the narrowest choice that lets the call run. */
async function allowOne(): Promise<string | null> {
  const card = page.locator(`${room} .th-request`).last();
  const buttons = card.locator('.th-request-actions button:enabled');
  if ((await buttons.count()) === 0) return null;
  const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const choices = (await buttons.allTextContents()).map((label) => label.trim());
  const wide = /(always|session|all|don.t ask|every)/i;
  const pick =
    choices.find(
      (choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice) && !wide.test(choice),
    ) ?? choices.find((choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice));
  if (pick === undefined) throw new Error('no choice that allows the call');
  await shot(`${current}-request`);
  await buttons.filter({ hasText: pick }).first().click();
  return `${text} [${choices.join(' | ')}] → ${pick}`;
}

/** The facts the details panel lists for the agent on screen. */
async function factsListed(): Promise<string[]> {
  await details('memory');
  await page.waitForTimeout(800);
  return (await page.locator('[data-section="memory"] .ag-fact').allInnerTexts()).map((text) =>
    text.replace(/\s+/g, ' ').trim(),
  );
}

/**
 * What the specialist remembered in the delegation: listed in its details, undone from its
 * conversation, written again by hand and forgotten from the panel. No turn.
 */
async function memory(): Promise<void> {
  await openResearch();
  const facts = page.locator('[data-section="memory"] .ag-fact');
  const listed = await factsListed();
  say(`  listed: ${listed.join(' / ') || 'nothing'}`);
  check(
    `the panel lists the remembered ${values.fact}`,
    listed.some((text) => text.split(/[^0-9]+/).includes(values.fact)),
  );
  await shot('i5-memory-listed');
  const undo = page.locator(`${room} [data-action="undo-remember"]`);
  check('the conversation offers Undo', (await undo.count()) > 0);
  if ((await undo.count()) > 0) {
    await undo.last().click();
    await page.waitForTimeout(1500);
    const after = await factsListed();
    say(`  after Undo: ${after.join(' / ') || 'nothing'}`);
    check('Undo takes it off the list', after.length === listed.length - 1);
    await shot('i5-memory-undone');
  }
  const before = await facts.count();
  const add = page.locator('[data-field="memory-add"]');
  await add.fill(`My favorite number is ${values.fact}.`);
  await add.press('Enter');
  await page.waitForTimeout(1500);
  check('a fact written by hand is listed', (await facts.count()) === before + 1);
  await shot('i5-memory-written');
  const fact = facts.filter({ hasText: `is ${values.fact}` }).first();
  await fact.hover();
  await fact.getByRole('button', { name: 'Forget this' }).click();
  await page.waitForTimeout(1500);
  const left = await factsListed();
  say(`  after Forget this: ${left.join(' / ') || 'nothing'}`);
  check('Forget this takes it off the list', left.length === before);
  await shot('i5-memory-forgotten');
}

/**
 * A room of the two specialists: a message naming no one is answered by the host, then a
 * mention brings the other one in. Two turns.
 */
/** A room made in its dialog with these members; nothing is posted (no turn). */
async function makeRoom(title: string, members: string[], picture: string | null): Promise<void> {
  await page.locator('[data-action="new-room"]').click();
  const form = page.locator('[data-form="room"]');
  await form.getByLabel('Name').fill(title);
  for (const item of await form.locator('.rm-members li').all()) {
    const name = ((await item.locator('.rm-member-name').textContent()) ?? '').trim();
    const box = item.locator('.ui-check');
    const on = (await box.getAttribute('aria-checked')) === 'true';
    if (on !== members.includes(name)) await box.click();
  }
  if (picture !== null) await shot(picture);
  await form.locator('[data-action="save-room"]').click();
  await page.locator('.rm-room').waitFor({ timeout: 15_000 });
}

async function roomStep(): Promise<void> {
  await makeRoom('Harbor desk', ['Research', 'Scout'], 'i4-room-new');
  const view = page.locator('.rm-room');
  const said = view.locator('.rm-said[data-message]');
  const post = async (text: string, count: number): Promise<void> => {
    await view.locator('.composer-editor').click();
    await page.keyboard.insertText(text);
    await page.keyboard.press('Enter');
    await said.nth(count - 1).waitFor({ timeout: 240_000 });
    await quiet(count);
  };
  const first = 'Reply with one word: ready.';
  await post(first, 1);
  await shot('i4-room-host');
  const second = '@Scout reply with one word: here.';
  await post(second, 2);
  const authors = (await said.locator('.rm-author').allInnerTexts()).map((name) => name.trim());
  const words = (await said.locator('.ab-bubble').allInnerTexts()).map((text) => text.trim());
  say(`  the room: ${authors.map((name, index) => `${name}: ${words[index]}`).join(' / ')}`);
  check('the host (Research) answers the message that names no one', authors[0] === 'Research');
  check('the mention brings Scout in', authors[1] === 'Scout');
  check(
    'the mention is drawn as one',
    ((await view.locator('.rm-mention').allInnerTexts()) ?? []).some((text) => text === '@Scout'),
  );
  record('room', `${first} / ${second}`, 'a room: the host answers, then a mention brings one in', {
    answer: words.join(' / ').slice(0, 200),
    authors,
  });
  await leakCheck('the room');
  await shot('i4-room-mention');
}

/**
 * The app's processes, from the one this script started: id → executable name, with a mark
 * on a coding tool's session (it is handed the app's tool servers; a look at the model list
 * is not). Command lines are read, never printed.
 */
function treeOf(root: number): Map<number, string> {
  const raw = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,@{n='Name';e={ if ($_.CommandLine -like '*mcp-config*') { $_.Name + ' session' } else { $_.Name } }} | ConvertTo-Json -Compress",
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
  );
  const all = JSON.parse(raw) as { ProcessId: number; ParentProcessId: number; Name: string }[];
  const children = new Map<number, typeof all>();
  for (const entry of all) {
    const list = children.get(entry.ParentProcessId) ?? [];
    list.push(entry);
    children.set(entry.ParentProcessId, list);
  }
  const found = new Map<number, string>();
  const walk = (pid: number): void => {
    for (const child of children.get(pid) ?? []) {
      if (found.has(child.ProcessId)) continue;
      found.set(child.ProcessId, child.Name);
      walk(child.ProcessId);
    }
  };
  walk(root);
  return found;
}

/** The app's processes by name, as the script sees them: no turn, nothing ended. */
async function procs(): Promise<void> {
  const appPid = app.process().pid ?? 0;
  say(`  the app: ${appPid}`);
  await openResearch();
  for (let round = 0; round < 8; round++) {
    say(`  Research open: ${[...treeOf(appPid).values()].join(', ')}`);
    await page.waitForTimeout(1000);
  }
  await page.locator('[data-action="new-agent"]').first().click();
  await page.locator('[data-form="create-agent"] [data-control="model"]').click();
  for (let round = 0; round < 10; round++) {
    say(`  ${[...treeOf(appPid).values()].join(', ')}`);
    await page.waitForTimeout(1000);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

/**
 * The question an agent asked in the room, answered on its card in the app: the answer goes
 * to it as its next message, and its words use it. One turn.
 */
async function answerStep(): Promise<void> {
  const roomRow = page.locator('.rm-row[data-room]').first();
  await roomRow.click();
  await page.waitForTimeout(1500);
  await shot('i6-room-needs-you');
  const own = page.locator('.rm-room [data-action="open-own"]');
  if ((await own.count()) > 0) await own.last().click();
  else await openResearch();
  const card = page.locator('.ab-question').last();
  await card.waitFor({ timeout: 15_000 });
  await card.scrollIntoViewIfNeeded();
  say(`  the card: ${((await card.textContent()) ?? '').replace(/\s+/g, ' ')}`);
  await shot('i6-question');
  const blue = card.getByRole('button', { name: 'Blue', exact: true });
  if ((await blue.count()) > 0) await blue.click();
  else {
    await card.locator('input').fill('Blue');
    await card.locator('input').press('Enter');
  }
  await quiet(1);
  await page.waitForTimeout(1500);
  const said = await bubbles();
  say(`  Research: ${JSON.stringify(said.slice(-2))}`);
  check('its next words use the answer', /blue/i.test(said.at(-1) ?? ''));
  record('answer', '(Blue, on its question card)', 'the question answered in the app; used', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
  });
  await leakCheck('the answer');
  await shot('i6-answered');
  await roomRow.click();
  await page.waitForTimeout(1500);
  await shot('i6-room-answered');
}

/**
 * A member asks the person while answering in a room, and is answered after its asking call
 * returned (it waits 45 s): what it says next is posted in the room, under the message that
 * woke it. Two turns: the asking one, and the one the answer starts.
 */
async function lateRoom(): Promise<void> {
  const roomRow = page.locator('.rm-row[data-room]', { hasText: 'Quay desk' });
  if ((await roomRow.count()) === 0) await makeRoom('Quay desk', ['Research', 'Scout'], null);
  else await roomRow.first().click();
  const view = page.locator('.rm-room');
  await view.waitFor({ timeout: 15_000 });
  const said = view.locator('.rm-said[data-message]');
  const before = await said.count();
  const prompt =
    'Use your ask tool to ask me which color I like, offering Red and Blue. Then say one short sentence that uses my answer.';
  await view.locator('.composer-editor').click();
  await page.keyboard.insertText(prompt);
  await page.keyboard.press('Enter');
  await said.nth(before).waitFor({ timeout: 240_000 });
  await quiet(1);
  const own = view.locator('[data-action="open-own"]');
  await own.last().waitFor({ timeout: 15_000 });
  say(`  the room: ${((await said.nth(before).textContent()) ?? '').replace(/\s+/g, ' ')}`);
  await shot('i6-late-room-asked');
  await own.last().click();
  const card = page.locator('.ab-question').last();
  await card.waitFor({ timeout: 15_000 });
  await card.scrollIntoViewIfNeeded();
  say(`  the card: ${((await card.textContent()) ?? '').replace(/\s+/g, ' ')}`);
  await shot('i6-late-question');
  const blue = card.getByRole('button', { name: 'Blue', exact: true });
  if ((await blue.count()) > 0) await blue.click();
  else {
    await card.locator('input').fill('Blue');
    await card.locator('input').press('Enter');
  }
  await quiet(2);
  await roomRow.first().click();
  await view.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  // The author's name is drawn once per run of its messages: who wrote a row is its data-author.
  const rows = await said.all();
  const authors = await Promise.all(rows.map((row) => row.getAttribute('data-author')));
  const words = (await said.locator('.ab-bubble').allInnerTexts()).map((text) => text.trim());
  say(`  the room after: ${words.slice(before).join(' / ')}`);
  check('the answer leads to words in the room', rows.length >= before + 2);
  check(
    'they are the asking member’s and use the answer',
    authors.at(-1) === authors[before] && /blue/i.test(words.at(-1) ?? ''),
  );
  record('late', prompt, 'a room question answered late; the next words reach the room', {
    answer: words.at(-1)?.slice(0, 200) ?? '',
  });
  await leakCheck('the late answer');
  await shot('i6-late-room-answered');
}

/**
 * A failed turn, honestly: the tool's process this app started for the turn ends while the
 * turn runs (as a crash, the system or Task Manager would end it), ended by its id. Then
 * Retry sends the same words again, and the agent uses its browser: the page it opened is in
 * its computer, taken over by the person and handed back. Two turns.
 */
async function failStep(): Promise<void> {
  await openResearch();
  // What starts with the app (a look at the tool's models) has come and gone.
  await page.waitForTimeout(8000);
  const appPid = app.process().pid ?? 0;
  const before = new Set(treeOf(appPid).keys());
  const prompt = `Open ${siteUrl} and tell me its title in one short sentence.`;
  await send(prompt);
  let ended: number | null = null;
  const until = Date.now() + 30_000;
  const seen = new Set<string>();
  while (ended === null && Date.now() < until) {
    for (const [pid, name] of treeOf(appPid)) {
      if (before.has(pid)) continue;
      if (!seen.has(`${pid}`)) say(`  new in the app's tree: ${name} (${pid})`);
      seen.add(`${pid}`);
      if (/^claude(\.exe)?( session)?$/i.test(name)) {
        ended = pid;
        break;
      }
    }
  }
  if (ended === null) {
    // Nothing of the tool's to end: the turn is stopped from the app, so it spends no more.
    await page
      .locator(`${room} [data-action="stop"], ${room} button[aria-label="Stop"]`)
      .first()
      .click()
      .catch(() => undefined);
    throw new Error('no process of the tool began for this turn; the turn was stopped');
  }
  execFileSync('taskkill.exe', ['/PID', String(ended), '/T', '/F'], {
    windowsHide: true,
    stdio: 'ignore',
  });
  say(`  ended process ${ended}: the tool this app started for the turn`);
  await quiet(1);
  await page.waitForTimeout(1000);
  const rows = await page.locator(`${room} .th-item`).evaluateAll((items) =>
    items.map(
      (item) =>
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
        `[${item.getAttribute('data-kind')}] ${(item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`,
    ),
  );
  for (const line of rows.slice(-3)) say(`  after the end: ${line.slice(0, 300)}`);
  const retry = page.locator(`${room} .th-footer-retry`);
  check('the failed turn offers Retry', (await retry.count()) > 0);
  record('fail', prompt, 'the tool’s process ended mid-turn by its id; the turn fails', {
    seen: rows.slice(-3).join(' | ').slice(0, 400),
  });
  await shot('i7-failed');
  if ((await retry.count()) === 0) return;
  stepStart = turnsRecorded();
  await retry.last().click();
  const outcome = await settle(true, () => rowOf('Research').first().getAttribute('data-state'));
  await quiet(1);
  await page.waitForTimeout(1000);
  const said = await bubbles();
  say(`  Research: ${JSON.stringify(said.slice(-2))}`);
  check('the retried turn names the title', (said.at(-1) ?? '').includes(TITLE));
  record('retry', '(Retry: the same words)', 'Retry; its browser opens the page', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  await leakCheck('the retry');
  await shot('i7-retried');
  await page.locator('[data-control="browser"]').click();
  await page.waitForTimeout(2000);
  const title = (
    (await page
      .locator('.ag-card-title')
      .first()
      .textContent()
      .catch(() => '')) ?? ''
  ).trim();
  check('its Browser tab shows the page', title === TITLE);
  await shot('i11-computer');
  if ((await page.locator('.ag-card').count()) > 0) {
    await page.locator('.ag-card').first().click();
    await page.locator('.ag-cs-pill [data-action="take-over"]').click();
    await page.locator('.ag-cs-pill[data-held]').waitFor({ timeout: 15_000 });
    await shot('i11-taken-over');
    await page.locator('[data-action="hand-back"]').click();
    await page.locator('.ag-cs-pill[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
    await page.locator('[data-action="back-to-chat"]').click();
    await shot('i11-handed-back');
  }
}

/**
 * The person holds the agent's page: the line that says the agent waits floats over the end
 * of the thread, and the last words stay clear of it from the frame after it shows. With the
 * demo tool only (no turn): the page is opened by a scripted call.
 */
async function holdProbe(): Promise<void> {
  if (!dry) throw new Error('holdProbe runs on the demo tool only');
  await openResearch();
  await send(`call complot-browser.navigate {"url":"${siteUrl}"}`);
  await settle(true);
  if ((await page.locator('.ag-browser, .ag-cs').count()) === 0) {
    await page.locator('[data-control="browser"]').click();
  }
  await page.locator('.ag-card-title', { hasText: TITLE }).first().click({ timeout: 15_000 });
  await page.locator('.ag-cs-pill [data-action="take-over"]').click();
  await page.locator('.ag-cs-pill[data-held]').waitFor({ timeout: 15_000 });
  // Back to the conversation with the page in hand: the line says the agent waits.
  await page.locator('[data-action="back-to-chat"]').click();
  const gaps = await page.evaluate(
    (scope) =>
      new Promise<number[]>((resolve) => {
        const out: number[] = [];
        const start = performance.now();
        const look = (): void => {
          const line = document.querySelector(`${scope} .ag-activity`)?.closest('.th-furn');
          const last = [...document.querySelectorAll(`${scope} .th-scroll .ab-bubble`)].at(-1);
          if (line != null && last !== undefined) {
            out.push(
              Math.round(line.getBoundingClientRect().top - last.getBoundingClientRect().bottom),
            );
          }
          if (out.length < 40 && performance.now() - start < 4000) requestAnimationFrame(look);
          else resolve(out);
        };
        requestAnimationFrame(look);
      }),
    room,
  );
  say(`  the last words above the line, by frame: ${gaps.join(' ')}`);
  check('the line shows', gaps.length > 10);
  check(
    'the last words stay clear of the line',
    gaps.slice(1).every((gap) => gap >= 0),
  );
  await shot('i11-held-line');
  await page.locator('.ag-card').first().click();
  await page.locator('[data-action="hand-back"]').click();
  await page.locator('.ag-cs-pill[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
  await page.locator('[data-action="back-to-chat"]').click();
}

/**
 * Its tool is gone (a copy of the live folder opened with the demo tool only): Details says why
 * each ability is missing, in the person's language. No turn.
 */
async function toolGone(): Promise<void> {
  if (!dry) throw new Error('toolGone runs on the demo tool only');
  await openResearch();
  await details('tools');
  const missing = page.locator('[data-section="tools"] .ag-missing').first();
  await missing.waitFor({ timeout: 15_000 });
  const said = ((await missing.textContent()) ?? '').trim();
  say(`  the reason: ${said}`);
  check(
    'the reason is in the person’s language',
    said.includes(
      language === 'es' ? 'La herramienta no está disponible' : 'The tool is not available',
    ),
  );
  await shot('i12-tool-gone');
}

/** "Brief me now" from the chief's conversation. One turn. */
async function brief(): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.locator('.ag-head-name .ch-mark').waitFor({ timeout: 15_000 });
  await page.locator('[data-action="brief-now"]').first().click();
  await page.waitForTimeout(1500);
  await shot('i8-briefing-asked');
  await quiet(1);
  await page.waitForTimeout(1500);
  const said = await bubbles();
  say(`  the briefing: ${(said.at(-1) ?? '').slice(0, 400)}`);
  record('brief', '(Brief me now)', 'the chief writes a briefing when asked', {
    answer: said.at(-1)?.slice(0, 300) ?? '',
  });
  await leakCheck('the briefing');
  await shot('i8-briefing');
}

/**
 * A routine of the specialist, once, two minutes ahead: it fires by itself while the person
 * looks at the chief, opens a local page in its browser and says the title; its end is a
 * line in the window. One turn.
 */
async function scheduled(): Promise<void> {
  await openResearch();
  await details('routines');
  await page.locator('[data-action="new-routine"]').click();
  const form = page.locator('.ag-routine-form');
  const prompt = `Open ${siteUrl} and tell me its title in one short sentence.`;
  await form.locator('input').first().fill('Harbor check');
  await form
    .locator('textarea')
    .fill(dry ? `call complot-browser.navigate {"url":"${siteUrl}"}` : prompt);
  await form.locator('.ui-select').first().click();
  await page.getByRole('menuitemradio', { name: 'Once', exact: true }).click();
  const now = Date.now();
  const at = new Date(now - (now % 60_000) + 180_000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  await form
    .locator('input[type="date"]')
    .fill(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`);
  await form.locator('input[type="time"]').fill(`${pad(at.getHours())}:${pad(at.getMinutes())}`);
  await shot('i9-routine-new');
  await form.locator('[data-action="save-routine"]').click();
  await page.locator('.ag-routine').first().waitFor();
  await shot('i9-routine-saved');
  // The person looks at the chief while it fires.
  await page.locator('.ch-tile-hit').click();
  const line = page.locator('.ui-toast', { hasText: 'Harbor check' });
  const requests: string[] = [];
  const deadline = Date.now() + 480_000;
  let arrived = false;
  while (Date.now() < deadline) {
    if ((await line.count()) > 0) {
      arrived = true;
      break;
    }
    if ((await rowOf('Research').first().getAttribute('data-state')) === 'waiting') {
      await openResearch();
      const answered = await allowOne();
      if (answered !== null) requests.push(answered);
      await page.locator('.ch-tile-hit').click();
    }
    if (turnsRecorded() > stepStart && turnsRunning() === 0 && Date.now() > at.getTime() + 240_000)
      break;
    await page.waitForTimeout(500);
  }
  const text = arrived ? ((await line.first().textContent()) ?? '').trim() : '';
  say(`  the line in the window: ${text || 'none'}`);
  if (arrived) await shot('i9-routine-line');
  await quiet(1);
  const desktop = await app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { kind: string; title: string }[] } })
        .__complotNotify?.shown ?? [],
  );
  say(`  desktop notifications: ${JSON.stringify(desktop)}`);
  // The run is in the conversation the routine names, opened from the routine's own row.
  await routineRun();
  const said = await bubbles();
  say(`  Research: ${(said.at(-1) ?? '').slice(0, 300)}`);
  record('scheduled', prompt, 'a routine fires once by its schedule; its browser; its line', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests,
    line: text,
  });
  check('its end is a line in the window', arrived);
  check('the answer names the title', dry || (said.at(-1) ?? '').includes(TITLE));
  await shot('i9-routine-listed');
  await page.locator('[data-control="browser"]').click();
  await page.waitForTimeout(1500);
  const title = (
    (await page
      .locator('.ag-card-title')
      .first()
      .textContent()
      .catch(() => '')) ?? ''
  ).trim();
  check('its Browser tab shows the page', title === TITLE);
  await shot('i11-computer');
}

/** The routine's last run, opened from its row: where it ran, marked. No turn. */
async function routineRun(): Promise<void> {
  await openResearch();
  await details('routines');
  const routine = page.locator('.ag-routine', { hasText: 'Harbor check' }).first();
  await routine.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForTimeout(1500);
  const marker = page.locator(`${room} .ab-marker-chip`, { hasText: 'Harbor check' });
  say(`  markers: ${(await marker.allInnerTexts()).join(' / ')}`);
  check('the run is marked in the conversation', (await marker.count()) > 0);
  await marker.last().scrollIntoViewIfNeeded();
  await shot('i9-routine-run');
}

/**
 * A routine every minute against the stand-in orders page, five runs. The page changes after
 * the third, so one run has news. The conversation is pictured closed and with the quiet block
 * opened. Five turns.
 */
async function reading(): Promise<void> {
  const name = (await page.locator('.ag-row[data-agent] .ag-row-name').first().textContent()) ?? '';
  await openAgent(name.trim());
  // Its browser opens the page without asking: nobody is there to answer each minute.
  await details('computer');
  await page.locator('[data-mode="free"]').click();
  const confirm = page.getByRole('alertdialog');
  if ((await confirm.count()) > 0) await confirm.getByRole('button').last().click();
  await details('routines');
  await page.locator('[data-action="new-routine"]').click();
  const form = page.locator('.ag-routine-form');
  const prompt = `Open ${siteUrl}orders. If the Chairs line says SHIPPED, notify me: The chairs shipped. If it says waiting, do not notify; answer only: Nothing changed.`;
  await form.locator('input').first().fill('Order check');
  await form
    .locator('textarea')
    .fill(dry ? `call complot-browser.navigate {"url":"${siteUrl}orders"}` : prompt);
  await form.locator('.ui-select').first().click();
  await page.getByRole('menuitemradio', { name: 'Custom', exact: true }).click();
  await form.getByLabel('minute hour day month weekday').fill('* * * * *');
  await form.locator('[data-action="save-routine"]').click();
  await page.locator('.ag-routine', { hasText: 'Order check' }).first().waitFor();
  await shot('r0-routine');
  await page.locator('[data-control="details"]').click();
  const runs: string[] = [];
  for (let run = 1; run <= 5; run++) {
    if (run === 4) ordersNews = true;
    const before = turnsRecorded();
    const deadline = Date.now() + 150_000;
    while (turnsRecorded() === before && Date.now() < deadline) await page.waitForTimeout(500);
    if (turnsRecorded() === before) throw new Error(`run ${run} did not start`);
    const settleBy = Date.now() + 120_000;
    while (turnsRunning() > 0 && Date.now() < settleBy) await page.waitForTimeout(500);
    const said = await bubbles();
    runs.push(said.at(-1) ?? '');
    say(`  run ${run}${run === 4 ? ' (news)' : ''}: ${(said.at(-1) ?? '').slice(0, 160)}`);
    record('reading', prompt, `routine run ${run} of 5${run === 4 ? ', the page changed' : ''}`, {
      answer: (said.at(-1) ?? '').slice(0, 200),
    });
  }
  // No sixth run: the routine is paused before its next minute.
  await details('routines');
  const routine = page.locator('.ag-routine', { hasText: 'Order check' }).first();
  await routine.getByRole('switch').click();
  check(
    'the routine is paused',
    (await routine.getByRole('switch').getAttribute('aria-checked')) === 'false',
  );
  await page.locator('[data-control="details"]').click();
  await page.waitForTimeout(1500);
  const lines = page.locator(`${room} .ab-marker[data-marker="routine"] .ab-marker-chip`);
  say(`  routine lines: ${(await lines.allInnerTexts()).join(' / ')}`);
  check('the quiet runs fold into fewer lines than runs', (await lines.count()) < 5);
  check(
    'no instruction is printed',
    !((await page.locator(`${room} .th-scroll`).textContent()) ?? '').includes('the Chairs line'),
  );
  await shot('r1-conversation');
  const folded = page.locator(`${room} .ab-marker[data-fold] .ab-marker-chip`).first();
  if ((await folded.count()) > 0) {
    await folded.click();
    await page.waitForTimeout(600);
    await shot('r2-block-open');
  }
  await page
    .locator(`${room} .th-work[data-reading] > .th-row[data-group]`)
    .last()
    .click()
    .catch(() => undefined);
  await page.waitForTimeout(600);
  await shot('r3-steps-open');
}

/** Pause and resume a specialist. No turn. */
async function pauseStep(): Promise<void> {
  await rowOf('Scout').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pause', exact: true }).click();
  await page.waitForTimeout(800);
  check(
    'the roster says paused',
    (await rowOf('Scout').first().getAttribute('data-state')) === 'paused',
  );
  await openAgent('Scout');
  const paused = page.locator(`${room} .ag-paused`);
  await paused.waitFor({ timeout: 15_000 });
  await shot('i10-paused');
  await paused.locator('[data-action="resume"]').click();
  await paused.waitFor({ state: 'detached', timeout: 15_000 });
  await page.waitForTimeout(800);
  check('resumed', (await rowOf('Scout').first().getAttribute('data-state')) !== 'paused');
  await shot('i10-resumed');
}

/** Export a specialist to a file, delete it, and bring it back from the file. No turn. */
/** The delete dialog of an agent in a room of two says the room goes too; it is cancelled. */
async function deleteAsk(): Promise<void> {
  const es = language === 'es';
  await rowOf('Research').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: es ? 'Eliminar' : 'Delete', exact: true }).click();
  await page.locator('[data-action="delete"]').waitFor();
  const line =
    (await page
      .locator('[data-field="rooms-lost"]')
      .textContent()
      .catch(() => '')) ?? '';
  say(`  the dialog: ${line}`);
  check('the dialog names the room that goes too', line.includes('Tide watch'));
  await shot('i12-delete-rooms');
  await page.getByRole('button', { name: es ? 'Cancelar' : 'Cancel', exact: true }).click();
  await page.locator('[data-action="delete"]').waitFor({ state: 'detached' });
  check('cancelled: Research stays', (await rowOf('Research').count()) === 1);
}

async function transfer(): Promise<void> {
  const folder = join(tmpdir(), 'complot-close2-agents-export');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `scout-${Date.now()}.json`);
  await app.evaluate(({ BrowserWindow }, path) => {
    BrowserWindow.getAllWindows()[0]?.webContents.session.once('will-download', (_event, item) =>
      item.setSavePath(path),
    );
  }, file);
  await rowOf('Scout').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.locator('[data-action="export"]').waitFor();
  await shot('i12-export');
  await page.locator('[data-action="export"]').click();
  const until = Date.now() + 15_000;
  while (!existsSync(file) && Date.now() < until) await page.waitForTimeout(300);
  check('the file is written', existsSync(file));
  await page.waitForTimeout(800);
  say(`  toast: ${(await page.locator('.ui-toast').allInnerTexts()).join(' / ')}`);
  await shot('i12-exported');
  const roomRow = page.locator('.rm-row[data-room]');
  // A second room of three, so one room outlives the delete: Harbor desk (two) cannot.
  if ((await roomRow.filter({ hasText: 'Tide watch' }).count()) === 0) {
    await makeRoom('Tide watch', ['Vera', 'Research', 'Scout'], null);
  }
  say(`  rooms before: ${(await roomRow.allInnerTexts()).join(' / ')}`);
  const id = (await rowOf('Scout').first().getAttribute('data-agent')) ?? '';
  await rowOf('Scout').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await page.locator('[data-action="delete"]').waitFor();
  await shot('i12-delete-confirm');
  await page.locator('[data-action="delete"]').click();
  await page.locator(`.ag-row[data-agent="${id}"]`).waitFor({ state: 'detached', timeout: 15_000 });
  check('gone from the roster', (await rowOf('Scout').count()) === 0);
  await page.waitForTimeout(800);
  say(`  rooms after: ${(await roomRow.allInnerTexts()).join(' / ') || 'none'}`);
  check(
    'a room left with one member goes with it',
    (await roomRow.filter({ hasText: 'Harbor desk' }).count()) === 0,
  );
  const kept = roomRow.filter({ hasText: 'Tide watch' });
  if ((await kept.count()) > 0) {
    await kept.first().click();
    await page.waitForTimeout(1000);
    const members = (
      (await page
        .locator('.rm-room .ag-head-role')
        .textContent()
        .catch(() => '')) ?? ''
    ).trim();
    say(`  the room's members: ${members}`);
    check('gone from the room', members !== '' && !members.includes('Scout'));
  }
  await shot('i12-deleted-room');
  await page.keyboard.press('Control+K');
  await page.waitForTimeout(500);
  await page.keyboard.insertText('Scout');
  await page.waitForTimeout(800);
  const found = (await page.locator('.ui-palette-list [role="option"]').allTextContents()).join(
    ' / ',
  );
  check('gone from search', !found.includes('Scout'));
  say(`  search for Scout: ${found.slice(0, 300)}`);
  await shot('i12-deleted-search');
  await page.keyboard.press('Escape');
  await page.locator('[data-action="new-agent"]').first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import from a file' }).click();
  await (await chooser).setFiles(file);
  await rowOf('Scout').first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(800);
  say(`  toast: ${(await page.locator('.ui-toast').allInnerTexts()).join(' / ')}`);
  check('back from the file', (await rowOf('Scout').count()) === 1);
  await shot('i12-imported');
}

/** Each conversation, room and panel as it stands, for the pictures. No turn. */
async function tour(): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.waitForTimeout(1500);
  await shot('t-chief');
  await leakCheck('chief');
  for (const name of ['Research', 'Scout']) {
    if ((await rowOf(name).count()) === 0) continue;
    await openAgent(name);
    await page.waitForTimeout(1500);
    await shot(`t-${name.toLowerCase()}`);
    await leakCheck(name);
  }
  if ((await page.locator('.rm-row[data-room]').count()) > 0) {
    await page.locator('.rm-row[data-room]').first().click();
    await page.waitForTimeout(1500);
    await shot('t-room');
  }
  await openResearch();
  await details('memory');
  await shot('t-research-memory');
  await details('routines');
  await shot('t-research-routines');
  await page.locator('[data-control="browser"]').click();
  await page.waitForTimeout(1500);
  await shot('t-research-browser');
}

const watchdog = setInterval(() => {
  if (dry || turnsRecorded() <= budget) return;
  say(`BUDGET: a turn past ${budget} began; the app is ended`);
  failed = true;
  void app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
}, 1000);

try {
  await start();
  for (const step of steps) {
    current = step;
    stepStart = turnsRecorded();
    say(`— step ${step} (turns so far ${stepStart} of ${budget})`);
    if (!dry && stepStart + (COST[step] ?? 0) > budget) {
      throw new Error(`${step} could spend ${COST[step]} turns; ${budget - stepStart} are left`);
    }
    if (step === 'look') await look();
    else if (step === 'second') await specialist('Scout', 'Scouts the web', '11-second');
    else if (step === 'memory') await memory();
    else if (step === 'room') await roomStep();
    else if (step === 'fail') await failStep();
    else if (step === 'answer') await answerStep();
    else if (step === 'late') await lateRoom();
    else if (step === 'routineRun') await routineRun();
    else if (step === 'holdProbe') await holdProbe();
    else if (step === 'toolGone') await toolGone();
    else if (step === 'procs') await procs();
    else if (step === 'brief') await brief();
    else if (step === 'scheduled') await scheduled();
    else if (step === 'pause') await pauseStep();
    else if (step === 'transfer') await transfer();
    else if (step === 'deleteAsk') await deleteAsk();
    else if (step === 'tour') await tour();
    else if (step === 'hello') await hello();
    else if (step === 'inspect') {
      // No turn: every row of each conversation, its steps opened, as drawn.
      const dump = async (label: string): Promise<void> => {
        await page.waitForTimeout(1500);
        for (let round = 0; round < 8; round++) {
          const closed = page.locator('.ag-room .th-item button[aria-expanded="false"]');
          if ((await closed.count()) === 0) break;
          await closed.first().click();
          await page.waitForTimeout(400);
        }
        const rows = await page.locator('.ag-room .th-item').evaluateAll((items) =>
          items.map(
            (item) =>
              // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
              `[${item.getAttribute('data-kind')}] ${(item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`,
          ),
        );
        say(`— ${label}`);
        for (const row of rows) say(`  ${row.slice(0, 700)}`);
        await shot(`30-${label}`);
        await leakCheck(label);
      };
      await page.locator('.ch-tile-hit').click();
      await dump('chief');
      await openResearch();
      await dump('research');
    } else if (step === 'switch') {
      // No turn: each conversation is still drawn after a trip to the other section.
      const trip = async (label: string): Promise<void> => {
        await page.waitForTimeout(1500);
        const before = await page.locator('.ab-row').count();
        await page.getByRole('tab', { name: 'Code' }).click();
        await page.locator('#section-agents[hidden]').waitFor({ state: 'attached' });
        await page.getByRole('tab', { name: 'Agents' }).click();
        await page.waitForTimeout(1500);
        const after = await page.locator('.ab-row').count();
        say(`  ${label}: ${before} rows before, ${after} after`);
        check(`${label}: drawn again after Code and back`, after >= before && after > 0);
      };
      await openResearch();
      await trip('the specialist');
      await shot('20-after-switch');
      await page.locator('.ch-tile-hit').click();
      await trip('the chief');
    } else if (step === 'chief') await chief();
    else if (step === 'specialist') await specialist();
    else if (step === 'message') await message();
    else if (step === 'delegate') await delegate();
    else if (step === 'remember') await remember();
    else if (step === 'browser') await browser();
    else if (step === 'routine') await routine();
    else if (step === 'reading') await reading();
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`STOPPED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await page?.screenshot({ path: join(shots, `zz-stopped-${current}.png`) }).catch(() => undefined);
} finally {
  clearInterval(watchdog);
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  server.close();
  say(`turns recorded in ${dataDir}: ${turnsRecorded()}`);
}
process.exit(failed ? 1 : 0);
