/**
 * What a person does all day in the real built app, timed as they feel it: from the press to
 * the first frame that changed, to the screen it asked for, and to the last change; and every
 * frame that came late meanwhile.
 *
 *   node scripts/day-measure.ts seed --work <folder>
 *       writes the data folder once: 20 projects, 100 threads (one of about 500 items),
 *       8 agents with conversations of their own
 *   node scripts/day-measure.ts run  --work <folder> [--app <a build's folder>] [--label x]
 *       [--cases sections,threads,panel,settings,palette,menus,dialogs,send,stream,agents]
 *       [--takes 1] [--json out.json]
 *       [--trace <action>,…]    the named actions once more under a trace: where the time goes
 *       [--profile <action>,…]  and once more with the window's script sampled (read it on a
 *                               build made with `--minify false`)
 *       [--film <action>,…] --films <folder>   and once more as pictures, one per drawn frame
 *       [--css "<rules>"]       adds style rules first: an experiment without a build
 *
 * The configuration is one a person uses: 1920x1032, dark, Translucent, a warm accent, glass,
 * one agent working and (in `stream`) an answer being written. Every run works on a copy of
 * the data folder, with the scripted tool; answers are recordings played at their own pace
 * (`stream-measure.ts`).
 *
 * The page side watches the document for changes and stamps frames; it never reads layout. The
 * press is the event's own time stamp, so what waited in a queue counts. An interval between
 * two frames over one and a half of the display's is a frame the window missed.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { CDPSession, ElectronApplication, Locator, Page } from '@playwright/test';
import { hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';
import { at, installDayProbe, type Seen, sorted, type Watched } from './lib/day-page.ts';
import { type SeededDay, seedDay } from './lib/day-seed.ts';
import { machineSample } from './lib/measure.ts';
import { formatTrace, INVALIDATIONS, profiled, summarize, traced } from './lib/trace.ts';

const argv = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  allowPositionals: true,
  options: {
    work: { type: 'string' },
    app: { type: 'string' },
    label: { type: 'string', default: 'run' },
    cases: {
      type: 'string',
      default:
        'sections,threads,panel,settings,palette,menus,dialogs,send,agents,stream,away,turns,beside,start',
    },
    takes: { type: 'string', default: '1' },
    json: { type: 'string' },
    trace: { type: 'string', default: '' },
    profile: { type: 'string', default: '' },
    film: { type: 'string', default: '' },
    films: { type: 'string' },
    /** With `--trace`: also what restyled each element (the kept trace file has it). */
    why: { type: 'boolean', default: false },
    css: { type: 'string' },
    /** Switches of section in the sections case. */
    switches: { type: 'string', default: '20' },
  },
});
if (values.work === undefined) throw new Error('--work <folder> is required');
const work = resolve(values.work);
const dataDir = join(work, 'data');
const config = join(work, 'gitconfig');
const streams = join(work, 'streams');
const stateFile = join(work, 'day.json');
const listed = (text: string): Set<string> =>
  new Set(text.split(',').filter((name) => name !== ''));
const CASES = listed(values.cases);
const TRACE = listed(values.trace);
const PROFILE = listed(values.profile);
const FILM = listed(values.film);
const say = (text: string): void => void process.stdout.write(`${text}\n`);
const W = 1920;
const H = 1032;
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

const LOOK = {
  'general.language': 'en',
  'appearance.theme': 'dark',
  'appearance.material': 'translucent',
  'appearance.accent': 'custom',
  'appearance.accentColor': '#e07a3f',
  'appearance.backdropColor': 'accent',
  'sessions.writerProvider': 'demo',
} as const;

let app!: ElectronApplication;
let page!: Page;
let cdp!: CDPSession;
let day!: SeededDay;
const pause = (ms: number): Promise<void> => page.waitForTimeout(ms);

// ------------------------------------------------------------------ results

export interface Action {
  readonly name: string;
  /** From the press, in ms: the first frame that changed, the frame that shows what was asked, the last change. */
  readonly first: number;
  readonly shown: number;
  readonly still: number;
  /** The browser's own figure from the input to the next picture presented (steps of 8 ms). */
  readonly toPicture: number;
  readonly frames: number;
  readonly missed: number;
  readonly over16: number;
  readonly over50: number;
  readonly longest: number;
  /** What the browser says filled its long frames (over 50 ms), when there was one. */
  readonly why: string;
  /**
   * Processor time of the window's main thread from the press until the reading ended, in ms:
   * it stays the same on a busy computer, where the frames do not.
   */
  readonly cpu: Work;
  readonly machine: number;
}

interface Work {
  readonly all: number;
  readonly style: number;
  readonly layout: number;
  readonly script: number;
}
const results: Action[] = [];
let refresh = 1000 / 165;

const round = (value: number, places = 1): number => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

