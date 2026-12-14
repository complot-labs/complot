/**
 * How an agent's work reads, case by case: the dev page `#/dev/agents/reading`
 * (recorded items drawn through the real presentation of an agent's room),
 * pictured in both themes and both languages, in a 1280×800 window, a 720×600
 * window and a 320 px column, closed and opened. Throwaway data in `.tmp/`.
 *
 *   node scripts/agents-reading-shots.ts --out <folder> [--no-build] [--app <build folder>]
 *     [--theme dark|light] [--language en|es] [--case <id>] [--size 1280|720|320]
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
    size: { type: 'string' },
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
      'twelve quiet runs as one line (name · 12 checks · since …; at 320 since when goes to a second line, the count stays) with the latest answer, then a run with news: its bell line, no bubble saying it again; opened, the earlier answers oldest first, and Jump to latest in the place and look it has in Code, clear of the text',
    open: '.ab-marker[data-fold] .ab-marker-chip',
  },
  {
    id: 'steps',
    about:
      'a turn of thirteen steps as one line (the site icon, Browsed <site>, the time); opened, one glyph per kind of act, the site icon before the site name, no empty thoughts, times in one column; at 320 a row with a target puts it whole on a second line (Searched the page for / First order), a name alone takes two lines at most, nothing is cut to a letter',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'asks',
    about:
      'an ask put five times and tries that waited on it: one line; opened, one ask row (Allowed once · Asked 5 times, then Open <site>?) with the tries behind it, no red; the page it allowed, opened right under it, is not drawn again (one act once); at 320 the question goes to a second line',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'chatter',
    about:
      'a message after every step (eleven step-and-Done pairs, scroll and wait in turn): one line of work and one answer; opened, Scrolled the page 6 times and Waited for the page 5 times (their counts kept at 320), no Done bubbles',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'live',
    about:
      'a run under way: the step under way in one line (Reading <site>), the steps done behind a count; the face beside it works, the earlier turns rest',
  },
  {
    id: 'states',
    about:
      'the character in each state with what its hover says (at rest, thinking, Reading <site> when a step is under way, waiting, finished, failed, asleep), the same inset on every side; the line above the field reads from the same words (Reading <site>, Waits for your answer), over the real field',
  },
  {
    id: 'failed',
    about:
      'a routine run that failed: the step says what it could not do (Could not open <site>), no Failed beside it; the worried face; under it why, in the second ink, and Retry, no time, no model',
  },
  {
    id: 'watch',
    about:
      'a watch woke it (Gmail · 3 new · time): Gmail: read 3 messages, the bell line, no bubble saying it again; then a reminder that came due: a bell line in the first ink with its words and its time, the bubble that repeated it not drawn',
  },
  {
    id: 'ended',
    about:
      "a routine that ended (name ended · reason, Start again, its time on the steps' time column, none when the mark above shows the same minute) closing the turn's work; last words that only said the end again (all four orders are in, I stopped checking) folded into that work; the bell that said the same is not drawn; later a watch that ended; at 720 and 320 in Spanish the action and time stay at the end of the first line, the reason wraps under the name",
  },
  {
    id: 'thought',
    about:
      'two settled turns that thought: one whose only work is a thought reads “Thought for 4.2 s”, the model’s own words behind it and never on the row; one with a thought among its steps closes to what it did; opened, that thought reads “Thought for 2.6 s” among the steps',
    open: '.th-work[data-reading] > .th-row[data-group]',
  },
  {
    id: 'keep',
    about:
      'is a temporary routine still wanted: the words above say why and the card joins their run (one face), it only asks (Keep “name”?, ES ¿Mantener «name»?); later, under its own time mark and face, one already answered (Kept · name)',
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
    'Sizes: 1280 = 1280×800 window, 720 = 720×600 window, 320 = the 320 px column.\n' +
    'At 320 a step row with a target wraps: the target moves whole to a second line, the count stays on the first; two lines at most, then the target is cut at its end with the full title on hover. A step name alone takes two lines at most. A folded run of quiet checks keeps its count and says since when on a second line. The ended line keeps Start again as an icon with its label on hover.\n\n',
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
        if (values.size !== undefined && values.size !== size.name) continue;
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
