/**
 * The one tiny live check of the Agents interface: with an installed coding
 * tool in the real app, an agent is made through the dialog on the model and
 * effort named here (pick the cheapest and the lowest the tool offers), says
 * hello with its first turn, and answers one short message. Two messages go
 * to the tool; nothing is approved on the person's behalf. The options the
 * tool offers are printed in its own words before anything is sent, and when
 * the model or the effort asked for is not among them nothing is sent at all.
 * Spends a little of the tool's own quota: run it by hand.
 *
 *   node scripts/agents-ui-live.ts --provider <id> --model <part of its name> [--effort <value>]
 *                                  [--out <folder>] [--no-build]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fillAgent, openRuns } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    out: { type: 'string', default: join(ROOT, '.tmp', 'live') },
    'no-build': { type: 'boolean', default: false },
  },
});
const say = (text: string) => process.stdout.write(`${text}\n`);
const provider = values.provider;
const wanted = values.model;
if (provider === undefined || wanted === undefined) {
  process.stderr.write('Give --provider and --model\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'agents-ui-live-'));
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
  env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: provider === 'demo' ? '1' : '0' },
});
const room = '.ag-room';
const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${name}.png`) });
  say(`  ${name}.png`);
};

/** Waits for the turn to end, or for the tool to ask for something. */
async function settled(): Promise<'done' | 'asks'> {
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  return Promise.race([
    page
      .waitForSelector(`${room}:not([data-busy])`, { timeout: 240_000 })
      .then(() => 'done' as const),
    page.waitForSelector('.th-request', { timeout: 240_000 }).then(() => 'asks' as const),
  ]);
}

const bubbles = (): Promise<string[]> => page.locator('.ab-agent .ab-bubble').allInnerTexts();

let code = 0;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
  });
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await openRuns(form);
  const control = form.locator('[data-control="model"]');
  const list = page.getByRole('listbox');
  const open = async (): Promise<void> => {
    if (!(await list.isVisible())) await control.click();
    await list.waitFor();
  };

  // The dialog may open before the tool has answered: its control arrives when it has.
  await control.waitFor({ timeout: 120_000 });
  // The models, in the tool's own words.
  await open();
  const option = list.getByRole('option');
  await option.first().waitFor({ timeout: 120_000 });
  const models = await option.evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  say(`models offered: ${models.map((model) => model.label).join(' · ')}`);
  const pick = models.find(
    (model) =>
      !model.off && `${model.label} ${model.id}`.toLowerCase().includes(wanted.toLowerCase()),
  );
  if (pick === undefined)
    throw new Error(`No model offered matches "${wanted}". Nothing was sent.`);
  await list.locator(`[data-option="${pick.id}"]`).click();
  await list.waitFor({ state: 'hidden' });

  // Its effort-like control, when the model has one.
  await open();
  const levels = page.getByRole('radiogroup').getByRole('radio');
  await levels
    .first()
    .waitFor({ timeout: 3000 })
    .catch(() => undefined);
  const offered = await levels.evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-value') ?? ''),
  );
  const noun =
    offered.length === 0 ? null : await page.getByRole('radiogroup').getAttribute('aria-label');
  say(
    offered.length === 0 ? 'no effort control for this model' : `${noun}: ${offered.join(' · ')}`,
  );
  if (values.effort !== undefined) {
    if (!offered.includes(values.effort)) {
      throw new Error(`"${values.effort}" is not offered. Nothing was sent.`);
    }
    await page.getByRole('radiogroup').locator(`[data-value="${values.effort}"]`).click();
  }
  if (await list.isVisible()) await page.keyboard.press('Escape');
  await list.waitFor({ state: 'hidden' });
  await form.waitFor();

  await fillAgent(form, {
    name: 'Pilot',
    role: 'Live check',
    say: 'Answer in at most five words. Use no tools.',
  });
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
  await shot('live-01-create');

  // Message one: the hello the agent starts with.
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(room);
  const first = await settled();
  await shot('live-02-hello');
  say(`first turn: ${first} · ${JSON.stringify(await bubbles())}`);
  if (first === 'asks')
    throw new Error('The tool asked for something on the first turn; stopped there.');

  // Message two.
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText('Reply with the single word: ready');
  await page.keyboard.press('Enter');
  const second = await settled();
  await shot('live-03-reply');
  say(`second turn: ${second} · ${JSON.stringify(await bubbles())}`);
  say(
    `in the header: ${(await page.locator(`${room} .ag-head-model button`).first().getAttribute('aria-label')) ?? ''}`,
  );
  say(
    `roster: ${((await page.locator('.ag-row').first().textContent()) ?? '').replaceAll('\n', ' · ')}`,
  );
} catch (error) {
  code = 1;
  say(error instanceof Error ? error.message : String(error));
  await page.screenshot({ path: join(out, 'live-zz-stopped.png') }).catch(() => undefined);
} finally {
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  removeDir(work);
}
process.exit(code);
