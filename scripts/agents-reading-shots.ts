/**
 * How an agent's work reads, case by case: the dev page `#/dev/agents/reading`
 * (recorded items drawn through the real presentation of an agent's room),
 * pictured in both themes and both languages, in a 1280×800 window, a 720×600
 * window and a 320 px column, closed and opened. Throwaway data in `.tmp/`.
 *
 *   node scripts/agents-reading-shots.ts --out <folder> [--no-build] [--app <build folder>]
 *     [--theme dark|light] [--language en|es] [--case <id>]
 *
 * Pictures are named `<case>[-open]-<theme>-<language>-<1280|720|320>.png`, listed in index.txt.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    app: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    case: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const appDir = values.app === undefined ? undefined : resolve(values.app);
if (!values['no-build'] && appDir === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

/** What each case shows, and what opening it presses (a line, then the steps of a turn). */
const CASES: readonly { readonly id: string; readonly about: string; readonly open?: string }[] = [
  {
    id: 'routine',
    about:
      'a routine run: one line (glyph, name, time) and no instruction; opened, the instruction clamped with Show all and Open the routine',
    open: '.ab-marker-chip',
  },
  {
    id: 'quiet',
    about:
      'twelve quiet runs as one line (name · 12 checks · since …; the count gives way at 320) with the latest answer, then a run with news: its bell line, no bubble saying it again; opened, the earlier answers oldest first',
    open: '.ab-marker[data-fold] .ab-marker-chip',
  },
  {
    id: 'steps',
    about:
      'a turn of thirteen steps as one line (the site icon, Browsed <site>, the time); opened, one glyph per kind of act, the site icon before the site name, no empty thoughts, times in one column',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'asks',
    about:
      'an ask put five times and tries that waited on it: one line; opened, one ask row (Allowed once · … Asked 5 times) with the tries behind it, no red, the site opened once after the ask',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'chatter',
    about:
      'a message after every step (eleven step-and-Done pairs, scroll and wait in turn): one line of work and one answer; opened, Scrolled the page 6 times and Waited for the page 5 times, no Done bubbles',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'live',
    about:
      'a run under way: the step under way in one line (Reading <site>), the steps done behind a count',
  },
  {
    id: 'states',
    about:
      'the character in each state with what its hover says (at rest, thinking, in its browser, working, waiting, finished, failed, asleep); the line above the field while it works and while it waits',
  },
  {
    id: 'failed',
    about:
      'a routine run that failed: the step that failed says Failed once; under it why and Retry, no time, no model',
  },
  {
    id: 'watch',
    about:
      'a watch woke it (Mail · 3 new · time): Mail: read messages, the bell line, no bubble saying it again; then a reminder that came due: its line alone, the bubble that repeated it not drawn',
  },
  {
    id: 'ended',
    about:
      'a routine that ended (name ended · reason, Start again, its time in the time column) right above the final word that says more; the bell that said the same is not drawn; later a watch that ended',
  },
  {
    id: 'keep',
    about:
      'is a temporary routine still wanted: the words above say why, the card only asks (Keep “name”?); below it one already answered (Kept)',
  },
];

const SIZES = [
  { name: '1280', width: 1280, height: 800, column: 'full' },
  { name: '720', width: 720, height: 600, column: 'full' },
  { name: '320', width: 1280, height: 800, column: '320' },
] as const;

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
      // A covered window draws nothing.
      win.setAlwaysOnTop(true);
      win.focus();
    },
    { width, height },
  );
}

async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

const index = join(out, 'index.txt');
writeFileSync(
  index,
  'How an agent’s work reads (#/dev/agents/reading): <case>[-open]-<theme>-<language>-<size>.png\n' +
    'Sizes: 1280 = 1280×800 window, 720 = 720×600 window, 320 = the 320 px column.\n\n',
);
const shot = async (page: Page, name: string, about: string): Promise<void> => {
  await page.screenshot({ path: join(out, `${name}.png`) });
  appendFileSync(index, `${name}.png  ${about}\n`);
  say(`  ${name}`);
};

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  for (const language of ['en', 'es'] as const) {
    if (values.language !== undefined && values.language !== language) continue;
    const work = mkdtempSync(join(ROOT, '.tmp', 'reading-shots-'));
    const { app, page } = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'appearance.theme': theme, 'general.language': language },
      ...(appDir === undefined ? {} : { appDir }),
    });
    try {
      say(`${theme} ${language}`);
      for (const size of SIZES) {
        await resize(app, size.width, size.height);
        for (const entry of CASES) {
          if (values.case !== undefined && values.case !== entry.id) continue;
          await page.evaluate((chosen) => {
            sessionStorage.setItem('dev.reading', chosen);
            window.location.hash = '#/dev/agents/reading';
          }, `case=${entry.id}&width=${size.column}`);
          // A fresh page each time: what was opened for the last picture is not open in this one.
          await page.reload();
          await page.waitForSelector(`[data-reading-dev="${entry.id}"] .th-item`);
          // The line above the field comes in after a moment, as in the room.
          await settle(page, entry.id === 'states' ? 1800 : 700);
          const base = `${entry.id}-${theme}-${language}-${size.name}`;
          await shot(page, base, entry.about);
          if (entry.open !== undefined) {
            await page.locator(entry.open).last().click();
            await settle(page, 700);
            await shot(
              page,
              `${entry.id}-open-${theme}-${language}-${size.name}`,
              `${entry.about}, opened`,
            );
          }
        }
      }
    } finally {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
      removeDir(work);
    }
  }
}
say(`Pictures in ${out}`);
