/**
 * Codex's Persistent in the effort box of the model picker, in the real built app in the
 * owner's look (1920 × 1032, dark, Translucent, warm accent): a Codex model that has the mode,
 * off and on, the chip at rest while it is on, a Codex model without it, and another tool.
 *
 *   node scripts/persistent-shots.ts --out <folder> [--language en|es] [--no-build]
 *
 * Codex is never started. Its driver plays a recording (`COMPLOT_TEST_CODEX_REPLAY`): the
 * `one-word` recording, with the model list the installed tool (0.179.0) gave, kept in
 * `persistent-catalog`, in the place of its own. The other tool is the scripted one. The app's
 * data and the recording live in a new folder under this tree's `.tmp/`.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    language: { type: 'string', default: 'en' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const LANGUAGE = values.language === 'es' ? 'es' : 'en';
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
const say = (line: string): void => void process.stdout.write(`${line}\n`);

const chunks = join(ROOT, 'out', 'main', 'chunks');
const plays = readdirSync(chunks).some((name) =>
  readFileSync(join(chunks, name), 'utf8').includes('COMPLOT_TEST_CODEX_REPLAY'),
);
if (!plays) {
  process.stderr.write('This build cannot play a recording, and Codex itself is never started\n');
  process.exit(1);
}

// ---------------------------------------------------------------- the recording

interface Line {
  readonly conn: number;
  readonly dir: 'in' | 'out';
  readonly msg: Record<string, unknown>;
}
const fixture = (name: string): Line[] =>
  readFileSync(join(ROOT, 'src/host/sessions/drivers/codex/fixtures', `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Line);

/** The answer to `method` in a recording: the reply to the first request of that name. */
function answerTo(lines: readonly Line[], method: string): Line | undefined {
  const asked = lines.find((line) => line.dir === 'out' && line.msg.method === method);
  return lines.find(
    (line) =>
      line.conn === asked?.conn &&
      line.dir === 'in' &&
      line.msg.method === undefined &&
      line.msg.id === asked?.msg.id,
  );
}

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'persistent-shots-'));
const recording = join(work, 'recording.jsonl');
{
  const lines = fixture('one-word');
  const models = answerTo(fixture('persistent-catalog'), 'model/list');
  const own = answerTo(lines, 'model/list');
  if (models === undefined || own === undefined) throw new Error('no model list recorded');
  (own.msg as { result: unknown }).result = models.msg.result;
  writeFileSync(recording, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
}

// ---------------------------------------------------------------- the app

const SETTINGS = {
  'appearance.theme': 'dark',
  'appearance.material': 'translucent',
  'appearance.accent': 'custom',
  'appearance.accentColor': '#e07a3f',
  'appearance.backdropColor': 'accent',
  'general.language': LANGUAGE,
  'code.lastProvider': 'codex',
  'code.lastControls': { codex: { model: 'gpt-6.3-astra' } },
} as const;
const problems: string[] = [];

/** The window as the screen shows it, its material included. */
async function shot(app: ElectronApplication, page: Page, name: string): Promise<void> {
  await page.waitForTimeout(700);
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    const handle = win.getMediaSourceId().split(':')[1];
    const source = sources.find((entry) => entry.id.split(':')[1] === handle);
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  const file = join(out, `${LANGUAGE}-${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`picture ${LANGUAGE}-${name}${png === null ? ' (page only)' : ''}`);
}

/** The same moment close up: the picker, or the message box, as the page draws it. */
async function close(page: Page, name: string, selector: string): Promise<void> {
  await page
    .locator(selector)
    .first()
    .screenshot({ path: join(out, `${LANGUAGE}-${name}-close.png`) });
  say(`picture ${LANGUAGE}-${name}-close`);
}

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: SETTINGS,
  env: { COMPLOT_PROVIDERS: 'codex,demo', COMPLOT_TEST_CODEX_REPLAY: recording },
});
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
    problems.push(message.text());
  }
});
let failed = false;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  const chip = page.locator('.code-main [data-control="model"]');
  await chip.waitFor({ timeout: 30_000 });
  const picker = page.locator('.composer-picker');
  const mode = picker.locator('.effort-mode');
  const open = async (): Promise<void> => {
    if ((await picker.count()) === 0) await chip.click();
    await picker.locator('.composer-effort').waitFor({ timeout: 15_000 });
  };

  // A Codex model that has the mode: off.
  await open();
  await mode.waitFor({ timeout: 15_000 });
  say(
    `mode row: "${((await mode.textContent()) ?? '').trim()}" checked=${await mode.getAttribute('aria-checked')}`,
  );
  await shot(app, page, '1-codex-model-with-it-off');
  await close(page, '1-codex-model-with-it-off', '.composer-picker');

  // On: the track is held and the pair above reads the mode.
  await mode.click();
  await picker.locator('.effort-slider[data-held]').waitFor({ timeout: 15_000 });
  say(`on: level reads "${((await picker.locator('.effort-level').textContent()) ?? '').trim()}"`);
  await shot(app, page, '2-codex-model-with-it-on');
  await close(page, '2-codex-model-with-it-on', '.composer-picker');

  // At rest, the chip says it.
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached', timeout: 10_000 });
  say(`chip at rest: "${((await chip.textContent()) ?? '').replace(/\s+/g, ' ').trim()}"`);
  await shot(app, page, '3-chip-at-rest-while-on');
  await close(page, '3-chip-at-rest-while-on', '.code-main .composer');

  // A Codex model without it: no such row, and the level is in force again.
  await open();
  await picker.locator('[data-option="gpt-6.2-sol"]').click();
  await page.waitForTimeout(900);
  await open();
  say(
    `another model: mode rows ${await mode.count()}, level "${((await picker.locator('.effort-level').textContent()) ?? '').trim()}"`,
  );
  if ((await mode.count()) !== 0) throw new Error('a model without the mode shows its row');
  await shot(app, page, '4-codex-model-without-it');
  await close(page, '4-codex-model-without-it', '.composer-picker');

  // Back on the model that has it: the mode that was dropped stays off.
  await picker.locator('[data-option="gpt-6.3-astra"]').click();
  await page.waitForTimeout(900);
  await open();
  await mode.waitFor({ timeout: 15_000 });
  const back = await mode.getAttribute('aria-checked');
  say(`back on the first model: checked=${back}`);
  if (back !== 'false') throw new Error('a dropped mode came back with its model');

  // Another tool: no such row.
  await picker.locator('[data-provider="demo"]').click();
  await picker.locator('[data-option]').first().waitFor({ timeout: 15_000 });
  await picker.locator('[data-option]').first().click();
  await page.waitForTimeout(900);
  await open();
  say(`another tool: mode rows ${await mode.count()}`);
  if ((await mode.count()) !== 0) throw new Error('another tool shows the row');
  await shot(app, page, '5-another-tool');
  await close(page, '5-another-tool', '.composer-picker');
} catch (error) {
  failed = true;
  say(`FAILED: ${String(error).split('\n')[0]}`);
  await page.screenshot({ path: join(out, `${LANGUAGE}-failed.png`) }).catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  removeDir(work);
}
for (const problem of problems) say(`page problem: ${problem}`);
if (failed || problems.length > 0) process.exit(1);
say('done');