async function spent(): Promise<Work> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const of = (name: string): number =>
    (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
  return {
    all: of('TaskDuration'),
    style: of('RecalcStyleDuration'),
    layout: of('LayoutDuration'),
    script: of('ScriptDuration'),
  };
}

const between = (before: Work, after: Work): Work => ({
  all: round(after.all - before.all),
  style: round(after.style - before.style),
  layout: round(after.layout - before.layout),
  script: round(after.script - before.script),
});

function reckon(name: string, seen: Seen, cpu: Work, machine: number): Action {
  const deltas: number[] = [];
  for (let index = 1; index < seen.frames.length; index++) {
    const time = seen.frames[index] as number;
    if (time <= seen.pressed || time > seen.until) continue;
    deltas.push(time - Math.max(seen.pressed, seen.frames[index - 1] as number));
  }
  const step = at(sorted(deltas), 0.25);
  if (step > 3 && step < refresh) refresh = step;
  const long = seen.long
    .map((frame) => {
      const parts = [
        `${round(frame.at - seen.pressed, 0)}+${round(frame.ms, 0)} ms`,
        `script ${round(frame.script, 0)}`,
        `style and layout ${round(frame.layout, 0)}`,
        ...(frame.forced > 1 ? [`of it forced by script ${round(frame.forced, 0)}`] : []),
      ];
      return `${parts.join(', ')}${frame.who === '' ? '' : ` (${frame.who})`}`;
    })
    .join(' | ');
  return {
    name,
    first: round(seen.first - seen.pressed),
    shown: round(seen.shown - seen.pressed),
    still: round(seen.still - seen.pressed),
    toPicture: round(seen.toPicture, 0),
    frames: deltas.length,
    missed: deltas.filter((delta) => delta > refresh * 1.5).length,
    over16: deltas.filter((delta) => delta > 16.7).length,
    over50: deltas.filter((delta) => delta > 50).length,
    longest: round(deltas.length === 0 ? 0 : Math.max(...deltas)),
    why: long,
    cpu,
    machine,
  };
}

function line(action: Action): void {
  say(
    `${action.name.padEnd(38)} first ${String(action.first).padStart(6)}  shown ${String(action.shown).padStart(6)}  still ${String(action.still).padStart(7)}  to picture ${String(action.toPicture).padStart(4)}  frames ${String(action.frames).padStart(4)}  missed ${String(action.missed).padStart(3)}  >16 ${String(action.over16).padStart(3)}  >50 ${String(action.over50).padStart(2)}  longest ${String(action.longest).padStart(6)}  cpu ${action.cpu.all} (style ${action.cpu.style}, layout ${action.cpu.layout}, script ${action.cpu.script})  machine ${action.machine} %${action.why === '' ? '' : `\n      long: ${action.why}`}`,
  );
}

/** One line for many readings of the same action. */
function together(name: string, list: readonly Action[]): void {
  const of = (key: 'first' | 'shown' | 'still' | 'longest' | 'missed' | 'over16' | 'over50') => {
    const all = sorted(list.map((entry) => entry[key]));
    return `${round(at(all, 0.5))}/${round(at(all, 0.9))}/${round(all.at(-1) ?? 0)}`;
  };
  const cpu = (key: keyof Work): number =>
    round(at(sorted(list.map((entry) => entry.cpu[key])), 0.5));
  say(
    `= ${name} ×${list.length} (median/p90/worst)  first ${of('first')}  shown ${of('shown')}  still ${of('still')}  missed ${of('missed')}  >16 ${of('over16')}  >50 ${of('over50')}  longest ${of('longest')}  cpu ${cpu('all')} (style ${cpu('style')}, layout ${cpu('layout')}, script ${cpu('script')})`,
  );
}

// ------------------------------------------------------------------ actions

interface Doing {
  readonly name: string;
  /** The action's family for `--trace`, `--profile` and `--film`; its name when absent. */
  readonly key?: string;
  readonly act: () => Promise<unknown>;
  /** What says the screen asked for is there. */
  readonly until: Watched;
  /** How long after that the frames still count. */
  readonly rest?: number;
}

async function reading(doing: Doing): Promise<Seen> {
  await page.evaluate(([until]) => window.__day.arm(until), [doing.until] as const);
  await doing.act();
  const end = Date.now() + 15_000;
  const rest = doing.rest ?? 700;
  for (;;) {
    if (await page.evaluate((ms) => window.__day.done(ms), rest)) break;
    if (Date.now() > end) {
      say(`  ${doing.name}: not seen in 15 s (${doing.until.selector})`);
      break;
    }
    await pause(100);
  }
  return page.evaluate(() => window.__day.read());
}

