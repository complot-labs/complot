/**
 * Measures the conversation while an answer is written, in the real thread screen of the
 * built app, in the configuration it is used in: a 1920x1032 window, dark, translucent, a warm
 * custom accent with the background's colour set to it, the side panel open, and a thread
 * that already holds a conversation of real size (answers with code and tables, steps,
 * pictures). The answer is a recording of a real turn played back by the demo tool at the
 * moments its pieces came (`COMPLOT_TEST_DEMO_STREAMS`), so every run streams the same text
 * at the same pace through the same path: host, pipe, store, list.
 *
 *   node scripts/stream-measure.ts seed    --work <folder> [--turns 30] [--no-build]
 *       makes the project and two long threads in a data folder of its own
 *   node scripts/stream-measure.ts streams --work <folder> --from <turn.jsonl>
 *       cuts the recordings from one real turn as the driver's own harness printed it
 *       (`src/host/sessions/drivers/opencode/harness.ts turn …`, a free model, a scratch home):
 *       `real` is the whole turn, `long` its answer, `short` the answer's first lines
 *   node scripts/stream-measure.ts run     --work <folder> [--app <a build's folder>] [--label x]
 *       [--cases stream-long,stream-short-answer,stream-new,stream-new-short-answer,stream-real,
 *       during,follow,scroll,switch]
 *       [--trace stream-long] [--profile stream-long] [--json out.json] [--shot picture.png]
 *       [--text conversation.txt]
 *
 * Frames are counted from requestAnimationFrame timestamps (an interval longer than the
 * display's refresh is a frame the window missed); the moments the answer's text changed come
 * from a mutation observer, the moments the host's batches arrived from a listener on the
 * window's port. A trace (`--trace`) says where the time goes; its own cost makes its frame
 * counts worthless, so it is a run of its own.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { CDPSession, ElectronApplication, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, untilGone } from './lib/app.ts';
import { cpuShare, isGpu, isWindow, machineSample, read } from './lib/measure.ts';
import { type Arrival, installStreamProbe, probe, watchArrivals } from './lib/stream-page.ts';
import { formatTrace, profiled, summarize, traced } from './lib/trace.ts';

const argv = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  allowPositionals: true,
  options: {
    work: { type: 'string' },
    turns: { type: 'string', default: '30' },
    app: { type: 'string' },
    label: { type: 'string', default: 'run' },
    cases: { type: 'string', default: 'stream-long' },
    trace: { type: 'string', default: '' },
    profile: { type: 'string', default: '' },
    json: { type: 'string' },
    shot: { type: 'string' },
    text: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    from: { type: 'string' },
    'shot-after': { type: 'string', default: '2500' },
  },
});
const mode = positionals[0] ?? '';
if (values.work === undefined) throw new Error('--work <folder> is required');
const work = resolve(values.work);
const say = (text: string): void => void process.stdout.write(`${text}\n`);
const W = 1920;
const H = 1032;

const streams = join(work, 'streams');
const dataDir = join(work, 'data');
const repo = join(work, 'storefront');
const stateFile = join(work, 'state.json');
const config = join(work, 'gitconfig');
mkdirSync(streams, { recursive: true });
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

interface State {
  /** The two long threads, by id. */
  long?: string;
  other?: string;
}
const state: State = existsSync(stateFile)
  ? (JSON.parse(readFileSync(stateFile, 'utf8')) as State)
  : {};

const OWNER_LOOK = {
  'general.language': 'en',
  'appearance.theme': 'dark',
  'appearance.material': 'translucent',
  'appearance.accent': 'custom',
  'appearance.accentColor': '#e07a3f',
  'appearance.backdropColor': 'accent',
  'workspace.panelOpen': true,
} as const;

// ------------------------------------------------------------------ texts

