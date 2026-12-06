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
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  },
});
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

// The page the agent is asked about, from a folder of its own.
const siteDir = join(tmpdir(), 'complot-live', 'site');
mkdirSync(siteDir, { recursive: true });
const TITLE = 'Harbor Lantern Notes';
const pageFile = join(siteDir, 'index.html');
writeFileSync(
  pageFile,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${TITLE}</title></head><body><h1>Tide table</h1><p>High water at 06:40.</p></body></html>`,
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

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';
const row = () => page.locator('.ag-row').first();

async function start(): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
    env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: dry ? '1' : '0' },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
  });
}

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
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

/** The specialist's conversation, when there is one. */
async function openResearch(): Promise<void> {
  const research = page.locator('.ag-row[data-agent]', { hasText: 'Research' }).first();
  if ((await research.count()) === 0) return;
  await research.locator('.ag-row-hit').click();
  await page.locator('.ag-head-name', { hasText: 'Research' }).waitFor({ timeout: 15_000 });
}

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

/** A specialist below the chief. One turn. */
async function specialist(): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await pickModel(form);
  await form.getByLabel('Name').fill('Research');
  await form.getByLabel('Role').fill('Finds and checks facts');
  await form.getByLabel('Instructions').fill('Answer in one short sentence.');
  await form.locator('[data-action="create"]').click();
  await page.locator('.ag-row[data-agent]').first().waitFor({ timeout: 30_000 });
  const outcome = await settle(false);
  const said = await bubbles();
  say(`the specialist: ${JSON.stringify(said)} · states: ${outcome.states.join(', ')}`);
  record('specialist', '(its first turn)', 'a specialist joins below the chief', {
    answer: said.join(' / ').slice(0, 200),
    states: outcome.states,
  });
  check('the specialist greeted', said.length > 0);
  check('the roster showed it working', outcome.states.includes('working'));
  await leakCheck('specialist made');
  await shot('11-specialist');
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
  await card.locator('.ch-deleg-chip').click();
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
      throw new Error(`No model matches "${values.model}". Nothing was sent.`);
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
  await page.locator('[data-control="computer"]').click();
  await send(dry ? `call complot-browser.navigate {"url":"${siteUrl}"}` : prompt);
  const outcome = await settle(true);
  const said = await bubbles();
  record('browser', prompt, 'its browser, the computer tab, the title', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  check('the answer names the title', dry || (said.at(-1) ?? '').includes(TITLE));
  const title = ((await page.locator('.ag-page-title').textContent()) ?? '').trim();
  check('the computer tab shows the page', title === TITLE);
  await shot('03-browser');
  await page.locator('[data-action="take-over"]').first().click();
  await page.locator('.ag-computer[data-held]').waitFor({ timeout: 15_000 });
  await shot('03-taken-over');
  await page.locator('[data-action="hand-back"]').click();
  await page.locator('.ag-computer[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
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

try {
  await start();
  for (const step of steps) {
    current = step;
    say(`— step ${step}`);
    if (step === 'look') await look();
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
        await page.locator('[data-section="agents"]').waitFor({ state: 'hidden' });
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
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`STOPPED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await page?.screenshot({ path: join(shots, `zz-stopped-${current}.png`) }).catch(() => undefined);
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  server.close();
}
process.exit(failed ? 1 : 0);
