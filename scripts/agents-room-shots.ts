/**
 * How an agent's work reads in the real Agents room, built and run with the demo tool and a
 * stand-in shop on this machine (`shop.test`, nothing real): an ask settled (Allow once, the
 * page it allowed opened right under it), a turn of step-and-"Done." pairs (one line of work
 * and one answer), and a routine run four times with nothing to tell (one block). Pictures at
 * 1280×800 and 720×600, dark English and light Spanish unless asked; throwaway data in `.tmp/`.
 *
 *   node scripts/agents-room-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 *                                     [--dump]
 *
 * `--dump` also prints the rows the room draws, as text.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type StandInShop, serveShop, shopSwitch } from './lib/standin-shop.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    dump: { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const room = '.ag-room';
const card = `${room} .th-request`;
const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** The words the person writes (and a routine's instruction), and the calls the demo tool makes. */
export function roomCalls(shop: StandInShop): Record<string, string> {
  const home = `${shop.named}/`;
  return {
    // Woken by the Allow (in either language: the ask's title follows these words): it goes on
    // and opens the page it asked for.
    'allowed your earlier request': call('navigate', { url: home }),
    'Open the shop': call('navigate', { url: home }),
    // A message after every step, as some models do: scroll and wait in turn on the open page.
    'Read the reviews': [
      call('read', {}),
      call('scroll', { direction: 'down' }),
      call('wait', { ms: 200 }),
      call('scroll', { direction: 'down' }),
      call('wait', { ms: 200 }),
      call('scroll', { direction: 'down' }),
      call('read', {}),
    ].join('\n'),
    // A routine's check of the open page: nothing to tell.
    'Look at the orders page': call('read', {}),
  };
}

const THEMES = ['dark', 'light'] as const;
const LANGUAGES = ['en', 'es'] as const;
const pairs: readonly (readonly [(typeof THEMES)[number], (typeof LANGUAGES)[number]])[] =
  values.theme !== undefined || values.language !== undefined
    ? [
        [
          (values.theme as (typeof THEMES)[number] | undefined) ?? 'dark',
          (values.language as (typeof LANGUAGES)[number] | undefined) ?? 'en',
        ],
      ]
    : [
        ['dark', 'en'],
        ['light', 'es'],
      ];

const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    allow: 'Allow',
    more: 'More for',
    runNow: 'Run now',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    allow: 'Permitir',
    more: 'Más de',
    runNow: 'Ejecutar ahora',
  },
} as const;

async function idle(page: Page): Promise<void> {
  await page.locator(`${room}[data-busy]`).waitFor({ state: 'detached', timeout: 90_000 });
  await page.waitForTimeout(300);
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page
    .locator(`${room}[data-busy]`)
    .waitFor({ timeout: 15_000 })
    .catch(() => undefined);
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
      win.setAlwaysOnTop(true);
      win.focus();
    },
    { width, height },
  );
}

async function settle(page: Page, ms = 600): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

/** The rows the room draws, as text: one line each. */
async function rows(page: Page): Promise<string> {
  return page.evaluate((selector) => {
    const scroll = document.querySelector(`${selector} .th-scroll`);
    if (scroll === null) return '';
    const lines: string[] = [];
    for (const row of scroll.querySelectorAll('.th-item')) {
      // As drawn: what is folded away or hidden is not read.
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point
      const text = (row as HTMLElement).innerText.replace(/\s*\n\s*/g, ' | ').trim();
      if (text !== '') lines.push(`  ${row.className.replace(/\s+/g, '.')}: ${text}`);
    }
    return lines.join('\n');
  }, room);
}

if (!values['no-build']) buildApp();
const index = join(out, 'index.txt');
writeFileSync(
  index,
  'How an agent’s work reads in the real Agents room (demo tool, stand-in shop): <scene>-<theme>-<language>-<size>.png\n' +
    'Sizes: 1280 = 1280×800 window, 720 = 720×600 window.\n\n',
);