/** Times one action; `back` puts things as they were, for the readings that repeat it. */
async function time(doing: Doing, back?: () => Promise<unknown>): Promise<Action> {
  const load = machineSample();
  const before = await spent();
  const seen = await reading(doing);
  const action = reckon(doing.name, seen, between(before, await spent()), load());
  results.push(action);
  line(action);
  const key = doing.key ?? doing.name;
  if (back === undefined) return action;
  if (TRACE.has(key)) {
    await back();
    await pause(600);
    const file = join(work, `${values.label}-${key}.trace.json`);
    let pressed: number | undefined;
    await traced(
      page,
      file,
      async () => {
        await pause(200);
        const under = await reading(doing);
        pressed = under.shown - under.pressed;
      },
      values.why ? INVALIDATIONS : [],
    );
    say(`  ${key} under a trace (shown after ${round(pressed ?? 0)} ms):`);
    say(formatTrace(summarize(file)));
    TRACE.delete(key);
  }
  if (PROFILE.has(key)) {
    await back();
    await pause(600);
    const summary = await profiled(page, async () => {
      await reading(doing);
    });
    say(`  ${key}, script sampled for ${summary.seconds} s; ms in all, self:`);
    const whole = (ms: number): string => String(round(ms * summary.seconds)).padStart(7);
    for (const [name, ms] of summary.self.slice(0, 22)) say(`      ${whole(ms)}  ${name}`);
    say('    with what they call:');
    for (const [name, ms] of summary.total.slice(0, 60)) say(`      ${whole(ms)}  ${name}`);
    PROFILE.delete(key);
  }
  if (FILM.has(key) && values.films !== undefined) {
    await back();
    await pause(600);
    const folder = join(
      resolve(values.films),
      `${values.label}-${key.replace(/[^a-z0-9]+/gi, '-')}`,
    );
    await film(folder, () => reading(doing));
    FILM.delete(key);
  }
  return action;
}

/** Every picture the window drew while `body` ran, named by the moment it was drawn. */
async function film(folder: string, body: () => Promise<Seen>): Promise<void> {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const pictures: { at: number; data: string }[] = [];
  const session = await page.context().newCDPSession(page);
  session.on('Page.screencastFrame', (frame) => {
    pictures.push({ at: frame.metadata.timestamp ?? 0, data: frame.data });
    void session
      .send('Page.screencastFrameAck', { sessionId: frame.sessionId })
      .catch(() => undefined);
  });
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
  const origin = (await page.evaluate(() => performance.timeOrigin)) as number;
  const seen = await body();
  await session.send('Page.stopScreencast');
  await session.detach().catch(() => undefined);
  const pressed = (origin + seen.pressed) / 1000;
  for (const picture of pictures) {
    const ms = Math.round((picture.at - pressed) * 1000);
    const name = `${ms < 0 ? 'a-before' : 'b'}-${String(Math.abs(ms)).padStart(5, '0')}.jpg`;
    writeFileSync(join(folder, name), Buffer.from(picture.data, 'base64'));
  }
  say(`  film: ${pictures.length} pictures in ${folder}`);
}

/** How long a hand rests on a thing before it presses it. */
const REACH_MS = 140;

/**
 * Presses the middle of something: the pointer gets there first, as a hand does. The button comes
 * up at once: a hand holds it for about 80 ms more, which whatever waits for the release adds and
 * whatever answers the press does not. (Held from here, a busy computer holds it far longer.)
 */
async function press(target: Locator, button: 'left' | 'right' = 'left'): Promise<void> {
  const box = await target.first().boundingBox({ timeout: 10_000 });
  if (box === null) throw new Error('nothing to press');
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 24), { steps: 3 });
  await pause(REACH_MS);
  await Promise.all([page.mouse.down({ button }), page.mouse.up({ button })]);
}

const key = (combo: string): Promise<void> => page.keyboard.press(combo);
const row = (threadId: string): Locator =>
  page.locator(`.code-side [data-thread="${threadId}"] .ui-row-hit`).first();
const agentRow = (id: string): Locator =>
  id === day.agents[0]?.id
    ? page.locator('.ag-roster .ch-tile-hit')
    : page.locator(`.ag-row[data-agent="${id}"] .ag-row-hit`);
const sectionTab = (id: 'code' | 'agents'): Locator => page.locator(`#section-tab-${id}`);
const shownSection = (id: string): string =>
  `.shell-section[data-section="${id}"]:not([hidden]) > .shell-main`;

// ------------------------------------------------------------------ cases

async function toSection(id: 'code' | 'agents'): Promise<void> {
  if ((await page.locator(shownSection(id)).count()) > 0) return;
  await press(sectionTab(id));
  await page.locator(shownSection(id)).waitFor();
  await pause(900);
}

