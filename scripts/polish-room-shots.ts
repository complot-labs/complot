/**
 * The room the person reads first, pictured from the real built app with the demo tool and
 * throwaway data in `.tmp/`: a new agent's first answer (the demo tool's neutral line, never
 * its sample answer), and a dated routine that ended while the app was closed, whose line says
 * the date (the month and its day never part at a line's end). Two looks, one size each: dark
 * English at 1280×800 and light Spanish at 720×600.
 *
 *   node scripts/polish-room-shots.ts --out <folder> [--no-build] [--look dark-en|light-es]
 *
 * Pictures are named `<scene>-<theme>-<language>-<width>.png`; `index.txt` gets one line each.
 */
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { localDay, seedRoutines } from './lib/schedule-seed.ts';
import { closeApp, createAgent, idle, resize, room, settle } from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    look: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

const LOOKS = [
  { theme: 'dark', language: 'en', width: 1280, height: 800 },
  { theme: 'light', language: 'es', width: 720, height: 600 },
] as const;

const WORDS = {
  en: {
    role: 'Orders',
    routine: 'Ticket sale',
    instruction: 'Look whether concert tickets are left.',
    reason: 'While the sale lasts',
    ran: 'say Tickets are still on sale.',
  },
  es: {
    role: 'Pedidos',
    routine: 'Venta de entradas',
    instruction: 'Mira si quedan entradas para el concierto.',
    reason: 'Mientras dure la venta',
    ran: 'say Todavía quedan entradas.',
  },
} as const;

const SCENES = {
  'first-answer':
    'A new agent’s first answer from the demo tool: one neutral line in the screen’s language (“Hello. What should I start with?” / “Hola. ¿Con qué empiezo?”), no thought above it and no sample answer with code',
  'ended-date':
    'A dated routine that ended while the app was closed: its line says the date whole (“December 13” / “13 de diciembre”), and the month and its day stay on one line wherever the line wraps',
} as const;

async function shot(page: Page, scene: keyof typeof SCENES, tag: string): Promise<void> {
  await page.mouse.move(4, 4);
  // The thread paints what comes into view a moment later (content-visibility).
  await settle(page, 1200);
  const file = `${scene}-${tag}.png`;
  await page.screenshot({ path: join(out, file) });
  appendFileSync(join(out, 'index.txt'), `${file}: ${SCENES[scene]}\n`);
  say(`  ${file}`);
}

const work = mkdtempSync(join(ROOT, '.tmp', 'polish-room-shots-'));
try {
  for (const look of LOOKS) {
    if (values.look !== undefined && values.look !== `${look.theme}-${look.language}`) continue;
    const { theme, language, width, height } = look;
    const w = WORDS[language];
    const tag = `${theme}-${language}-${width}`;
    const dataDir = join(work, `data-${tag}`);
    const settings = {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
      'workspace.agentsPanelOpen': false,
    };
    say(tag);
    // 1. A new agent, with no words scripted for it: the demo tool's own first answer.
    {
      const { app, page } = await launchApp({ dataDir, settings });
      try {
        await resize(app, width, height);
        await createAgent(page, 'Keeper', w.role);
        await page.waitForSelector(`${room} .ab-agent .ab-bubble`);
        await shot(page, 'first-answer', tag);
      } finally {
        await closeApp(app, page);
      }
    }
    // 2. A routine dated to end yesterday, written while the app is closed: the app ends it
    //    when it starts, and its line says the date.
    const written = seedRoutines(dataDir, [
      {
        agent: 'Keeper',
        name: w.routine,
        instruction: w.instruction,
        reason: w.reason,
        schedule: { kind: 'daily', time: '09:00' },
        life: { kind: 'until', at: `${localDay(-1)}T09:43` },
      },
    ]);
    if (written !== 1) throw new Error('the routine was not written');
    {
      const { app, page } = await launchApp({
        dataDir,
        settings,
        // Should it run before it ends, it says something that fits it.
        env: { COMPLOT_TEST_DEMO_CALLS: JSON.stringify({ [w.instruction]: w.ran }) },
      });
      try {
        await resize(app, width, height);
        await page.locator('.ag-row', { hasText: 'Keeper' }).first().click();
        await page.waitForSelector(`${room} .ab-ended`, { timeout: 120_000 });
        await idle(page);
        await shot(page, 'ended-date', tag);
      } finally {
        await closeApp(app, page);
      }
    }
  }
} finally {
  removeDir(work);
}
say(`Pictures in ${out}`);