for (const [theme, language] of pairs) {
  const w = WORDS[language];
  const work = mkdtempSync(join(ROOT, '.tmp', 'room-shots-'));
  const shop = await serveShop();
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
    },
    switches: [shopSwitch()],
    env: {
      COMPLOT_TEST_ASK_WAIT_MS: '4000',
      COMPLOT_TEST_DEMO_CALLS: JSON.stringify(roomCalls(shop)),
    },
  });
  const shots: { scene: string; about: string; at: () => Promise<void> }[] = [];
  try {
    say(`${theme} ${language}`);
    await resize(app, 1280, 800);
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel(w.name, { exact: true }).fill('Scout');
    await form.getByLabel(w.role, { exact: true }).fill(language === 'es' ? 'Compras' : 'Shopping');
    await form.getByLabel(w.instructions).fill('Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.locator('.ag-head-name').waitFor();
    await idle(page);

    // 1. An ask settled: Allow once, and the page it allowed opens.
    await send(page, 'Open the shop');
    await page.locator(card).waitFor({ timeout: 30_000 });
    await idle(page);
    await page.locator(`${card} .th-request-actions button`).first().click();
    await page.locator(card).waitFor({ state: 'detached', timeout: 15_000 });
    await page
      .locator(`${room}[data-busy]`)
      .waitFor({ timeout: 15_000 })
      .catch(() => undefined);
    await idle(page);
    if (values.dump) say(`after the ask:\n${await rows(page)}`);
    const ask = async (): Promise<void> => {
      await page
        .locator(`${room} .th-scroll`)
        .evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    };
    shots.push({
      scene: 'ask',
      about:
        'an ask settled with Allow: one row "Allowed once · Open shop.test?"; the page it allowed, opened right under it, is not drawn again; no "Your answer" bubble',
      at: ask,
    });
    for (const size of [
      [1280, 800],
      [720, 600],
    ] as const) {
      await resize(app, size[0], size[1]);
      await settle(page);
      await ask();
      await settle(page, 300);
      const name = `ask-${theme}-${language}-${size[0]}`;
      await page.screenshot({ path: join(out, `${name}.png`) });
      appendFileSync(index, `${name}.png  ${shots[0]?.about}\n`);
      say(`  ${name}`);
    }
    await resize(app, 1280, 800);

    // 2. A message after every step.
    await send(page, 'Read the reviews');
    await idle(page);
    if (values.dump) say(`after the steps:\n${await rows(page)}`);
    for (const size of [
      [1280, 800],
      [720, 600],
    ] as const) {
      await resize(app, size[0], size[1]);
      await settle(page);
      await ask();
      await settle(page, 300);
      const name = `chatter-${theme}-${language}-${size[0]}`;
      await page.screenshot({ path: join(out, `${name}.png`) });
      appendFileSync(
        index,
        `${name}.png  a "Done." after each of seven steps (read, scroll and wait in turn): one line of work, no "Done." bubble between the steps\n`,
      );
      say(`  ${name}`);
      // Opened: the steps, each once with a count.
      await page.locator(`${room} .th-work[data-reading] > .th-row[data-group]`).last().click();
      await settle(page);
      await ask();
      await settle(page, 300);
      const opened = `chatter-open-${theme}-${language}-${size[0]}`;
      await page.screenshot({ path: join(out, `${opened}.png`) });
      appendFileSync(
        index,
        `${opened}.png  the same, opened: the steps with their counts, no "Done." among them\n`,
      );
      say(`  ${opened}`);
      await page.locator(`${room} .th-work[data-reading] > .th-row[data-group]`).last().click();
    }
    await resize(app, 1280, 800);

    // 3. A routine run four times with nothing to tell.
    await page.locator('[data-control="details"]').click();
    await page
      .locator('[data-section="routines"]')
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.locator('[data-action="new-routine"]').click();
    const routineForm = page.locator('.ag-routine-form');
    await routineForm
      .locator('input')
      .first()
      .fill(language === 'es' ? 'Revisar pedidos' : 'Order check');
    await routineForm
      .locator('textarea')
      .fill('Look at the orders page and tell me only what changed.');
    await routineForm.locator('[data-action="save-routine"]').click();
    const routine = page.locator('.ag-routine');
    await routine.waitFor();
    for (let run = 0; run < 4; run++) {
      await routine.locator(`button[aria-label^="${w.more}"]`).click();
      await page.getByRole('menuitem', { name: w.runNow }).click();
      await page
        .locator(`${room}[data-busy]`)
        .waitFor({ timeout: 15_000 })
        .catch(() => undefined);
      await idle(page);
    }
    await page.locator('[data-control="details"]').click();
    if (values.dump) say(`after the routine:\n${await rows(page)}`);
    for (const size of [
      [1280, 800],
      [720, 600],
    ] as const) {
      await resize(app, size[0], size[1]);
      await settle(page);
      await ask();
      await settle(page, 300);
      const name = `quiet-${theme}-${language}-${size[0]}`;
      await page.screenshot({ path: join(out, `${name}.png`) });
      appendFileSync(
        index,
        `${name}.png  a routine run four times with nothing to tell: one block (name · 4 checks · since …), then the latest run: its one step and its answer\n`,
      );
      say(`  ${name}`);
    }
  } finally {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    await shop.close();
    removeDir(work);
  }
}
say(`Pictures in ${out}`);