async function sectionsCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  const turns = Math.max(2, Number(values.switches));
  const lists: Record<'code' | 'agents', Action[]> = { code: [], agents: [] };
  for (let turn = 0; turn < turns; turn++) {
    const to = turn % 2 === 0 ? 'agents' : 'code';
    const from = to === 'code' ? 'agents' : 'code';
    lists[to].push(
      await time(
        {
          name: `section → ${to} ${Math.floor(turn / 2) + 1}`,
          key: turn < 2 ? `first-section-${to}` : `section-${to}`,
          act: () => press(sectionTab(to)),
          until: { selector: shownSection(to) },
        },
        turn < 2 ? undefined : () => toSection(from),
      ),
    );
    await pause(250);
  }
  together('Code → Agents', lists.agents.slice(1));
  together('Agents → Code', lists.code.slice(1));
  // By the keyboard, where nothing travels.
  const byKey: Action[] = [];
  for (let turn = 0; turn < 6; turn++) {
    const to = turn % 2 === 0 ? 'agents' : 'code';
    byKey.push(
      await time({
        name: `section → ${to} by key`,
        act: () => key(to === 'agents' ? 'Control+2' : 'Control+1'),
        until: { selector: shownSection(to) },
      }),
    );
    await pause(250);
  }
  together('section by key', byKey);
}

const conversation = (title: string): Watched => ({
  selector: '.code-main .th-item, .shell-section[data-section="code"] .th-item',
  title,
});

async function openThread(id: string): Promise<void> {
  await press(row(id));
  await page.locator('[data-section="code"] .th-item').first().waitFor();
  await pause(900);
}

async function threadsCase(): Promise<void> {
  await toSection('code');
  const short = day.threads.filter((thread) => thread.turns > 0 && thread.project === 0);
  const [one, two, three, four] = short;
  if (one === undefined || two === undefined || three === undefined || four === undefined)
    throw new Error('not enough threads');
  await openThread(one.id);
  const fresh: Action[] = [];
  for (const thread of [two, three, four]) {
    fresh.push(
      await time({
        name: 'thread, never opened',
        act: () => press(row(thread.id)),
        until: conversation(thread.title),
      }),
    );
    await pause(300);
  }
  together('thread, never opened', fresh);
  const long = await time({
    name: 'long thread, first time',
    act: () => press(row(day.long)),
    until: conversation(day.longTitle),
  });
  void long;
  await pause(500);
  const seen: Action[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const target = turn % 2 === 0 ? one : { id: day.long, title: day.longTitle };
    const other = turn % 2 === 0 ? day.long : one.id;
    seen.push(
      await time(
        {
          name: turn % 2 === 0 ? 'thread already seen' : 'long thread already seen',
          key: turn % 2 === 0 ? 'thread-seen' : 'thread-long',
          act: () => press(row(target.id)),
          until: conversation(target.title),
        },
        () => openThread(other),
      ),
    );
    await pause(250);
  }
  together('thread already seen', seen);
  // The screen of a thread not started, and back.
  await time({
    name: 'new thread',
    act: () => press(page.locator('.code-side').getByText('New thread', { exact: true })),
    until: { selector: '[data-section="code"] .th-greeting, [data-section="code"] .th-empty' },
  });
  await openThread(day.long);
}

const panel = '[data-section="code"] .shell-panel';

async function panelCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  const toggle = page
    .locator('[data-section="code"]')
    .getByRole('button', { name: 'Toggle side panel' });
  if ((await page.locator(panel).count()) > 0) {
    await press(toggle);
    await page.locator(panel).waitFor({ state: 'detached' });
    await pause(600);
  }
  for (const [index, name] of ['first', 'again', 'again'].entries()) {
    await time(
      {
        name: `side panel opens (${name})`,
        key: index === 0 ? 'panel-first' : 'panel-open',
        act: () => press(toggle),
        until: { selector: `${panel} .dock-tab` },
        rest: 1200,
      },
      index === 0
        ? undefined
        : async () => {
            await press(toggle);
            await pause(500);
          },
    );
    if (index < 2) {
      await time({
        name: 'side panel closes',
        act: () => press(toggle),
        until: { selector: panel, gone: true },
      });
      await pause(300);
    }
  }
  const tabs = await page.locator(`${panel} .dock-tab`).evaluateAll((list) =>
    list.map((tab) => ({
      id: (tab as HTMLElement).dataset.tab ?? '',
      kind: (tab as HTMLElement).dataset.kind ?? '',
    })),
  );
  for (let turn = 0; turn < 2; turn++) {
    for (const tab of [...tabs.slice(1), ...tabs.slice(0, 1)]) {
      await time({
        name: `panel tab ${tab.kind} (${turn === 0 ? 'first' : 'again'})`,
        act: () => press(page.locator(`${panel} [data-tab="${tab.id}"]`)),
        until: { selector: `${panel} [data-tab="${tab.id}"][aria-selected="true"]` },
        rest: 900,
      });
    }
  }
  await time({
    name: 'side panel closes',
    act: () => press(toggle),
    until: { selector: panel, gone: true },
  });
}