/** Answers of the conversation that is already there: written out at once. */
const HISTORY: readonly string[] = [
  [
    '## How the cart total is computed',
    '',
    'The total is built in three passes over the lines of the cart, and each pass only reads what the one before it wrote.',
    '',
    '1. **Line totals.** Every line multiplies its unit price by its quantity, in cents.',
    '2. **Discounts.** A code applies to the lines it names; the rest keep their price.',
    '3. **Tax and shipping.** Tax is computed on the discounted subtotal, shipping is added last.',
    '',
    '```ts',
    'export interface CartLine {',
    '  readonly sku: string;',
    '  readonly unitCents: number;',
    '  readonly quantity: number;',
    '}',
    '',
    'export function lineTotal(line: CartLine): number {',
    '  return line.unitCents * line.quantity;',
    '}',
    '',
    'export function subtotal(lines: readonly CartLine[]): number {',
    '  let sum = 0;',
    '  for (const line of lines) sum += lineTotal(line);',
    '  return sum;',
    '}',
    '',
    'export function withTax(cents: number, rate: number): number {',
    '  // Half a cent rounds away from zero, as the invoices do.',
    '  return Math.round(cents * (1 + rate));',
    '}',
    '```',
    '',
    'Nothing here touches the network: `subtotal` and `withTax` are pure, which is why the tests in `src/cart/total.test.ts` need no setup.',
  ].join('\n'),
  [
    'Here is where each rule lives and what covers it.',
    '',
    '| Rule | File | Covered by | Notes |',
    '| --- | --- | --- | --- |',
    '| Line totals | `src/cart/total.ts` | `total.test.ts` | integers only, cents |',
    '| Discount codes | `src/cart/discount.ts` | `discount.test.ts` | one code per cart |',
    '| Tax | `src/cart/tax.ts` | `tax.test.ts` | rate comes from the region |',
    '| Shipping | `src/cart/shipping.ts` | none yet | flat fee under 50 |',
    '| Rounding | `src/cart/round.ts` | `round.test.ts` | half away from zero |',
    '',
    'Three things stand out:',
    '',
    '- Shipping has **no test**. It is the one rule that changed twice this month.',
    '- `discount.ts` reads the clock directly, so its tests depend on the day they run.',
    '- The rounding helper is used by tax but *not* by discounts, which round down.',
    '',
    'I would start with the second one: passing the date in makes the other two easy to write.',
  ].join('\n'),
  [
    'The clock is now an argument, and the tests pin it.',
    '',
    '```ts',
    "import { describe, expect, it } from 'vitest';",
    "import { applyCode } from './discount';",
    '',
    "const LINES = [{ sku: 'lamp', unitCents: 4200, quantity: 2 }];",
    "const JUNE = new Date('2026-06-15T12:00:00Z');",
    '',
    "describe('a discount code', () => {",
    "  it('takes its share off the lines it names', () => {",
    "    const cart = applyCode(LINES, { code: 'SUMMER', percent: 10, skus: ['lamp'] }, JUNE);",
    '    expect(cart.discountCents).toBe(840);',
    '  });',
    '',
    "  it('does nothing after its last day', () => {",
    "    const late = new Date('2026-09-01T00:00:00Z');",
    "    const cart = applyCode(LINES, { code: 'SUMMER', percent: 10, until: JUNE }, late);",
    '    expect(cart.discountCents).toBe(0);',
    '  });',
    '',
    "  it('never takes a line below zero', () => {",
    "    const cart = applyCode(LINES, { code: 'ALL', percent: 150, skus: ['lamp'] }, JUNE);",
    '    expect(cart.discountCents).toBe(8400);',
    '  });',
    '',
    "  it('leaves the other lines alone', () => {",
    "    const lines = [...LINES, { sku: 'desk', unitCents: 15900, quantity: 1 }];",
    "    const cart = applyCode(lines, { code: 'SUMMER', percent: 10, skus: ['lamp'] }, JUNE);",
    '    expect(cart.lines[1]?.discountCents).toBe(0);',
    '  });',
    '});',
    '```',
    '',
    'All four pass. The call sites in `src/checkout/review.tsx` and `src/api/cart.ts` pass `new Date()`, so nothing changes for the shop.',
  ].join('\n'),
];

/** What the person asks, turn by turn: recorded answers, the demo tool's steps and its pictures. */
function historyPrompts(turns: number): string[] {
  const cycle = [
    'How is the cart total computed?\nstream history-0',
    'tools: check the tests around the cart',
    'Where does each rule live?\nstream history-1',
    'media: draw the sales chart and a short clip',
    'Make the discount tests independent of the day\nstream history-2',
    'Explain the rounding in a few lines with an example',
  ];
  return Array.from({ length: turns }, (_, index) => cycle[index % cycle.length] as string);
}

function writeStream(name: string, blocks: unknown): void {
  writeFileSync(join(streams, `${name}.json`), JSON.stringify({ blocks }));
}

HISTORY.forEach((text, index) => {
  writeStream(`history-${index}`, [{ kind: 'text', deltas: [[0, text]] }]);
});

// -------------------------------------------------------------------- app

let app!: ElectronApplication;
let page!: Page;
let cdp!: CDPSession;

const editor = () => page.locator('.code-main [role="textbox"]');
const pause = (ms: number): Promise<void> => page.waitForTimeout(ms);

