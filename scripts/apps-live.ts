/**
 * The live check of the Apps catalogue with one installed coding tool, in the
 * real built app: an agent is made on the model asked for (a free one), GitHub
 * is found by search in Settings › Apps and connected with a pasted key (to a
 * local stand-in of its server on 127.0.0.1; the key is invented), switched on
 * for that agent, and the agent is asked how many tasks it has there. The
 * stand-in records which tools were called and with what key. Then Shopify is
 * connected through an invented store's own app (a local stand-in of its Admin
 * API) and the agent is asked how many orders the store has. Three turns: the
 * agent's greeting (and, if it asks something, one answer) and the two
 * questions.
 * Every turn is added to `.tmp/live-ledger.jsonl`. Spends the tool's own quota:
 * run it by hand, never from a test.
 *
 *   node scripts/apps-live.ts --provider opencode --model "<part of its name>" [--no-build]
 */
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fillAgent, openRuns } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { startKeyStandIn } from './lib/standin-key.ts';
import { startShopifyStandIn } from './lib/standin-shopify.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider ?? '';
const wanted = values.model ?? '';
if (!/^[a-z]+$/.test(provider) || wanted === '') {
  process.stderr.write('Give --provider <id> and --model <part of its name>\n');
  process.exit(2);
}
const say = (text: string): void => void process.stdout.write(`${text}\n`);
const out = resolve(values.out ?? join(ROOT, '.tmp', 'live-shots', 'apps', provider));
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');