async function settingsCase(): Promise<void> {
  const close = async (): Promise<void> => {
    await key('Escape');
    await page.locator('.settings').waitFor({ state: 'detached' });
    await pause(300);
  };
  const gear = page.locator('.shell-section:not([hidden]) .shell-gear');
  const open = (index: number): Doing => ({
    name: index === 0 ? 'Settings opens (first)' : 'Settings opens (again)',
    key: index === 0 ? 'settings-first' : 'settings-open',
    act: () => press(gear),
    until: { selector: '.settings .settings-nav-item' },
  });
  await time(open(0));
  await time({
    name: 'Settings closes',
    act: () => key('Escape'),
    until: { selector: '.settings', gone: true },
  });
  await time(open(1), close);
  const pages = await page
    .locator('.settings-nav-item[data-page]')
    .evaluateAll((list) => list.map((entry) => (entry as HTMLElement).dataset.page ?? ''));
  for (const [round2, label] of [
    [0, 'first'],
    [1, 'again'],
  ] as const) {
    const list: Action[] = [];
    for (const [index, id] of pages.entries()) {
      const was = pages[(index + pages.length - 1) % pages.length] as string;
      const go = (to: string): Promise<void> =>
        press(page.locator(`.settings-nav-item[data-page="${to}"]`));
      list.push(
        await time(
          {
            name: `Settings page ${id} (${label})`,
            key: `page-${id}`,
            act: () => go(id),
            until: { selector: `.settings-nav-item[data-page="${id}"][aria-current]` },
            rest: 500,
          },
          round2 === 1
            ? async () => {
                await go(was);
                await pause(400);
              }
            : undefined,
        ),
      );
    }
    together(`Settings pages (${label})`, list);
  }
  await close();
}

async function paletteCase(): Promise<void> {
  for (const label of ['first', 'again', 'again']) {
    await time(
      {
        name: `palette opens (${label})`,
        key: 'palette-open',
        act: () => key('Control+k'),
        until: { selector: '.ui-palette [role="option"]' },
      },
      label === 'first'
        ? undefined
        : async () => {
            await key('Escape');
            await pause(300);
          },
    );
    await time({
      name: 'palette, a letter',
      key: 'palette-letter',
      act: () => page.keyboard.press('t'),
      until: { selector: '.ui-palette [role="option"]' },
      rest: 500,
    });
    await time({
      name: 'palette closes',
      act: () => key('Escape'),
      until: { selector: '.ui-palette', gone: true },
    });
    await pause(200);
  }
}

const away = async (): Promise<void> => {
  await key('Escape');
  await pause(300);
};

const POPUP = '.composer-picker, [role="menu"], [role="dialog"], [role="listbox"]';

async function menusCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  const code = page.locator('[data-section="code"]');
  const menus: readonly [string, () => Promise<void>, string][] = [
    ['model menu', () => press(code.locator('[data-control="model"]')), POPUP],
    ['add menu', () => press(code.locator('[data-control="add"]')), '[role="menu"]'],
    ['thread row menu', () => press(row(day.long), 'right'), '[role="menu"]'],
    [
      'project row menu',
      () => press(page.locator('.code-side .code-project-head .ui-row-hit'), 'right'),
      '[role="menu"]',
    ],
  ];
  for (const [name, act, selector] of menus) {
    for (const label of ['first', 'again', 'again']) {
      await time(
        {
          name: `${name} (${label})`,
          key: name.replaceAll(' ', '-'),
          act,
          until: { selector },
          rest: 500,
        },
        label === 'first' ? undefined : away,
      );
      await away();
    }
  }
}

async function dialogsCase(): Promise<void> {
  await toSection('agents');
  for (const label of ['first', 'again']) {
    await time(
      {
        name: `new agent dialog (${label})`,
        key: 'agent-dialog',
        act: () => press(page.locator('[data-action="new-agent"]')),
        until: { selector: '[data-form="create-agent"]' },
      },
      label === 'first' ? undefined : away,
    );
    await away();
  }
  await toSection('code');
}

async function agentsCase(): Promise<void> {
  await toSection('agents');
  const ids = day.agents;
  const first: Action[] = [];
  for (const agent of ids.slice(1)) {
    first.push(
      await time({
        name: `agent ${agent.name} (first)`,
        act: () => press(agentRow(agent.id)),
        until: { selector: `.ag-room[data-agent="${agent.id}"] .th-item` },
      }),
    );
  }
  together('an agent, first time', first);
  const again: Action[] = [];
  for (const [index, agent] of ids.entries()) {
    const was = ids[(index + ids.length - 1) % ids.length] as { id: string };
    again.push(
      await time(
        {
          name: `agent ${agent.name} (again)`,
          key: 'agent-again',
          act: () => press(agentRow(agent.id)),
          until: { selector: `.ag-room[data-agent="${agent.id}"] .th-item` },
        },
        async () => {
          await press(agentRow(was.id));
          await pause(500);
        },
      ),
    );
  }
  together('an agent already seen', again);
  for (const control of ['browser', 'details']) {
    for (const label of ['opens', 'closes']) {
      await time({
        name: `agent panel ${control} ${label}`,
        act: () => press(page.locator(`.ag-room [data-control="${control}"]`)),
        until:
          label === 'opens'
            ? { selector: '[data-section="agents"] .shell-panel' }
            : { selector: '[data-section="agents"] .shell-panel', gone: true },
      });
    }
  }
  await toSection('code');
}