async function start(env: Record<string, string>, settings: Record<string, unknown> = {}) {
  ({ app, page } = await launchApp({
    dataDir,
    settings: { ...OWNER_LOOK, ...settings },
    env: { COMPLOT_TEST_DEMO_STREAMS: streams, ...gitEnv, ...env },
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
  cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await installStreamProbe(page);
  const ports = await watchArrivals(cdp);
  if (ports === 0) say('  no port found: arrivals are not recorded');
}

async function stop(): Promise<void> {
  const pid = await hostPid(app).catch(() => undefined);
  await app.close().catch(() => undefined);
  await untilGone(pid);
}

async function ensureProject(): Promise<void> {
  if (!existsSync(join(repo, '.git'))) {
    mkdirSync(join(repo, 'src', 'cart'), { recursive: true });
    writeFileSync(
      config,
      '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n\tfsmonitor = false\n[commit]\n\tgpgsign = false\n[gc]\n\tauto = 0\n',
    );
    const git = (...args: string[]): string =>
      execFileSync('git', args, {
        cwd: repo,
        env: { ...process.env, ...gitEnv },
        encoding: 'utf8',
        windowsHide: true,
      });
    git('init', '--quiet', '--initial-branch=main');
    writeFileSync(join(repo, 'README.md'), '# storefront\n');
    writeFileSync(
      join(repo, 'src', 'cart', 'total.ts'),
      'export const subtotal = (cents: readonly number[]): number => cents.reduce((a, b) => a + b, 0);\n',
    );
    git('add', '--all');
    git('commit', '--quiet', '-m', 'Initial commit');
  }
  if ((await page.locator('[data-project]', { hasText: 'storefront' }).count()) > 0) return;
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
}

/** The row that closes the newest turn ('' in a thread with none yet). */
const footers = (): Promise<string> => probe<string>(page, 'lastTurn');

/** Waits until the page says so, looking now and then (never per frame: that would cost frames). */
async function until(expression: string, timeout: number, every = 250): Promise<void> {
  const end = Date.now() + timeout;
  while (!((await page.evaluate(expression)) as boolean)) {
    if (Date.now() > end) throw new Error(`waited ${timeout} ms for ${expression}`);
    await pause(every);
  }
}

/** Waits, looking four times a second, until a turn has ended after the one that closed `before`. */
const turnEnds = (before: string, timeout = 180_000): Promise<void> =>
  until(
    `(() => { const now = window.__stream.lastTurn(); return now !== '' && now !== 'running' && now !== ${JSON.stringify(before)}; })()`,
    timeout,
  );
const isLive = (): Promise<void> => until('window.__stream.live()', 120_000, 100);

async function send(text: string): Promise<void> {
  await editor().click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function sendWait(text: string): Promise<void> {
  const before = await footers();
  await send(text);
  await turnEnds(before);
  await pause(250);
}

async function openNew(): Promise<void> {
  await page.locator('.code-side').getByText('New thread', { exact: true }).first().click();
  await pause(600);
}

async function openThread(id: string): Promise<void> {
  await page.locator(`[data-thread="${id}"]`).first().click();
  await page.locator('.code-main .th-item').first().waitFor();
  await pause(1200);
}

const threadIds = (): Promise<string[]> =>
  page.evaluate(
    `Array.from(document.querySelectorAll('[data-thread]')).map((row) => row.dataset.thread)`,
  ) as Promise<string[]>;

/** The side panel, opened once: it stays open for the threads that follow. */
async function openPanel(): Promise<void> {
  if ((await page.locator('.shell-panel').count()) > 0) return;
  await page.getByRole('button', { name: 'Toggle side panel' }).first().click();
  await pause(1500);
}

// ------------------------------------------------------------------ stats

interface Sample {
  readonly frames: readonly number[];
  readonly text: readonly (readonly [number, number])[];
  readonly fade: readonly number[];
  readonly long: number;
  readonly arrivals: readonly Arrival[];
  readonly keys: readonly number[];
  readonly now: number;
}

const round = (value: number, places = 1): number => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};
const sorted = (list: readonly number[]): number[] => [...list].sort((a, b) => a - b);
const at = (list: readonly number[], part: number): number =>
  list[Math.min(list.length - 1, Math.floor(list.length * part))] ?? 0;

interface FrameStats {
  readonly frames: number;
  readonly refreshMs: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  /** Frames longer than two refresh intervals, as a share of all frames. */
  readonly over2Percent: number;
  readonly over2: number;
  readonly over50: number;
}

/** Frame intervals between two moments of the page's clock. */
function frameStats(frames: readonly number[], from: number, to: number): FrameStats {
  const deltas: number[] = [];
  for (let index = 1; index < frames.length; index++) {
    const time = frames[index] as number;
    if (time < from || time > to) continue;
    deltas.push(time - (frames[index - 1] as number));
  }
  const list = sorted(deltas);
  // The display's own interval: the shortest steady one, whatever else happens.
  const refresh = at(list, 0.25) || 1000 / 165;
  const over2 = deltas.filter((delta) => delta > refresh * 2 + 0.5).length;
  return {
    frames: deltas.length,
    refreshMs: round(refresh, 2),
    p95Ms: round(at(list, 0.95)),
    p99Ms: round(at(list, 0.99)),
    maxMs: round(list.at(-1) ?? 0),
    over2Percent: round((over2 / Math.max(1, deltas.length)) * 100, 2),
    over2,
    over50: deltas.filter((delta) => delta > 50).length,
  };
}

/** The frame (its index) that first shows something done at `time`. */
function frameOf(frames: readonly number[], time: number): number {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((frames[middle] as number) >= time) high = middle;
    else low = middle + 1;
  }
  return low;
}

interface StreamStats {
  readonly seconds: number;
  readonly frames: FrameStats;
  /** Pictures in which the answer's text changed, per second, and the time between two of them. */
  readonly textPicturesPerSecond: number;
  readonly textGapMedianMs: number;
  readonly textGapP95Ms: number;
  readonly textGapMaxMs: number;
  /** Pictures in which anything of the answer changed (text or a word fading in), per second. */
  readonly picturesPerSecond: number;
  /** Batches from the host, per second; characters per second; time between two batches. */
  readonly batchesPerSecond: number;
  readonly charsPerSecond: number;
  readonly batchGapMedianMs: number;
  readonly batchGapP95Ms: number;
  readonly batchGapMaxMs: number;
  /** From a batch reaching the window to the next picture that shows more of the answer, in ms. */
  readonly behindMedianMs: number;
  readonly behindP95Ms: number;
  readonly behindMaxMs: number;
  /** For each item that came new: from the host making it to its batch reaching the window, in ms. */
  readonly hostToWindowMs: readonly number[];
  readonly longTasks: number;
}

function streamStats(sample: Sample, thread: string | null): StreamStats | null {
  const text = sample.text;
  if (text.length < 2) return null;
  const from = (text[0] as readonly [number, number])[0];
  const to = (text.at(-1) as readonly [number, number])[0];
  const seconds = (to - from) / 1000;
  const frames = sample.frames;
  const textFrames = [...new Set(text.map(([time]) => frameOf(frames, time)))];
  const anyFrames = new Set(textFrames);
  for (const time of sample.fade)
    if (time >= from && time <= to) anyFrames.add(frameOf(frames, time));
  const gaps: number[] = [];
  for (let index = 1; index < textFrames.length; index++) {
    gaps.push(
      (frames[textFrames[index] as number] as number) -
        (frames[textFrames[index - 1] as number] as number),
    );
  }
  const gapList = sorted(gaps);

  // What arrived for the answer: the text pieces of the thread's batches while it streamed.
  const arrivals = sample.arrivals.filter(
    (arrival) => (thread === null || arrival.thread === thread) && arrival.t <= to + 50,
  );
  const lengths = new Map<string, number>();
  const got: (readonly [number, number])[] = [];
  let total = 0;
  for (const arrival of arrivals) {
    let grew = 0;
    for (const op of arrival.ops) {
      if (op.op === 'append') {
        grew += op.text.length;
        lengths.set(op.id, (lengths.get(op.id) ?? 0) + op.text.length);
      } else if (op.kind === 'text') {
        const known = lengths.get(op.id) ?? 0;
        if (op.text.length > known) grew += op.text.length - known;
        lengths.set(op.id, Math.max(known, op.text.length));
      }
    }
    if (grew > 0) {
      total += grew;
      got.push([arrival.t, total]);
    }
  }
  const batchGaps: number[] = [];
  for (let index = 1; index < got.length; index++) {
    batchGaps.push(
      (got[index] as readonly [number, number])[0] -
        (got[index - 1] as readonly [number, number])[0],
    );
  }
  const batchList = sorted(batchGaps);
  const span =
    got.length > 1
      ? ((got.at(-1) as readonly [number, number])[0] - (got[0] as readonly [number, number])[0]) /
        1000
      : 0;

  // Behind: from a batch reaching the window to the next picture that shows more of the answer.
  // (Shares of the text cannot be held against each other: what arrives is markdown, what
  // shows is its reading, and a table or a fence is many characters of the first for few of
  // the second.)
  const behind: number[] = [];
  let seen = 0;
  for (const [arrivedAt] of got) {
    while (seen < text.length && (text[seen] as readonly [number, number])[0] < arrivedAt) seen++;
    const next = text[seen];
    if (next === undefined) break;
    const shownAt = frames[frameOf(frames, next[0])];
    if (shownAt !== undefined) behind.push(Math.max(0, shownAt - arrivedAt));
  }
  const behindList = sorted(behind);
  // From the host making an item to the batch that brings it reaching the window.
  const carried = sorted(
    sample.arrivals.flatMap((arrival) =>
      arrival.ops.flatMap((op) =>
        op.at === undefined || arrival.t > to + 50 ? [] : [Math.max(0, arrival.wall - op.at)],
      ),
    ),
  );
  return {
    seconds: round(seconds),
    frames: frameStats(frames, from, to),
    textPicturesPerSecond: round(textFrames.length / Math.max(0.001, seconds)),
    textGapMedianMs: round(at(gapList, 0.5)),
    textGapP95Ms: round(at(gapList, 0.95)),
    textGapMaxMs: round(gapList.at(-1) ?? 0),
    picturesPerSecond: round(anyFrames.size / Math.max(0.001, seconds)),
    batchesPerSecond: round(span === 0 ? 0 : got.length / span),
    charsPerSecond: round(span === 0 ? 0 : total / span, 0),
    batchGapMedianMs: round(at(batchList, 0.5)),
    batchGapP95Ms: round(at(batchList, 0.95)),
    batchGapMaxMs: round(batchList.at(-1) ?? 0),
    behindMedianMs: round(at(behindList, 0.5), 0),
    behindP95Ms: round(at(behindList, 0.95), 0),
    behindMaxMs: round(behindList.at(-1) ?? 0, 0),
    hostToWindowMs: carried.map((ms) => round(ms, 0)),
    longTasks: sample.long,
  };
}

async function mainThread(): Promise<Record<string, number>> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const pick = (name: string): number =>
    (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
  return {
    task: pick('TaskDuration'),
    script: pick('ScriptDuration'),
    layout: pick('LayoutDuration'),
    style: pick('RecalcStyleDuration'),
  };
}

const report: Record<string, unknown> = {};

function line(name: string, stats: FrameStats, extra = ''): void {
  say(
    `${name.padEnd(30)} frames ${String(stats.frames).padStart(5)}  refresh ${stats.refreshMs}  p95 ${stats.p95Ms}  p99 ${stats.p99Ms}  max ${stats.maxMs}  >2 intervals ${stats.over2} (${stats.over2Percent} %)  >50 ms ${stats.over50}${extra}`,
  );
}

// ------------------------------------------------------------------ cases

interface StreamCase {
  readonly name: string;
  /** The recording to play. */
  readonly stream: string;
  /** In the long thread, or in a new one. */
  readonly where: 'long' | 'new';
  /** What the person does meanwhile. */
  readonly during?: boolean;
}

async function typeInBox(): Promise<void> {
  await editor().click();
  await page.keyboard.type('the cart total is computed again while the answer is written ', {
    delay: 16,
  });
  await pause(150);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
}

async function wheel(notches: number, each: number): Promise<void> {
  for (let index = 0; index < notches; index++) {
    const began = Date.now();
    await page.mouse.wheel(0, each);
    const left = 1000 / 60 - (Date.now() - began);
    if (left > 0) await pause(left);
  }
}

async function streamCase(test: StreamCase, shot?: string): Promise<void> {
  if (test.where === 'new') await openNew();
  else await openThread(state.long as string);
  await probe(page, 'toEnd');
  await page.mouse.move(W - 500, 200);
  await pause(700);
  const before = test.where === 'new' ? '' : await footers();
  const rowsBefore = await probe<number>(page, 'rows');
  const height = await probe<number>(page, 'height');
  await editor().click();
  await page.keyboard.insertText(`Explain it once more, in full\nstream ${test.stream}`);
  const load = machineSample();
  const cpuBefore = await read(app);
  const mainBefore = await mainThread();
  await probe(page, 'start');
  await page.keyboard.press('Enter');
  const marks: Record<string, readonly [number, number]> = {};
  if (shot !== undefined || test.during === true) {
    await isLive();
  }
  if (shot !== undefined) {
    await pause(Number(values['shot-after']));
    await page.screenshot({ path: shot });
    say(`  picture: ${shot}`);
  }
  if (test.during === true) {
    await pause(1500);
    const mark = async (name: string, act: () => Promise<void>): Promise<void> => {
      const from = await probe<number>(page, 'now');
      await act();
      marks[name] = [from, await probe<number>(page, 'now')];
      await pause(400);
    };
    await probe(page, 'watchKeys');
    await mark('typing', typeInBox);
    await page.mouse.move(W / 2 - 100, 420);
    await mark('wheel', async () => {
      await wheel(45, -100);
      await wheel(60, 100);
      await pause(200);
    });
    await mark('menu', async () => {
      await page.locator('.code-main [data-control="model"]').first().click();
      await pause(900);
      await page.keyboard.press('Escape');
      await pause(400);
    });
    await probe(page, 'toEnd');
    await page.mouse.move(W - 500, 200);
  }
  await turnEnds(before, 240_000);
  await pause(600);
  const sample = await probe<Sample>(page, 'stop');
  const mainAfter = await mainThread();
  const cpuAfter = await read(app);
  const machine = load();
  const stats = streamStats(sample, null);
  if (stats === null) {
    say(`${test.name}: nothing streamed`);
    return;
  }
  const whole = (sample.now - (sample.frames[0] ?? sample.now)) / 1000;
  const per = (key: string): number =>
    round(((mainAfter[key] ?? 0) - (mainBefore[key] ?? 0)) / Math.max(0.001, whole));
  const result = {
    thread: { rows: rowsBefore, heightPx: height },
    ...stats,
    endsPxFromEnd: await probe<number>(page, 'fromEnd'),
    mainThreadMsPerSecond: {
      task: per('task'),
      script: per('script'),
      layout: per('layout'),
      style: per('style'),
    },
    cpuPercentOfACore: {
      window: cpuShare(cpuBefore, cpuAfter, isWindow(undefined)),
      gpu: cpuShare(cpuBefore, cpuAfter, isGpu),
    },
    machinePercent: machine,
    during: Object.fromEntries(
      Object.entries(marks).map(([name, [from, to]]) => [
        name,
        frameStats(sample.frames, from, to),
      ]),
    ),
    keyToFrameMs:
      sample.keys.length === 0
        ? null
        : {
            keys: sample.keys.length,
            median: round(at(sorted(sample.keys), 0.5)),
            p95: round(at(sorted(sample.keys), 0.95)),
            max: round(sorted(sample.keys).at(-1) ?? 0),
          },
  };
  report[test.name] = result;
  line(test.name, stats.frames, `  machine ${machine} %`);
  say(
    `    ${stats.seconds} s of stream in a thread of ${rowsBefore} rows on the page, ${height} px · text pictures ${stats.textPicturesPerSecond}/s (gap median ${stats.textGapMedianMs}, p95 ${stats.textGapP95Ms}, max ${stats.textGapMaxMs} ms) · any picture ${stats.picturesPerSecond}/s`,
  );
  say(
    `    host batches ${stats.batchesPerSecond}/s, ${stats.charsPerSecond} chars/s (gap median ${stats.batchGapMedianMs}, p95 ${stats.batchGapP95Ms}, max ${stats.batchGapMaxMs} ms) · from a batch to more text on the page: median ${stats.behindMedianMs}, p95 ${stats.behindP95Ms}, max ${stats.behindMaxMs} ms · from the host making an item to the window having it: ${stats.hostToWindowMs.join(', ')} ms`,
  );
  say(
    `    main thread ms/s: task ${result.mainThreadMsPerSecond.task}, script ${result.mainThreadMsPerSecond.script}, layout ${result.mainThreadMsPerSecond.layout}, style ${result.mainThreadMsPerSecond.style} · cpu % of a core: window ${result.cpuPercentOfACore.window}, gpu ${result.cpuPercentOfACore.gpu} · long tasks ${stats.longTasks} · ends ${result.endsPxFromEnd} px from the end`,
  );
  for (const [name, frames] of Object.entries(result.during)) line(`    while ${name}`, frames);
  if (result.keyToFrameMs !== null) {
    say(
      `    key to frame: median ${result.keyToFrameMs.median}, p95 ${result.keyToFrameMs.p95}, max ${result.keyToFrameMs.max} ms (${result.keyToFrameMs.keys} keys)`,
    );
  }
}

/**
 * The scroll follows the answer, and stops following once the person scrolls up: the place
 * they went to stays where it is while the answer goes on growing under it.
 */
async function followCase(): Promise<void> {
  await openThread(state.long as string);
  await probe(page, 'toEnd');
  await page.mouse.move(W / 2 - 100, 420);
  await pause(700);
  const before = await footers();
  await editor().click();
  await page.keyboard.insertText('Explain it once more, in full\nstream long');
  await page.keyboard.press('Enter');
  await isLive();
  const following: number[] = [];
  for (let index = 0; index < 8; index++) {
    await pause(250);
    following.push(await probe<number>(page, 'fromEnd'));
  }
  await page.mouse.move(W / 2 - 100, 420);
  await wheel(4, -100);
  await pause(300);
  const place = async (): Promise<readonly [number, number]> => {
    const [fromEnd, height] = [
      await probe<number>(page, 'fromEnd'),
      await probe<number>(page, 'height'),
    ];
    return [fromEnd, height - fromEnd];
  };
  const away: (readonly [number, number])[] = [];
  for (let index = 0; index < 6; index++) {
    away.push(await place());
    await pause(500);
  }
  await turnEnds(before, 240_000);
  await pause(600);
  const last = await place();
  const tops = [...away, last].map(([, top]) => top);
  const result = {
    followingPxFromEnd: following,
    afterScrollingUp: {
      pxFromEnd: [...away, last].map(([fromEnd]) => fromEnd),
      placeMovedPx: Math.max(...tops) - Math.min(...tops),
    },
  };
  report.follow = result;
  say(
    `follow                         while following, px from the end: ${following.join(' ')} · after scrolling up: ${result.afterScrollingUp.pxFromEnd.join(' ')} px from the end, the place moved ${result.afterScrollingUp.placeMovedPx} px`,
  );
  await probe(page, 'toEnd');
}

/** The same stream under a trace: where the time goes. */
async function tracedCase(test: StreamCase): Promise<void> {
  if (test.where === 'new') await openNew();
  else await openThread(state.long as string);
  await probe(page, 'toEnd');
  await page.mouse.move(W - 500, 200);
  await pause(700);
  const before = test.where === 'new' ? '' : await footers();
  await editor().click();
  await page.keyboard.insertText(`Explain it once more, in full\nstream ${test.stream}`);
  const file = join(work, `${values.label}-${test.name}.trace.json`);
  await traced(page, file, async () => {
    await page.keyboard.press('Enter');
    await isLive();
    // The stream itself: eight seconds of it, clear of the send and of the end.
    await pause(9000);
  });
  await turnEnds(before, 240_000);
  // The last eight seconds of the trace are the stream alone.
  const whole = summarize(file);
  const events = (
    JSON.parse(readFileSync(file, 'utf8')) as {
      traceEvents: { ts: number; ph: string; dur?: number }[];
    }
  ).traceEvents;
  let last = 0;
  for (const event of events)
    if (event.ph === 'X') last = Math.max(last, event.ts + (event.dur ?? 0));
  const summary = summarize(file, last - 8_000_000, last);
  report[`${test.name} (trace)`] = summary;
  say(`${test.name} under a trace (${whole.seconds} s recorded, the last 8 s read):`);
  say(formatTrace(summary));
  rmSync(file, { force: true });
}

/** The same stream with the window's script sampled: which functions the time is in. */
async function profiledCase(test: StreamCase): Promise<void> {
  if (test.where === 'new') await openNew();
  else await openThread(state.long as string);
  await probe(page, 'toEnd');
  await page.mouse.move(W - 500, 200);
  await pause(700);
  const before = test.where === 'new' ? '' : await footers();
  await editor().click();
  await page.keyboard.insertText(`Explain it once more, in full\nstream ${test.stream}`);
  await page.keyboard.press('Enter');
  await isLive();
  await pause(800);
  const summary = await profiled(page, () => pause(8000));
  await turnEnds(before, 240_000);
  report[`${test.name} (script)`] = summary;
  say(`${test.name}, script sampled for ${summary.seconds} s; ms per second, self:`);
  for (const [name, ms] of summary.self.slice(0, 28))
    say(`      ${String(ms).padStart(6)}  ${name}`);
  say('    with what they call:');
  for (const [name, ms] of summary.total.slice(0, 30))
    say(`      ${String(ms).padStart(6)}  ${name}`);
  // Components are the functions named with a capital: who draws again, and for how long.
  say('    components, with what they call:');
  const parts = summary.total.filter(([name]) =>
    /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9.]* /.test(name),
  );
  for (const [name, ms] of parts.slice(0, 70)) say(`      ${String(ms).padStart(6)}  ${name}`);
}

async function scrollCase(): Promise<void> {
  await openThread(state.long as string);
  await probe(page, 'toEnd');
  await pause(600);
  await page.mouse.move(W / 2 - 100, 420);
  const load = machineSample();
  await probe(page, 'start');
  const from = await probe<number>(page, 'now');
  await wheel(150, -100);
  await wheel(150, 100);
  await pause(300);
  const to = await probe<number>(page, 'now');
  const sample = await probe<Sample>(page, 'stop');
  const stats = frameStats(sample.frames, from, to);
  report.scroll = {
    ...stats,
    heightPx: await probe<number>(page, 'height'),
    machinePercent: load(),
  };
  line('scroll (wheel, 5 s)', stats, `  machine ${load()} %`);
}

async function switchCase(): Promise<void> {
  await openThread(state.long as string);
  await pause(800);
  const times: number[] = [];
  const load = machineSample();
  await probe(page, 'start');
  const from = await probe<number>(page, 'now');
  for (let round2 = 0; round2 < 6; round2++) {
    const target = round2 % 2 === 0 ? (state.other as string) : (state.long as string);
    const row = page.locator(`[data-thread="${target}"]`).first();
    const box = await row.boundingBox();
    if (box === null) throw new Error('no thread row');
    // From the press to the frame after the other thread's rows are on the page.
    const done = page.evaluate(`new Promise((resolve) => {
      const was = document.querySelector('.code-main .th-item')?.dataset.key;
      document.addEventListener('pointerdown', () => {
        const pressed = performance.now();
        const look = () => {
          const now = document.querySelector('.code-main .th-item')?.dataset.key;
          if (now !== undefined && now !== was) requestAnimationFrame((time) => resolve(time - pressed));
          else requestAnimationFrame(look);
        };
        look();
      }, { once: true, capture: true });
    })`) as Promise<number>;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    times.push(await done);
    await pause(1100);
  }
  const to = await probe<number>(page, 'now');
  const sample = await probe<Sample>(page, 'stop');
  const stats = frameStats(sample.frames, from, to);
  const list = sorted(times);
  report.switch = {
    ...stats,
    pressToThreadMs: {
      median: round(at(list, 0.5)),
      max: round(list.at(-1) ?? 0),
      all: times.map((time) => round(time)),
    },
    machinePercent: load(),
  };
  line('switch (6 times)', stats, `  machine ${load()} %`);
  say(`    press to the other thread drawn: ${times.map((time) => round(time)).join(', ')} ms`);
}

// ------------------------------------------------------------------- modes

async function seed(): Promise<void> {
  if (!values['no-build']) buildApp();
  rmSync(dataDir, { recursive: true, force: true });
  await start({ COMPLOT_TEST_DEMO_PACE_MS: '0' });
  try {
    await ensureProject();
    const turns = Math.max(2, Number(values.turns));
    for (const name of ['long', 'other'] as const) {
      await openNew();
      const known = new Set(await threadIds());
      let count = 0;
      for (const prompt of historyPrompts(turns)) {
        await sendWait(prompt);
        count++;
        if (count === 1) {
          const made = (await threadIds()).find((id) => !known.has(id));
          if (made === undefined) throw new Error('the thread was not made');
          state[name] = made;
        }
      }
      say(`${name}: ${state[name]} with ${count} turns, ${await probe<number>(page, 'height')} px`);
    }
    await openPanel();
    await pause(1000);
    writeFileSync(stateFile, JSON.stringify(state, null, 2));
  } finally {
    await stop();
  }
}

/** Cuts the recording of a real turn into the stand-ins: the whole, a long one and a short one. */
/**
 * The recordings, from one real turn as the driver's harness printed it: every piece at the
 * moment the tool handed it over, before the host gathers pieces into batches.
 */
function cutStreams(from: string): void {
  interface Line {
    readonly t: number;
    readonly event?: { readonly type: string; readonly delta?: string };
  }
  const lines = readFileSync(from, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Line);
  const of = (kind: string): [number, string][] =>
    lines
      .filter((line) => line.event?.type === kind && typeof line.event.delta === 'string')
      .map((line) => [line.t, line.event?.delta ?? '']);
  const reasoning = of('reasoning');
  const text = of('text');
  if (text.length < 5) throw new Error('too few pieces of an answer in that turn');
  const since = (pieces: readonly [number, string][], start: number): [number, string][] =>
    pieces.map(([time, piece]) => [time - start, piece]);
  const firstText = (text[0] as [number, string])[0];
  const told = (
    name: string,
    blocks: readonly { kind: string; deltas: [number, string][] }[],
  ): void => {
    writeStream(name, blocks);
    for (const block of blocks) {
      const chars = block.deltas.reduce((sum, [, piece]) => sum + piece.length, 0);
      const seconds = (block.deltas.at(-1)?.[0] ?? 0) / 1000;
      const gaps = sorted(
        block.deltas
          .slice(1)
          .map(([time], index) => time - (block.deltas[index] as [number, string])[0]),
      );
      say(
        `${name}: ${block.kind}, ${block.deltas.length} pieces, ${chars} characters in ${round(seconds)} s (${round(block.deltas.length / Math.max(0.001, seconds))} pieces/s, ${round(chars / Math.max(0.001, seconds), 0)} chars/s; between two pieces: median ${round(at(gaps, 0.5), 0)}, p90 ${round(at(gaps, 0.9), 0)}, max ${round(gaps.at(-1) ?? 0, 0)} ms)`,
      );
    }
  };
  // The whole turn: its thought, then its answer as long after the thought's last piece as it came.
  const lastThought = reasoning.at(-1)?.[0];
  told('real', [
    ...(reasoning.length === 0
      ? []
      : [{ kind: 'reasoning', deltas: since(reasoning, (reasoning[0] as [number, string])[0]) }]),
    { kind: 'text', deltas: since(text, lastThought ?? firstText) },
  ]);
  const answer = since(text, firstText);
  told('long', [{ kind: 'text', deltas: answer }]);
  const short: [number, string][] = [];
  let chars = 0;
  for (const [ms, piece] of answer) {
    short.push([ms, piece]);
    chars += piece.length;
    if (chars >= 600) break;
  }
  told('short', [{ kind: 'text', deltas: short }]);
}

async function run(): Promise<void> {
  if (state.long === undefined || state.other === undefined) throw new Error('seed first');
  const cases = new Set(values.cases.split(',').filter((name) => name !== ''));
  const traces = new Set(values.trace.split(',').filter((name) => name !== ''));
  const all: readonly StreamCase[] = [
    { name: 'stream-long', stream: 'long', where: 'long' },
    { name: 'stream-short-answer', stream: 'short', where: 'long' },
    { name: 'stream-new', stream: 'long', where: 'new' },
    { name: 'stream-new-short-answer', stream: 'short', where: 'new' },
    { name: 'stream-real', stream: 'real', where: 'new' },
    { name: 'during', stream: 'long', where: 'long', during: true },
  ];
  await start({});
  try {
    await page.locator(`[data-thread="${state.long}"]`).first().waitFor();
    await openThread(state.long);
    await openPanel();
    await pause(1500);
    say(
      `${values.label}: window ${JSON.stringify(await page.evaluate('[innerWidth, innerHeight, document.hasFocus()]'))}, build ${values.app ?? ROOT}`,
    );
    let shot = values.shot;
    for (const test of all) {
      if (cases.has(test.name)) {
        await streamCase(test, test.name === 'stream-long' ? shot : undefined);
        if (test.name === 'stream-long') shot = undefined;
      }
      if (traces.has(test.name)) await tracedCase(test);
      if (values.profile.split(',').includes(test.name)) await profiledCase(test);
    }
    if (cases.has('follow')) await followCase();
    if (cases.has('scroll')) await scrollCase();
    if (cases.has('switch')) await switchCase();
    if (values.text !== undefined) {
      await openThread(state.long);
      await probe(page, 'toEnd');
      await pause(800);
      writeFileSync(values.text, await probe<string>(page, 'read'));
    }
  } finally {
    await stop();
    if (values.json !== undefined)
      writeFileSync(values.json, `${JSON.stringify(report, null, 1)}\n`);
  }
}

if (mode === 'seed') await seed();
else if (mode === 'streams') {
  if (values.from === undefined) throw new Error('--from <turn.jsonl> is required');
  cutStreams(resolve(values.from));
} else if (mode === 'run') await run();
else throw new Error('say what to do: seed, streams or run');