const KEY = 'invented-live-key-7a51';
const server = await startKeyStandIn({ name: 'GitHub stand-in', key: KEY });
const CLIENT = 'invented-live-client-3f20';
const SECRET = 'invented-live-secret-9c4e';
const shop = await startShopifyStandIn([
  { domain: 'harbor-goods.myshopify.com', clientId: CLIENT, secret: SECRET },
]);
// The app's data folder lives in this tree's own .tmp, never beside an installed copy's.
const work = mkdtempSync(join(ROOT, '.tmp', 'apps-live-'));
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
  env: {
    COMPLOT_PROVIDERS: provider,
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ github: server.url, shopify: shop.origin }),
  },
});
const room = '.ag-room';
let turns = 0;
let modelLabel = '';
const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${name}.png`) });
  say(`  ${name}.png`);
};
const record = (step: string, prompt: string, why: string, outcome: object): void => {
  appendFileSync(
    ledger,
    `${JSON.stringify({
      at: new Date().toISOString(),
      section: 'apps',
      tool: provider,
      model: modelLabel,
      effort: null,
      step,
      prompt,
      why,
      turns: 1,
      total: turns,
      ...outcome,
    })}\n`,
  );
};

async function settled(): Promise<'done' | 'asks'> {
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  return Promise.race([
    page
      .waitForSelector(`${room}:not([data-busy])`, { timeout: 240_000 })
      .then(() => 'done' as const),
    page.waitForSelector('.th-request', { timeout: 240_000 }).then(() => 'asks' as const),
  ]);
}
const lastSaid = async (): Promise<string> =>
  ((await page.locator('.ab-agent .ab-bubble').allInnerTexts()).at(-1) ?? '').trim();

async function createAgent(name: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  // The words first, then the model: Escape on an open list would close the form.
  await fillAgent(form, {
    name,
    role: 'Keeps the task list',
    say: 'Answer in one short sentence. Use your apps when asked about tasks.',
  });
  await openRuns(form);
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  await control.click();
  const list = page.getByRole('listbox');
  const option = list.getByRole('option');
  await option.first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const models = await option.evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  const pick = models.find(
    (model) =>
      !model.off && `${model.label} ${model.id}`.toLowerCase().includes(wanted.toLowerCase()),
  );
  if (pick === undefined)
    throw new Error(`No model offered matches "${wanted}". Nothing was sent.`);
  modelLabel = pick.label;
  await list.locator(`[data-option="${pick.id}"]`).click();
  await list.waitFor({ state: 'hidden' });
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  turns += 1;
  const first = await settled();
  record('hello', '(the agent is made and greets)', 'an agent to run the check with', {
    outcome: first,
    said: await lastSaid(),
  });
  if (first === 'asks') {
    // A greeting may come as a question: answered once in the person's own words.
    const reply = 'Nothing yet, I will add tasks later.';
    await page.locator('.th-request-field input').last().fill(reply);
    await page.getByRole('button', { name: 'Send answer' }).last().click();
    turns += 1;
    const next = await settled();
    record('hello-answer', reply, 'the greeting asked a question', {
      outcome: next,
      said: await lastSaid(),
    });
    if (next === 'asks') throw new Error('The tool asked again after its question was answered.');
  }
}

async function ask(prompt: string): Promise<'done' | 'asks'> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(prompt);
  await page.keyboard.press('Enter');
  turns += 1;
  return settled();
}

let code = 0;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await createAgent('Tally');

  // Settings › Apps: find GitHub by search, connect it with a key, switch it on for Tally.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  const settings = page.locator('.settings');
  await settings.getByRole('searchbox').fill('github');
  await settings.locator('.ag-cell[data-service="github"]').click();
  const card = settings.locator('.ag-page[data-service="github"]');
  await card.locator('input[type="password"]').fill(KEY);
  await card.locator('[data-action="connect-key"]').click();
  await card.locator('[data-held][data-state="connected"]').waitFor({ timeout: 20_000 });
  await card.locator('[data-block="who"] .ui-collapse-trigger').click();
  await card.getByRole('switch', { name: 'Tally' }).click();
  await page.mouse.move(640, 3);
  await shot('apps-live-01-connected');
  await page.keyboard.press('Escape');

  const prompt = 'How many open tasks do I have in GitHub? Use the GitHub app.';
  const before = server.calls.length;
  const result = await ask(prompt);
  const called = server.calls.slice(before);
  const said = await lastSaid();
  // The steps opened, so the picture itself shows the app's tool was called.
  for (const group of await page.locator(`${room} .ab-work .th-row[data-group]`).all()) {
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  }
  const call = page.locator(`${room} .ab-work .th-work-item > .th-row`, { hasText: 'list_tasks' });
  if ((await call.count()) > 0 && (await call.last().getAttribute('aria-expanded')) !== 'true') {
    await call.last().click();
  }
  await page.mouse.move(640, 3);
  await page.waitForTimeout(400);
  await shot('apps-live-02-answer');
  say(`turn: ${result} · tools the stand-in saw: ${JSON.stringify(called)} · said: ${said}`);
  record('call', prompt, "the agent calls a key app's tool through the hub", {
    outcome: result,
    toolsCalled: called,
    keySeen: server.seen.at(-1) === `Bearer ${KEY}`,
    said,
  });
  if (!called.includes('list_tasks')) code = 1;

  // Shopify, through the store's own app: its address, client ID and secret, all invented.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await settings.getByRole('searchbox').fill('shopify');
  await settings.locator('.ag-cell[data-service="shopify"]').click();
  const store = settings.locator('.ag-page[data-service="shopify"]');
  const form = store.locator('[data-form="store"]');
  await form.locator('[data-field="address"]').fill('harbor-goods');
  await form.locator('[data-field="clientId"]').fill(CLIENT);
  await form.locator('[data-field="secret"]').fill(SECRET);
  await form.locator('[data-action="connect-store"]').click();
  await store.locator('[data-held][data-state="connected"]').waitFor({ timeout: 20_000 });
  await store.locator('[data-block="who"] .ui-collapse-trigger').click();
  await store.getByRole('switch', { name: 'Tally' }).click();
  await page.mouse.move(640, 3);
  await shot('apps-live-03-store');
  await page.keyboard.press('Escape');

  const orders = 'How many orders are in my Shopify store? Use the Shopify app.';
  const first = shop.calls.length;
  const answer = await ask(orders);
  const operations = shop.calls.slice(first);
  const told = await lastSaid();
  for (const group of await page.locator(`${room} .ab-work .th-row[data-group]`).all()) {
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  }
  await page.mouse.move(640, 3);
  await page.waitForTimeout(400);
  await shot('apps-live-04-orders');
  say(`turn: ${answer} · operations the store saw: ${JSON.stringify(operations)} · said: ${told}`);
  record('store', orders, "the agent reads a store's orders through the app's own connector", {
    outcome: answer,
    operations,
    secretSent: shop.seen.includes(SECRET),
    said: told,
  });
  if (!operations.includes('ListOrders')) code = 1;
} catch (error) {
  code = 1;
  say(error instanceof Error ? error.message : String(error));
  await page.screenshot({ path: join(out, 'apps-live-zz-stopped.png') }).catch(() => undefined);
} finally {
  say(`turns: ${turns}; ledger: ${ledger}`);
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  await server.close();
  await shop.close();
  removeDir(work);
}
process.exit(code);