const box = (section: 'code' | 'agents'): Locator =>
  page.locator(`[data-section="${section}"] [role="textbox"]`).first();

/** The words a person writes: letters timed one by one, each to the frame that shows it. */
async function typing(name: string, section: 'code' | 'agents'): Promise<void> {
  await box(section).click();
  const load = machineSample();
  await page.evaluate(() => window.__day.keysOn());
  await page.keyboard.type('compute the cart total again and tell me what changed ', { delay: 28 });
  const keys = sorted(await page.evaluate(() => window.__day.keysOff()));
  const note = {
    name,
    median: round(at(keys, 0.5)),
    p95: round(at(keys, 0.95)),
    worst: round(keys.at(-1) ?? 0),
    machine: load(),
  };
  extra.push(note);
  say(
    `${name.padEnd(38)} key to frame: median ${note.median}, p95 ${note.p95}, worst ${note.worst} (${keys.length} keys)  machine ${note.machine} %`,
  );
  await key('Control+a');
  await key('Backspace');
  await pause(200);
}
const extra: Record<string, unknown>[] = [];

async function sendCase(): Promise<void> {
  await toSection('code');
  const target = day.threads.find((thread) => thread.project === 1 && thread.turns > 0);
  if (target === undefined) throw new Error('no thread to write in');
  await openThread(target.id);
  await typing('typing in a thread', 'code');
  for (const label of ['first', 'again', 'again']) {
    await box('code').click();
    await page.keyboard.insertText('Explain the rounding in a few lines\nstream short');
    await pause(300);
    await time({
      name: `Send → message on screen (${label})`,
      key: 'send',
      act: () => key('Enter'),
      until: { selector: '[data-section="code"] .th-item[data-kind="user"]', more: true },
      rest: 1500,
    });
    await page
      .waitForSelector('[data-section="code"] .th-scroll[data-running]', {
        state: 'detached',
        timeout: 60_000,
      })
      .catch(() => undefined);
    await pause(500);
  }
  // And until the first sign of the answer's work.
  await box('code').click();
  await page.keyboard.insertText('Once more, please\nstream short');
  await pause(300);
  await time({
    name: 'Send → first sign of life',
    act: () => key('Enter'),
    until: { selector: '[data-section="code"] .th-scroll[data-running]' },
    rest: 1500,
  });
  await page
    .waitForSelector('[data-section="code"] .th-scroll[data-running]', {
      state: 'detached',
      timeout: 60_000,
    })
    .catch(() => undefined);
  await openThread(day.long);
  await typing('typing in the long thread', 'code');
  await toSection('agents');
  await typing('typing to an agent', 'agents');
  await toSection('code');
}

/** An answer is written in the thread on screen while the person switches section, types and opens things. */
async function streamCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  await box('code').click();
  await page.keyboard.insertText('Explain it once more, in full\nstream longer');
  await key('Enter');
  await page.waitForSelector('[data-section="code"] .th-prose[data-live]', { timeout: 60_000 });
  await pause(1500);
  await typing('typing while an answer streams', 'code');
  const live = async (): Promise<boolean> =>
    (await page.locator('[data-section="code"] .th-scroll[data-running]').count()) > 0;
  const list: Action[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const to = turn % 2 === 0 ? 'agents' : 'code';
    list.push(
      await time(
        {
          name: `section → ${to}, answer streaming`,
          key: `stream-${to}`,
          act: () => press(sectionTab(to)),
          until: { selector: shownSection(to) },
        },
        () => toSection(to === 'code' ? 'agents' : 'code'),
      ),
    );
    await pause(300);
  }
  together('section, answer streaming', list);
  await toSection('code');
  await time({
    name: 'model menu, answer streaming',
    act: () => press(page.locator('[data-section="code"] [data-control="model"]')),
    until: { selector: POPUP },
  });
  await away();
  say(`  the answer was still being written at the end: ${(await live()) ? 'yes' : 'no'}`);
  await page
    .waitForSelector('[data-section="code"] .th-scroll[data-running]', {
      state: 'detached',
      timeout: 120_000,
    })
    .catch(() => undefined);
}

/** The Environment's cards beside the conversation, and the sidebar. */
async function besideCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  const toggle = page
    .locator('[data-section="code"]')
    .getByRole('button', { name: 'Environment', exact: true })
    .first();
  const cards = '[data-section="code"] .env-float';
  for (let turn = 0; turn < 4; turn++) {
    const shown = (await page.locator(cards).count()) > 0;
    await time(
      {
        name: shown ? 'Environment goes' : 'Environment comes',
        key: shown ? 'environment-off' : 'environment-on',
        act: () => press(toggle),
        until: shown ? { selector: cards, gone: true } : { selector: cards },
      },
      turn < 2
        ? async () => {
            await press(toggle);
            await pause(500);
          }
        : undefined,
    );
    await pause(200);
  }
  const side = page.getByRole('button', { name: 'Toggle sidebar' }).first();
  for (let turn = 0; turn < 4; turn++) {
    const docked = (await page.locator('.shell[data-docked]').count()) > 0;
    await time(
      {
        name: docked ? 'sidebar closes' : 'sidebar opens',
        key: docked ? 'sidebar-off' : 'sidebar-on',
        act: () => press(side),
        until: { selector: '.shell[data-docked]', ...(docked ? { gone: true } : {}) },
      },
      turn < 2
        ? async () => {
            await press(side);
            await pause(500);
          }
        : undefined,
    );
    await pause(200);
  }
}

/** The first message of a new thread: the screen changes shape and the pill travels down. */
async function startCase(): Promise<void> {
  await toSection('code');
  for (const label of ['first', 'again']) {
    await press(page.locator('.code-side').getByText('New thread', { exact: true }));
    await page.locator('[data-section="code"] .th-greeting').waitFor();
    await pause(900);
    await box('code').click();
    await page.keyboard.insertText('Explain the rounding in a few lines\nstream short');
    await pause(400);
    const doing: Doing = {
      name: `first message of a new thread (${label})`,
      key: 'start',
      act: () => key('Enter'),
      until: { selector: '[data-section="code"] .th-item[data-kind="user"]' },
      rest: 2000,
    };
    if (label === 'again' && FILM.has('start') && values.films !== undefined) {
      await film(join(resolve(values.films), `${values.label}-start`), () => reading(doing));
      FILM.delete('start');
    } else await time(doing);
    await page
      .waitForSelector('[data-section="code"] .th-scroll[data-running]', {
        state: 'detached',
        timeout: 60_000,
      })
      .catch(() => undefined);
    await pause(800);
  }
}

/** What the window's main thread does in `ms` with nobody touching it, in ms a second. */
async function atWork(name: string, ms = 6000): Promise<void> {
  const load = machineSample();
  const before = await spent();
  await pause(ms);
  const used = between(before, await spent());
  const per = (value: number): number => round((value / ms) * 1000);
  const note = {
    name,
    all: per(used.all),
    style: per(used.style),
    layout: per(used.layout),
    script: per(used.script),
    machine: load(),
  };
  extra.push(note);
  say(
    `${name.padEnd(38)} main thread, ms a second: ${note.all} (style ${note.style}, layout ${note.layout}, script ${note.script})  machine ${note.machine} %`,
  );
}

/** An agent writes a long answer: on screen, then behind the Code section. */
async function awayCase(): Promise<void> {
  await toSection('agents');
  const agent = day.agents[1];
  if (agent === undefined) throw new Error('no agent');
  await press(agentRow(agent.id));
  await page.locator(`.ag-room[data-agent="${agent.id}"] .th-item`).first().waitFor();
  await pause(600);
  await box('agents').click();
  await page.keyboard.insertText('Explain it once more, in full\nstream longer');
  await key('Enter');
  await page.waitForSelector('[data-section="agents"] .th-prose[data-live]', { timeout: 60_000 });
  await pause(1500);
  await atWork('an agent writes, on screen');
  await toSection('code');
  await atWork('an agent writes, behind Code');
  await time({
    name: 'section → agents, it writes there',
    act: () => press(sectionTab('agents')),
    until: { selector: shownSection('agents') },
  });
  const fromEnd = await page.evaluate(() => {
    const view = document.querySelector('[data-section="agents"] .th-scroll');
    return view === null ? -1 : Math.round(view.scrollHeight - view.scrollTop - view.clientHeight);
  });
  say(`  its conversation is ${fromEnd} px from its end`);
  await toSection('code');
}

/** The first press after the keyboard, and the first key after the pointer. */
async function turnsCase(): Promise<void> {
  await toSection('code');
  await openThread(day.long);
  const model = page.locator('[data-section="code"] [data-control="model"]');
  for (let turn = 0; turn < 3; turn++) {
    await box('code').click();
    await page.keyboard.type('and ', { delay: 30 });
    await pause(300);
    await time({
      name: 'a menu, right after typing',
      act: () => press(model),
      until: { selector: POPUP },
      rest: 500,
    });
    await away();
    await box('code').click();
    await pause(300);
    await page.evaluate(() => window.__day.keysOn());
    await page.keyboard.press('a');
    await pause(300);
    const first = await page.evaluate(() => window.__day.keysOff());
    say(`  the first letter after a press: ${first.map((ms) => round(ms)).join(', ')} ms`);
    await key('Control+a');
    await key('Backspace');
  }
}

// ------------------------------------------------------------------ run

async function start(data: string): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir: data,
    settings: LOOK,
    env: { COMPLOT_TEST_DEMO_STREAMS: streams, ...gitEnv },
    ...(values.app === undefined ? {} : { appDir: resolve(values.app) }),
  }));
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setBounds({ x: 0, y: 0, width: size.W, height: size.H });
      win?.show();
      win?.focus();
    },
    { W, H },
  );
  await page.locator('.code-side').waitFor();
  await installDayProbe(page);
  cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  if (values.css !== undefined) {
    await page.evaluate((rules) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(rules);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }, values.css);
  }
  // The app settles after it starts (the other section made, parts read ahead, the tools' first look).
  await pause(5000);
}

async function stop(): Promise<void> {
  const host = await hostPid(app).catch(() => undefined);
  const own = app.process();
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = app
    .evaluate(({ app: electron }) => electron.exit(0))
    .catch(() => undefined)
    .then(() => app.close().catch(() => undefined))
    .then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) own.kill();
  await untilGone(host);
}

/** One of the agents works through the whole run, as on a day of work. */
async function agentAtWork(): Promise<void> {
  await toSection('agents');
  const worker = day.agents.at(-1);
  if (worker === undefined) throw new Error('no agents');
  await press(agentRow(worker.id));
  await page.locator(`.ag-room[data-agent="${worker.id}"]`).waitFor();
  await pause(500);
  await box('agents').click();
  await page.keyboard.insertText('Go through the inbox and sort it\nstream work');
  await key('Enter');
  await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
  const first = day.agents[0];
  if (first !== undefined) await press(agentRow(first.id));
  await pause(800);
  await toSection('code');
}

async function run(): Promise<void> {
  if (!existsSync(stateFile)) throw new Error('seed first');
  day = JSON.parse(readFileSync(stateFile, 'utf8')) as SeededDay;
  const copy = join(work, `data-${values.label}`);
  const cases: readonly [string, () => Promise<void>][] = [
    ['sections', sectionsCase],
    ['threads', threadsCase],
    ['panel', panelCase],
    ['settings', settingsCase],
    ['palette', paletteCase],
    ['menus', menusCase],
    ['dialogs', dialogsCase],
    ['agents', agentsCase],
    ['send', sendCase],
    ['stream', streamCase],
    ['away', awayCase],
    ['turns', turnsCase],
    ['beside', besideCase],
    ['start', startCase],
  ];
  for (let take = 0; take < Math.max(1, Number(values.takes)); take++) {
    removeDir(copy);
    cpSync(dataDir, copy, { recursive: true });
    await start(copy);
    try {
      say(
        `── ${values.label}, take ${take + 1}: window ${JSON.stringify(await page.evaluate('[innerWidth, innerHeight, devicePixelRatio, document.hasFocus()]'))}, build ${values.app ?? ROOT}`,
      );
      await agentAtWork();
      for (const [name, play] of cases) {
        if (!CASES.has(name)) continue;
        say(`── ${name}`);
        try {
          await play();
        } catch (error) {
          say(
            `FAILED ${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          );
          const picture = join(work, `failed-${name}.png`);
          await page.screenshot({ path: picture }).catch(() => undefined);
          say(`  picture: ${picture}`);
          for (let n = 0; n < 3; n++) await key('Escape').catch(() => undefined);
        }
      }
    } finally {
      await stop();
      if (values.json !== undefined)
        writeFileSync(values.json, `${JSON.stringify({ results, extra }, null, 1)}\n`);
    }
    removeDir(copy);
  }
}

async function seed(): Promise<void> {
  mkdirSync(streams, { recursive: true });
  if (!existsSync(config))
    writeFileSync(
      config,
      '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n\tfsmonitor = false\n[commit]\n\tgpgsign = false\n[gc]\n\tauto = 0\n',
    );
  removeDir(dataDir);
  mkdirSync(dataDir, { recursive: true });
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...gitEnv },
      encoding: 'utf8',
      windowsHide: true,
    });
  Object.assign(process.env, gitEnv);
  const made = await seedDay({ dataDir, repos: join(work, 'repos'), streams, git, say });
  writeFileSync(stateFile, JSON.stringify(made, null, 1));
}

const mode = positionals[0] ?? '';
if (mode === 'seed') await seed();
else if (mode === 'run') await run();
else throw new Error('say what to do: seed or run');
process.exit(0);
