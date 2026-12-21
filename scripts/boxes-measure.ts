/**
 * Goes through what opens in the real built app and reads two things of each:
 * how tall the box is against what it holds, and how long a press takes to
 * show its first frame. The window is the large dark translucent one with a
 * warm accent (1920×1032), the tools are stand-ins of the scripted tool, the
 * project is a throwaway repository under `.tmp/`.
 *
 *   node scripts/boxes-measure.ts [--no-build] [--app <dir>] [--label after]
 *     [--takes 5] [--only kit,usage,code,agents] [--shots <dir>] [--out <file.json>]
 *     [--no-pointers] (leaves out the walk over every control: a timed run has no use for it)
 *     [--part a|b|s] (the Code scene in two halves: what opens from the new-thread
 *                     screen and the left column; then the palette, Settings, a
 *                     thread, the side panel and the two sections; `s` stops the
 *                     second half once Settings has opened)
 *
 * A latency is read in the page: from the press, the key or the pointer's
 * arrival (the event's own time) to the end of the main thread's work on the
 * first frame that shows the answer; the compositor adds up to one frame of
 * the screen after that. A press is held a quarter of a second, as a slow
 * hand holds it: what answers within the hold is timed from the press, what
 * waits for the release is timed from the release. Every reading is the
 * median of `--takes` and its worst.
 *
 * A box's fit is the distance from its top edge to the first thing drawn in
 * it, and from the last thing drawn to its foot: a box that holds an empty
 * area has a foot far larger than its head.
 *
 * `--app` points at another build (a folder with its package.json and out/),
 * so the same run can be taken before and after a change.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Locator } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { machineSample } from './lib/measure.ts';
import { startFeed, writeStandIn } from './lib/standin-tools.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    app: { type: 'string' },
    label: { type: 'string', default: 'reading' },
    takes: { type: 'string', default: '5' },
    only: { type: 'string', default: 'kit,usage,code,agents' },
    shots: { type: 'string' },
    out: { type: 'string' },
    part: { type: 'string' },
    'no-pointers': { type: 'boolean', default: false },
  },
});
const TAKES = Math.max(1, Number(values.takes) || 5);
const ONLY = new Set((values.only ?? '').split(','));
const SHOTS = values.shots === undefined ? null : resolve(values.shots);
const W = 1920;
const H = 1032;
/** How long a press is held before it is let go. */
const HOLD_MS = 250;
const say = (text: string): void => void process.stdout.write(`${text}\n`);

if (!values['no-build'] && values.app === undefined) buildApp();
if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });

// ---------------------------------------------------------------- the project

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'boxes-measure-'));
const config = join(work, 'gitconfig');
writeFileSync(
  config,
  [
    '[user]\n\tname = Test Person\n\temail = person@example.invalid',
    '[init]\n\tdefaultBranch = main',
    '[core]\n\tautocrlf = false\n\tfsmonitor = false',
    '[commit]\n\tgpgsign = false',
    '[gc]\n\tauto = 0',
    '',
  ].join('\n'),
);
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });

/** A small repository with many branches: a menu of one and a menu of forty are both real. */
function makeProject(name: string, branches: number): string {
  const repo = join(work, name);
  mkdirSync(join(repo, 'src'), { recursive: true });
  git(repo, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(repo, 'README.md'), `# ${name}\n`);
  writeFileSync(join(repo, 'package.json'), `{ "name": "${name}", "private": true }\n`);
  for (let index = 0; index < 24; index++) {
    writeFileSync(join(repo, 'src', `part${index}.ts`), `export const value${index} = ${index};\n`);
  }
  git(repo, 'add', '--all');
  git(repo, 'commit', '--quiet', '-m', 'Initial commit');
  for (let index = 0; index < branches; index++) {
    git(repo, 'branch', `feature/topic-${String(index).padStart(2, '0')}`);
  }
  return repo;
}
const project = makeProject('storefront', 40);

// ------------------------------------------------------------------- the app

const STAND_INS = {
  claude: { name: 'Claude Code', used: 23 },
  codex: { name: 'Codex', used: 70 },
  grok: { name: 'Grok', used: 5 },
  cursor: { name: 'Cursor', usage: false },
  antigravity: { name: 'Antigravity', used: 20 },
  opencode: { name: 'OpenCode', usage: false },
};
/** Six tools with a newer version each, from a feed on loopback: the rows at the foot of the left column. */
const UPDATING = ['demo', 'claude', 'codex', 'grok', 'antigravity', 'opencode'];
const feed = await startFeed(Object.fromEntries(UPDATING.map((id) => [id, '2.4.5'])));
const updates = UPDATING.map((id) => {
  const tool = writeStandIn(join(work, 'tools', id), 'clean', { from: '2.3.2', to: '2.4.5' });
  return { providerId: id, tool: tool.path, feed: feed.url(id) };
});

const load = machineSample();
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  ...(values.app === undefined ? {} : { appDir: resolve(values.app) }),
  settings: {
    'general.language': 'en',
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
  },
  env: {
    ...gitEnv,
    COMPLOT_PROVIDERS: 'demo,claude,codex,grok,cursor,antigravity,opencode',
    COMPLOT_TEST_STAND_INS: JSON.stringify(STAND_INS),
    COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({ tools: updates, delayMs: 1500 }),
  },
});
page.setDefaultTimeout(20_000);
page.on('pageerror', (error) => say(`  [page error] ${error.message}`));

// ----------------------------------------------------------- what the page reads

interface Frame {
  /** From the input to the end of the main thread's work on the first frame that shows it. */
  readonly ms: number;
  /** From the input to the start of that frame. */
  readonly start: number;
  /** Frames the page drew between the input and that one. */
  readonly frames: number;
  /** The kind of input it answered: the last one before that frame. */
  readonly by: string;
  /**
   * The frames over 50 ms between the input and that one, as the page's own record of long
   * frames has them: when each began after the input, how long it took, how much of it was
   * style and layout, and the scripts that ran in it.
   */
  readonly long: readonly string[];
}

interface Fit {
  readonly width: number;
  readonly height: number;
  /** From the box's top edge to the first thing drawn in it. */
  readonly head: number;
  /** From the last thing drawn in it to the box's foot. */
  readonly foot: number;
  /** Something inside it scrolls: it is full, not empty. */
  readonly scrolls: boolean;
  readonly x: number;
  readonly y: number;
}

interface Probe {
  result: Promise<Frame | null>;
  arm(selector: string, gone: boolean, types: readonly string[], timeout: number): void;
  fit(selector: string): Fit | null;
  settle(selector: string): Promise<void>;
  trace(selector: string, mark: string, ms: number): Promise<readonly number[][]>;
  pressables(scope: string): readonly Pressable[];
  look(index: number): string;
}

interface Pressable {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  /** What it says, or its class when it says nothing. */
  readonly label: string;
  /** A rule of the app's styles answers a press on it. */
  readonly pressed: boolean;
}

/** Installed once in the page; everything a reading needs lives there, next to the frames. */
function install(): void {
  // Drawn at all: laid out, and neither it nor anything round it hidden or at no opacity.
  const visible = (element: Element): boolean =>
    element.getClientRects().length > 0 &&
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const last = (selector: string): Element | null => {
    const all = [...document.querySelectorAll(selector)].filter(visible);
    return all[all.length - 1] ?? null;
  };
  const placeOf = (element: Element): string => {
    const rect = element.getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value)).join(',');
  };
  /** On its way out: gone, fading, or no longer where it stood when the press came. */
  const leaving = (selector: string, stood: ReadonlyMap<Element, string>): boolean => {
    const all = [...document.querySelectorAll(selector)].filter(visible);
    return all.every(
      (element) =>
        element.hasAttribute('data-ending-style') ||
        Number(getComputedStyle(element).opacity) < 0.99 ||
        (stood.has(element) && stood.get(element) !== placeOf(element)),
    );
  };
  let run = 0;
  const probe: Probe = {
    result: Promise.resolve(null),
    pressables: () => [],
    look: () => '',
    arm(selector, gone, types, timeout) {
      const mine = ++run;
      let input: number | null = null;
      let by = '';
      const stood = new Map<Element, string>();
      if (gone) {
        for (const element of document.querySelectorAll(selector)) {
          stood.set(element, placeOf(element));
        }
      }
      const slow: PerformanceEntry[] = [];
      const watch = new PerformanceObserver((list) => {
        slow.push(...list.getEntries());
      });
      try {
        watch.observe({ type: 'long-animation-frame' });
      } catch {
        // No record of long frames in this build of the page: the reading goes without it.
      }
      const longFrames = (from: number, until: number): string[] => {
        slow.push(...watch.takeRecords());
        watch.disconnect();
        const text: string[] = [];
        for (const entry of slow) {
          if (entry.startTime + entry.duration < from || entry.startTime > until) continue;
          const frame = entry as PerformanceEntry & {
            renderStart: number;
            styleAndLayoutStart: number;
            scripts: readonly {
              invoker: string;
              sourceFunctionName: string;
              sourceURL: string;
              duration: number;
              forcedStyleAndLayoutDuration: number;
            }[];
          };
          const end = frame.startTime + frame.duration;
          const layout = frame.styleAndLayoutStart > 0 ? end - frame.styleAndLayoutStart : 0;
          const scripts = [...frame.scripts]
            .sort((a, b) => b.duration - a.duration)
            .slice(0, 3)
            .map(
              (script) =>
                `${script.invoker} ${script.sourceFunctionName}@${script.sourceURL.split('/').pop() ?? ''} ${Math.round(script.duration)} ms (${Math.round(script.forcedStyleAndLayoutDuration)} forced layout)`,
            );
          text.push(
            `at ${Math.round(frame.startTime - from)} ms: ${Math.round(frame.duration)} ms, style and layout ${Math.round(layout)} ms; ${scripts.join('; ') || 'no script'}`,
          );
        }
        return text;
      };
      const onInput = (event: Event): void => {
        if (!event.isTrusted) return;
        input = event.timeStamp;
        by = event.type;
      };
      for (const type of types) window.addEventListener(type, onInput, true);
      probe.result = new Promise((done) => {
        const began = performance.now();
        let frames = 0;
        const finish = (frame: Omit<Frame, 'long'> | null, from = 0): void => {
          for (const type of types) window.removeEventListener(type, onInput, true);
          if (frame === null) {
            watch.disconnect();
            done(null);
            return;
          }
          // The record of a long frame arrives a little after the frame itself.
          const until = performance.now();
          setTimeout(() => done({ ...frame, long: longFrames(from, until) }), 80);
        };
        const tick = (): void => {
          if (mine !== run) {
            finish(null);
            return;
          }
          const now = performance.now();
          if (input !== null) {
            frames += 1;
            if (gone ? leaving(selector, stood) : last(selector) !== null) {
              const from = input;
              const channel = new MessageChannel();
              channel.port1.onmessage = () =>
                finish({ ms: performance.now() - from, start: now - from, frames, by }, from);
              channel.port2.postMessage(null);
              return;
            }
          }
          if (now - began > timeout) {
            finish(null);
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },
    fit(selector) {
      const box = last(selector);
      if (box === null) return null;
      const rect = box.getBoundingClientRect();
      let top = Number.POSITIVE_INFINITY;
      let bottom = Number.NEGATIVE_INFINITY;
      let scrolls = false;
      const take = (r: DOMRect): void => {
        if (r.width < 1 || r.height < 1) return;
        // What a scroller cuts is not on screen.
        const upper = Math.max(r.top, rect.top);
        const lower = Math.min(r.bottom, rect.bottom);
        if (lower <= upper) return;
        top = Math.min(top, upper);
        bottom = Math.max(bottom, lower);
      };
      const paints = (element: Element): boolean => {
        const style = getComputedStyle(element);
        const alpha = /rgba?\([^)]*?(?:,\s*([\d.]+))?\)$/.exec(style.backgroundColor);
        const filled =
          style.backgroundColor !== 'transparent' &&
          style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          (alpha?.[1] === undefined || Number(alpha[1]) > 0.02);
        return filled || style.backgroundImage !== 'none';
      };
      const walk = (element: Element): void => {
        for (const node of element.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            if ((node.nodeValue ?? '').trim() === '') continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            take(range.getBoundingClientRect());
            continue;
          }
          if (!(node instanceof Element) || !visible(node)) continue;
          if (node.scrollHeight > node.clientHeight + 1) {
            const overflow = getComputedStyle(node).overflowY;
            if (overflow === 'auto' || overflow === 'scroll') scrolls = true;
          }
          const tag = node.tagName.toLowerCase();
          if (tag === 'svg' || tag === 'img' || tag === 'canvas' || tag === 'video') {
            take(node.getBoundingClientRect());
            continue;
          }
          if (tag === 'input' || tag === 'textarea' || tag === 'button') {
            take(node.getBoundingClientRect());
          } else if (node.childNodes.length === 0 && paints(node)) {
            take(node.getBoundingClientRect());
          }
          walk(node);
        }
      };
      walk(box);
      if (top === Number.POSITIVE_INFINITY) {
        top = rect.bottom;
        bottom = rect.top;
      }
      const round = (value: number): number => Math.round(value * 10) / 10;
      return {
        width: round(rect.width),
        height: round(rect.height),
        head: round(top - rect.top),
        foot: round(rect.bottom - bottom),
        scrolls,
        x: rect.x,
        y: rect.y,
      };
    },
    async settle(selector) {
      const end = performance.now() + 900;
      for (;;) {
        const box = last(selector);
        const running =
          box === null
            ? []
            : box
                .getAnimations({ subtree: true })
                .filter(
                  (animation) =>
                    animation.playState === 'running' &&
                    animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY,
                );
        if (running.length === 0 || performance.now() > end) break;
        await new Promise((next) => requestAnimationFrame(next));
      }
      await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)));
    },
    trace(selector, mark, ms) {
      return new Promise((done) => {
        const rows: number[][] = [];
        const end = performance.now() + ms;
        // Read once each frame is drawn: inside the frame, before the box has been put back
        // against its ring, a reading would see a place no frame ever shows.
        const read = (): void => {
          const box = last(selector);
          const target = box?.querySelector(mark) ?? null;
          if (box !== null) {
            const rect = box.getBoundingClientRect();
            const at = target?.getBoundingClientRect();
            rows.push([rect.top, rect.bottom, at?.top ?? -1, at?.left ?? -1]);
          }
          if (performance.now() > end) done(rows);
          else requestAnimationFrame(tick);
        };
        const tick = (): void => {
          const channel = new MessageChannel();
          channel.port1.onmessage = read;
          channel.port2.postMessage(null);
        };
        requestAnimationFrame(tick);
      });
    },
  };
  // Every rule that speaks of a press, with the nesting written out.
  const pressRules: string[] = [];
  const collect = (list: CSSRuleList, parent: string | null): void => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule) {
        const text = rule.selectorText.replace(/::[\w-]+(\([^)]*\))?/g, '');
        const own =
          parent === null
            ? text
            : text.includes('&')
              ? text.replaceAll('&', `:is(${parent})`)
              : `:is(${parent}) :is(${text})`;
        if (own.includes(':active')) pressRules.push(own.replaceAll(':active', ''));
        if (rule.cssRules.length > 0) collect(rule.cssRules, own);
      } else if ('cssRules' in rule) {
        collect((rule as CSSGroupingRule).cssRules, parent);
      }
    }
  };
  const readRules = (): void => {
    pressRules.length = 0;
    for (const sheet of document.styleSheets) {
      try {
        collect(sheet.cssRules, null);
      } catch {
        // A sheet the page may not read holds none of the app's rules.
      }
    }
  };
  const answers = (element: Element): boolean =>
    pressRules.some((rule) => {
      try {
        return (
          element.matches(rule) ||
          element.parentElement?.matches(rule) === true ||
          [...element.children].some((child) => child.matches(rule))
        );
      } catch {
        return false;
      }
    });
  probe.pressables = (scope) => {
    readRules();
    for (const old of document.querySelectorAll('[data-audit]')) old.removeAttribute('data-audit');
    const found: Pressable[] = [];
    const all = document.querySelectorAll(
      `${scope} :is(button, [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="option"], a[href])`,
    );
    for (const element of all) {
      if (!(element instanceof HTMLElement) || !visible(element)) continue;
      if (
        element.matches(':disabled, [aria-disabled="true"], [tabindex="-1"][aria-hidden="true"]')
      ) {
        continue;
      }
      const rect = element.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const x = Math.round(rect.x + rect.width / 2);
      const y = Math.round(rect.y + rect.height / 2);
      // Only what the pointer can reach at its middle.
      const top = document.elementFromPoint(x, y);
      if (top === null || !(element.contains(top) || top.contains(element))) continue;
      const index = found.length;
      element.setAttribute('data-audit', String(index));
      const said = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();
      found.push({
        index,
        x,
        y,
        label: (said === '' ? `.${element.className}` : said).replace(/\s+/g, ' ').slice(0, 48),
        pressed: answers(element),
      });
    }
    return found;
  };
  probe.look = (index) => {
    const element = document.querySelector(`[data-audit="${index}"]`);
    if (element === null) return '';
    const parts: string[] = [];
    const add = (node: Element, pseudo?: string): void => {
      const style = getComputedStyle(node, pseudo);
      parts.push(
        [
          style.backgroundColor,
          style.color,
          style.opacity,
          style.boxShadow,
          style.borderTopColor,
          style.outlineColor,
          style.transform,
          style.filter,
          style.textDecorationLine,
          style.visibility,
        ].join('|'),
      );
    };
    let up: Element | null = element;
    for (let level = 0; level < 3 && up !== null; level++, up = up.parentElement) {
      add(up);
      add(up, '::before');
      add(up, '::after');
    }
    for (const child of [...element.querySelectorAll('*')].slice(0, 12)) {
      add(child);
      add(child, '::before');
    }
    return parts.join('\n');
  };
  (window as unknown as { boxes: Probe }).boxes = probe;
}

type Probed = { boxes: Probe };

const arm = (
  selector: string,
  gone: boolean,
  types: readonly string[],
  timeout: number,
): Promise<void> =>
  page.evaluate(
    (a) => (window as unknown as Probed).boxes.arm(a.selector, a.gone, a.types, a.timeout),
    { selector, gone, types, timeout },
  );
const frame = (): Promise<Frame | null> =>
  page.evaluate(() => (window as unknown as Probed).boxes.result);
const fitOf = (selector: string): Promise<Fit | null> =>
  page.evaluate((s) => (window as unknown as Probed).boxes.fit(s), selector);
const settle = (selector: string): Promise<void> =>
  page.evaluate((s) => (window as unknown as Probed).boxes.settle(s), selector);
const trace = (selector: string, mark: string, ms: number): Promise<readonly number[][]> =>
  page.evaluate((a) => (window as unknown as Probed).boxes.trace(a.selector, a.mark, a.ms), {
    selector,
    mark,
    ms,
  });

// ------------------------------------------------------------------ readings

interface Timing extends Frame {
  readonly on: 'press' | 'release' | 'key' | 'hover';
}

interface Row {
  readonly scene: string;
  readonly name: string;
  readonly open: readonly Timing[];
  readonly close: readonly Timing[];
  readonly fit: Fit | null;
  readonly note?: string;
}
const rows: Row[] = [];

const middle = async (target: Locator): Promise<{ x: number; y: number }> => {
  await target.scrollIntoViewIfNeeded();
  const rect = await target.boundingBox();
  if (rect === null) throw new Error('nothing to press');
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
};

/** A press of the pointer, held: timed from the press when that is what answers, else from the release. */
async function press(
  target: Locator,
  selector: string,
  options: { gone?: boolean; button?: 'left' | 'right' } = {},
): Promise<Timing | null> {
  const { gone = false, button = 'left' } = options;
  const at = await middle(target);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(150);
  await arm(selector, gone, ['pointerdown'], HOLD_MS);
  await page.mouse.down({ button });
  const early = await frame();
  if (early !== null) {
    await page.mouse.up({ button });
    return { ...early, on: 'press' };
  }
  await arm(selector, gone, ['pointerup'], 5000);
  await page.mouse.up({ button });
  const late = await frame();
  return late === null ? null : { ...late, on: 'release' };
}

async function key(chord: string, selector: string, gone = false): Promise<Timing | null> {
  await arm(selector, gone, ['keydown'], 5000);
  await page.keyboard.press(chord);
  const seen = await frame();
  return seen === null ? null : { ...seen, on: 'key' };
}

/** The pointer arrives on something that opens under it. */
async function hover(target: Locator, selector: string): Promise<Timing | null> {
  const at = await middle(target);
  await arm(selector, false, ['pointermove'], 5000);
  await page.mouse.move(at.x, at.y);
  const seen = await frame();
  return seen === null ? null : { ...seen, on: 'hover' };
}

const away = async (): Promise<void> => {
  await page.mouse.move(W - 360, 420);
};

async function picture(name: string, selector: string): Promise<void> {
  if (SHOTS === null) return;
  const fit = await fitOf(selector);
  if (fit === null) return;
  const pad = 24;
  const x = Math.max(0, Math.floor(fit.x - pad));
  const y = Math.max(0, Math.floor(fit.y - pad));
  await page.screenshot({
    path: join(SHOTS, `${name}.png`),
    clip: {
      x,
      y,
      width: Math.min(W - x, Math.ceil(fit.width + 2 * pad)),
      height: Math.min(H - y, Math.ceil(fit.height + 2 * pad)),
    },
  });
}

interface BoxSpec {
  readonly scene: string;
  /** What it is, as the table names it; also the picture's file name. */
  readonly name: string;
  readonly box: string;
  /** The box itself, when `box` names what arrives inside it: what is read, pictured and seen leaving. */
  readonly shell?: string;
  /** Opens it: a press on this, or a key. */
  readonly trigger?: () => Locator;
  readonly button?: 'left' | 'right';
  readonly chord?: string;
  readonly byHover?: boolean;
  /** Closes it: Escape unless said. */
  readonly close?: 'escape' | 'trigger' | 'away' | { readonly chord: string };
  readonly before?: () => Promise<void>;
  /** With the box open and still, before it is read. */
  readonly opened?: () => Promise<void>;
  readonly takes?: number;
  readonly note?: string;
}

async function box(spec: BoxSpec): Promise<void> {
  const open: Timing[] = [];
  const close: Timing[] = [];
  let fit: Fit | null = null;
  const shell = spec.shell ?? spec.box;
  try {
    for (let take = 0; take < (spec.takes ?? TAKES); take++) {
      await spec.before?.();
      const trigger = spec.trigger?.();
      const seen =
        spec.chord !== undefined
          ? await key(spec.chord, spec.box)
          : trigger === undefined
            ? null
            : spec.byHover
              ? await hover(trigger, spec.box)
              : await press(trigger, spec.box, { button: spec.button ?? 'left' });
      if (seen === null) throw new Error('it did not open');
      open.push(seen);
      await settle(shell);
      if (take === 0) {
        await spec.opened?.();
        if (!spec.byHover) await away();
        await page.waitForTimeout(80);
        fit = await fitOf(shell);
        await picture(`${spec.scene}-${spec.name}`, shell);
      }
      const how = spec.close ?? 'escape';
      const gone =
        how === 'escape'
          ? await key('Escape', shell, true)
          : how === 'away'
            ? await (async () => {
                await arm(shell, true, ['pointermove'], 5000);
                await away();
                const left = await frame();
                return left === null ? null : { ...left, on: 'hover' as const };
              })()
            : how === 'trigger'
              ? trigger === undefined
                ? null
                : await press(trigger, shell, { gone: true })
              : await key(how.chord, shell, true);
      if (gone !== null) close.push(gone);
      await page.waitForFunction(
        (selector) =>
          [...document.querySelectorAll(selector)].every(
            (element) => element.getClientRects().length === 0,
          ),
        shell,
        { timeout: 5000 },
      );
      await away();
      await page.waitForTimeout(250);
    }
  } catch (error) {
    say(`  FAILED ${spec.scene} · ${spec.name}: ${(error as Error).message.split('\n')[0]}`);
    await page.keyboard.press('Escape').catch(() => undefined);
    await page.keyboard.press('Escape').catch(() => undefined);
    await away().catch(() => undefined);
  }
  rows.push({
    scene: spec.scene,
    name: spec.name,
    open,
    close,
    fit,
    ...(spec.note === undefined ? {} : { note: spec.note }),
  });
  line(rows[rows.length - 1] as Row);
}

interface Audit {
  readonly scene: string;
  readonly where: string;
  readonly controls: number;
  /** Controls whose look did not change with the pointer on them. */
  readonly noHover: readonly string[];
  /** Controls no rule of the styles answers a press on. */
  readonly noPress: readonly string[];
}
const audits: Audit[] = [];

/** Every pressable thing in sight under `scope`: does it answer the pointer, and a press? */
async function pointers(scene: string, where: string, scope: string): Promise<void> {
  if (values['no-pointers']) return;
  try {
    const found = await page.evaluate(
      (s) => (window as unknown as Probed).boxes.pressables(s),
      scope,
    );
    const look = (index: number): Promise<string> =>
      page.evaluate((i) => (window as unknown as Probed).boxes.look(i), index);
    const noHover: string[] = [];
    for (const target of found) {
      // Rest somewhere that is no control, then arrive.
      await page.mouse.move(W - 6, H - 6);
      await page.waitForTimeout(60);
      const rest = await look(target.index);
      await page.mouse.move(target.x, target.y);
      await page.waitForTimeout(90);
      if ((await look(target.index)) === rest) noHover.push(target.label);
    }
    await page.mouse.move(W - 6, H - 6);
    const noPress = found.filter((target) => !target.pressed).map((target) => target.label);
    audits.push({ scene, where, controls: found.length, noHover, noPress });
    say(
      `${`${scene} · pointer on ${where}`.padEnd(46)} ${found.length} controls, ${noHover.length} with no answer to the pointer, ${noPress.length} with no answer to a press`,
    );
    for (const label of noHover) say(`    no hover: ${label}`);
    for (const label of noPress) say(`    no press: ${label}`);
  } catch (error) {
    say(`  FAILED ${scene} · pointer on ${where}: ${(error as Error).message.split('\n')[0]}`);
  }
}

/** Something that changes in place, with no box of its own: only its latency is read. */
async function change(
  scene: string,
  name: string,
  act: () => Promise<Timing | null>,
  reset?: () => Promise<void>,
  takes = TAKES,
  prepare?: () => Promise<void>,
): Promise<void> {
  const open: Timing[] = [];
  try {
    for (let take = 0; take < takes; take++) {
      if (prepare !== undefined) {
        await prepare();
        await page.waitForTimeout(350);
      }
      const seen = await act();
      if (seen === null) throw new Error('nothing changed');
      open.push(seen);
      await page.waitForTimeout(450);
      await reset?.();
      await page.waitForTimeout(350);
    }
  } catch (error) {
    say(`  FAILED ${scene} · ${name}: ${(error as Error).message.split('\n')[0]}`);
  }
  rows.push({ scene, name, open, close: [], fit: null });
  line(rows[rows.length - 1] as Row);
}

const sorted = (list: readonly Timing[]): number[] =>
  list.map((entry) => entry.ms).sort((a, b) => a - b);
const median = (list: readonly Timing[]): number | null => {
  const ordered = sorted(list);
  if (ordered.length === 0) return null;
  const mid = Math.floor(ordered.length / 2);
  const value =
    ordered.length % 2 === 1
      ? (ordered[mid] as number)
      : ((ordered[mid - 1] as number) + (ordered[mid] as number)) / 2;
  return Math.round(value * 10) / 10;
};
const worst = (list: readonly Timing[]): number | null => {
  const ordered = sorted(list);
  const value = ordered[ordered.length - 1];
  return value === undefined ? null : Math.round(value * 10) / 10;
};
const first = (list: readonly Timing[]): number | null =>
  list[0] === undefined ? null : Math.round(list[0].ms * 10) / 10;
const cell = (value: number | null): string => (value === null ? '—' : String(value)).padStart(6);

/** Under a row over the budget: the long frames of its slowest take. */
function longOf(row: Row): void {
  const slowest = [...row.open].sort((a, b) => b.ms - a.ms)[0];
  if (slowest === undefined || slowest.ms < 50) return;
  for (const text of slowest.long) say(`    long frame ${text}`);
}

function line(row: Row): void {
  const fit =
    row.fit === null
      ? ''
      : `  box ${row.fit.width}×${row.fit.height}  head ${row.fit.head}  foot ${row.fit.foot}${row.fit.scrolls ? '  scrolls' : ''}`;
  say(
    `${`${row.scene} · ${row.name}`.padEnd(46)} open${cell(median(row.open))} ms (first${cell(first(row.open))}, worst${cell(worst(row.open))}, on ${row.open[0]?.on ?? '—'})  close${cell(median(row.close))} ms${fit}`,
  );
  longOf(row);
}

// -------------------------------------------------------------------- scenes

const goTo = async (hash: string, ready: string): Promise<void> => {
  await page.evaluate((next) => {
    window.location.hash = next;
  }, hash);
  await page.locator(ready).first().waitFor();
  await page.waitForTimeout(500);
  await page.evaluate(install);
};

// The gallery also draws still specimens of each part; only what a press hangs up is read.
const MENU = '.ui-positioner > .ui-menu';
const POPOVER = '.ui-positioner > .ui-popover';
const DIALOG = '.ui-dialog-viewport .ui-dialog';

/** The kit's own parts, on the gallery page: each with a little and with a lot. */
async function kit(): Promise<void> {
  await goTo('#/dev/gallery/floating', 'text=Context menu: right-click here');
  const live = page.locator('main, body').first();
  await box({
    scene: 'kit',
    name: 'menu-six-rows',
    box: MENU,
    trigger: () => live.getByRole('button', { name: 'Thread', exact: true }),
  });
  await box({
    scene: 'kit',
    name: 'menu-checks',
    box: MENU,
    trigger: () => live.getByRole('button', { name: 'View' }),
  });
  await box({
    scene: 'kit',
    name: 'menu-many-rows-filter',
    box: MENU,
    trigger: () => live.getByRole('button', { name: 'Open file' }),
  });
  await box({
    scene: 'kit',
    name: 'menu-no-match',
    box: MENU,
    trigger: () => live.getByRole('button', { name: 'Open file' }),
    opened: async () => {
      await page.keyboard.insertText('zzzz');
      await page.waitForTimeout(200);
    },
    takes: 1,
  });
  await box({
    scene: 'kit',
    name: 'context-menu',
    box: MENU,
    button: 'right',
    trigger: () => page.getByText('Context menu: right-click here'),
  });
  await box({
    scene: 'kit',
    name: 'popover-small-form',
    box: POPOVER,
    trigger: () => live.getByRole('button', { name: 'Notifications' }),
  });
  await box({
    scene: 'kit',
    name: 'dialog-one-field',
    box: DIALOG,
    trigger: () => live.getByRole('button', { name: 'Open a dialog' }),
  });
  await box({
    scene: 'kit',
    name: 'confirm-one-line',
    box: DIALOG,
    trigger: () => live.getByRole('button', { name: 'await confirm(…)', exact: true }),
  });
}

/**
 * One open usage box, each tool chosen in turn by a quick click on its mark:
 * how tall the box is for it, and whether the edge the box hangs from and the
 * mark under the pointer stay where they are while the height changes.
 */
async function chooseEach(scene: string, ring: Locator): Promise<void> {
  await hover(ring, '.usage-popover');
  await settle('.usage-popover');
  const marks = await page
    .locator('.usage-popover [role="tab"]')
    .evaluateAll((all) => all.map((element) => element.getAttribute('data-provider') ?? ''));
  if (marks.length === 0) return;
  // The box hangs by its foot when it stands above its ring, by its top when below.
  const above = await page
    .locator('.usage-popover')
    .evaluate((element) => element.getAttribute('data-side') === 'top');
  const spread = (list: readonly number[]): number =>
    list.length === 0 ? 0 : Math.round((Math.max(...list) - Math.min(...list)) * 10) / 10;
  for (const id of [...marks.slice(1), marks[0] ?? '']) {
    const mark = page.locator(`.usage-popover [role="tab"][data-provider="${id}"]`);
    const at = await middle(mark);
    const tracing = trace('.usage-popover', `[role="tab"][data-provider="${id}"]`, 700);
    // A quick click, well inside the rest that would choose it by itself.
    await arm(
      `.usage-popover .usage-panel[data-provider="${id}"][data-shown]`,
      false,
      ['pointerdown', 'pointerup'],
      3000,
    );
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
    const seen = await frame();
    const traced = await tracing;
    await settle('.usage-popover');
    const fit = await fitOf('.usage-popover');
    await picture(`${scene}-usage-chosen-${id}`, '.usage-popover');
    const hung = spread(traced.map((row) => (above ? row[1] : row[0]) ?? 0));
    const free = spread(traced.map((row) => (above ? row[0] : row[1]) ?? 0));
    const moved = Math.max(
      spread(traced.map((row) => row[2] ?? 0)),
      spread(traced.map((row) => row[3] ?? 0)),
    );
    rows.push({
      scene,
      name: `usage-chosen-${id}`,
      open: seen === null ? [] : [{ ...seen, on: seen.by === 'pointerdown' ? 'press' : 'release' }],
      close: [],
      fit,
      note: `hangs by its ${above ? 'foot' : 'top'}: that edge moved ${hung} px, the mark under the pointer ${moved} px, the free edge ${free} px`,
    });
    line(rows[rows.length - 1] as Row);
    say(`    ${rows[rows.length - 1]?.note}`);
  }
  // The pointer is still on the last mark: its name shows, away from what is being read.
  await page.waitForTimeout(900);
  const around = await fitOf('.usage-popover');
  if (SHOTS !== null && around !== null) {
    const y = Math.max(0, Math.floor(around.y - 64));
    await page.screenshot({
      path: join(SHOTS, `${scene}-usage-mark-name.png`),
      clip: {
        x: Math.max(0, Math.floor(around.x - 24)),
        y,
        width: Math.ceil(around.width + 48),
        height: Math.min(H - y, Math.ceil(around.height + 128)),
      },
    });
  }
  await away();
  await page.waitForTimeout(500);
}

/** The usage box over fixtures: one ring per tool, then each mark of its row. */
async function usage(): Promise<void> {
  await goTo('#/dev/usage/switch', '[data-usage-rings] .usage-indicator');
  const ring = (id: string): Locator =>
    page.locator(`[data-usage-rings] .usage-indicator[data-provider="${id}"]`);
  const ids = await page
    .locator('[data-usage-rings] .usage-indicator')
    .evaluateAll((all) => all.map((element) => element.getAttribute('data-provider') ?? ''));
  // As the page has them, at its top: the box hangs below its ring.
  await chooseEach('usage-below', ring(ids[0] ?? ''));
  // As the app has its ring, at the foot of the left column: the box stands above it.
  await page.locator('[data-usage-rings]').evaluate((element) => {
    const rings = element as HTMLElement;
    rings.style.position = 'fixed';
    rings.style.left = '24px';
    rings.style.bottom = '12px';
  });
  await page.waitForTimeout(300);
  for (const id of ids) {
    await box({
      scene: 'usage',
      name: `opens-on-${id}`,
      box: '.usage-popover',
      trigger: () => ring(id),
      byHover: true,
      close: 'away',
      note: 'opens under the pointer after a wait of 250 ms',
    });
  }
  await away();
  await page.waitForTimeout(400);
  await chooseEach('usage', ring(ids[0] ?? ''));
  // A tool with three accounts: the tallest thing the box can hold.
  await page.locator('[data-several]').click();
  await page.waitForTimeout(400);
  await box({
    scene: 'usage',
    name: 'three-accounts-opens-on-codex',
    box: '.usage-popover',
    trigger: () => ring('codex'),
    byHover: true,
    close: 'away',
    takes: 1,
  });
  await box({
    scene: 'usage',
    name: 'three-accounts-opens-on-claude',
    box: '.usage-popover',
    trigger: () => ring('claude'),
    byHover: true,
    close: 'away',
    takes: 1,
  });
  await away();
  await page.waitForTimeout(400);
  await chooseEach('usage-three-accounts', ring('claude'));
  await page.locator('[data-several]').click();
}

const main = '.shell-section:not([hidden]) > .shell-main';
const side = '.shell-section:not([hidden]) > .shell-sidebar';

/** The Code section of the real app: a project, the new-thread screen, a thread. */
async function code(): Promise<void> {
  await goTo('#/', '.code-side');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, project);
  await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
  await page.waitForTimeout(1500);
  const control = (id: string): Locator => page.locator(`${main} [data-control="${id}"]`).first();

  const editor = page.locator(`${main} [role="textbox"]`).first();
  if (values.part !== 'b' && values.part !== 's') {
    await change(
      'code',
      'place-branch-menu-rows',
      () => press(control('branch'), `${MENU} [role^="menuitem"]`),
      async () => {
        await page.keyboard.press('Escape');
      },
      3,
    );
    // The rows of updates at the foot of the left column: six tools, four in sight.
    await page
      .locator('.tu-rows')
      .waitFor({ timeout: 30_000 })
      .catch(() => undefined);
    const updatesFit = await fitOf('.tu-rows');
    await picture('code-update-rows-six', '.tu-rows');
    rows.push({ scene: 'code', name: 'update-rows-six', open: [], close: [], fit: updatesFit });
    line(rows[rows.length - 1] as Row);

    // The composer's own boxes (another lane's look; read here, not changed).
    for (const [name, id, selector] of [
      ['composer-add-menu', 'add', '.ui-menu'],
      ['composer-access-menu', 'access', '.ui-menu'],
      ['composer-model-picker', 'model', '.ui-popover'],
      ['composer-several-tools', 'add-run', '.ui-popover'],
      ['place-project-menu', 'project', '.ui-menu'],
      ['place-workspace-menu', 'workspace', '.ui-menu'],
      ['place-branch-menu-41', 'branch', '.ui-menu'],
      ['greeting-project-menu', 'greeting-project', '.ui-menu'],
    ] as const) {
      await box({
        scene: 'code',
        name,
        box: selector,
        trigger: () => control(id),
        opened: async () => {
          await page.waitForTimeout(id === 'branch' ? 900 : 120);
        },
      });
    }
    for (const [name, text] of [
      ['composer-slash-list', '/'],
      ['composer-mention-list', '@'],
    ] as const) {
      await box({
        scene: 'code',
        name,
        box: '.ui-menu',
        before: async () => {
          await editor.click();
          await page.keyboard.press('Control+a');
          await page.keyboard.press('Backspace');
          await page.waitForTimeout(150);
        },
        chord: text,
        close: 'escape',
        opened: async () => {
          await page.waitForTimeout(300);
        },
      });
      await editor.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
    }

    // The sidebar's menus (another lane's): read, not changed.
    const projectRow = page.locator(`${side} [data-project]`).first();
    await box({
      scene: 'code',
      name: 'sidebar-project-more-menu',
      box: '.ui-menu',
      before: async () => {
        await projectRow.hover();
      },
      trigger: () => projectRow.getByRole('button', { name: 'More' }).first(),
    });
    await box({
      scene: 'code',
      name: 'sidebar-project-context-menu',
      box: '.ui-menu',
      button: 'right',
      trigger: () => projectRow.locator('.ui-row-hit').first(),
    });

    // The usage ring at the foot of the left column, its figures known.
    await box({
      scene: 'code',
      name: 'usage-ring-figures-known',
      box: '.usage-popover',
      trigger: () => page.locator(`${side} .usage-indicator`),
      byHover: true,
      close: 'away',
      note: 'opens under the pointer after a wait of 250 ms',
    });
    await chooseEach('code', page.locator(`${side} .usage-indicator`));
    await pointers('code', 'the title bar', '.shell-titlebar');
    await pointers('code', 'the left column', side);
    await pointers('code', 'the new-thread screen', main);
  }
  if (values.part === 'a') return;

  // The palette: with every command, and with nothing found.
  await box({ scene: 'code', name: 'palette', box: '.ui-palette', chord: 'Control+k' });
  await box({
    scene: 'code',
    name: 'palette-nothing-found',
    box: '.ui-palette',
    chord: 'Control+k',
    opened: async () => {
      await page.keyboard.insertText('zzzzqq');
      await page.waitForTimeout(250);
    },
    takes: 1,
  });

  // Settings: the first opening loads its pages, the later ones have them.
  await box({
    scene: 'code',
    name: 'settings-first-opening',
    box: '.ui-dialog .settings-column',
    shell: '.ui-dialog',
    trigger: () => page.locator(`${side} .shell-gear`),
    takes: 1,
    note: 'the pages are loaded the first time it opens',
  });
  await box({
    scene: 'code',
    name: 'settings',
    box: '.ui-dialog .settings-column',
    shell: '.ui-dialog',
    trigger: () => page.locator(`${side} .shell-gear`),
  });
  await box({
    scene: 'code',
    name: 'settings-by-key',
    box: '.ui-dialog .settings-column',
    shell: '.ui-dialog',
    chord: 'Control+,',
  });
  if (values.part === 's') return;
  await page.keyboard.press('Control+,');
  await page.locator('.ui-dialog .settings-column').waitFor();
  await page.waitForTimeout(600);
  const pages = await page
    .locator('.settings-nav-item')
    .evaluateAll((all) => all.map((element) => element.getAttribute('data-page') ?? ''));
  const settingsFit = await fitOf('.ui-dialog');
  rows.push({ scene: 'code', name: 'settings-dialog', open: [], close: [], fit: settingsFit });
  await pointers('code', 'Settings', '.ui-dialog');
  for (const id of pages) {
    const other = pages.find((candidate) => candidate !== id) ?? id;
    await change(
      'code',
      `settings-page-${id}`,
      () =>
        press(
          page.locator(`.settings-nav-item[data-page="${id}"]`),
          `.settings-column[data-page="${id}"]`,
        ),
      () => picture(`code-settings-page-${id}`, '.ui-dialog'),
      3,
      async () => {
        await page.locator(`.settings-nav-item[data-page="${other}"]`).click();
        await page.locator(`.settings-column[data-page="${other}"]`).waitFor();
      },
    );
  }
  await page.keyboard.press('Escape');
  await page.locator('.ui-dialog').waitFor({ state: 'detached' });

  // A thread: one turn of the scripted tool with steps and a changed file.
  await editor.click();
  await page.keyboard.insertText('tools: tidy the README and check the app entry');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => document.querySelectorAll('.code-main .th-footer').length >= 1,
    undefined,
    { timeout: 90_000 },
  );
  await page.waitForTimeout(2000);
  await page.evaluate(install);
  const head = (name: string): Locator => page.locator(main).getByRole('button', { name }).first();

  const envFit = await fitOf('.env-float');
  await picture('code-environment-cards', '.env-float');
  rows.push({ scene: 'code', name: 'environment-cards', open: [], close: [], fit: envFit });
  line(rows[rows.length - 1] as Row);
  await change(
    'code',
    'environment-off',
    () => press(head('Environment'), '.env-float', { gone: true }),
    async () => {
      await head('Environment').click();
      await page.locator('.env-float').waitFor();
    },
  );
  await head('Environment').click();
  await page.waitForTimeout(400);
  await change(
    'code',
    'environment-on',
    () => press(head('Environment'), '.env-float'),
    async () => {
      await head('Environment').click();
      await page
        .locator('.env-float')
        .waitFor({ state: 'detached' })
        .catch(() => undefined);
    },
  );
  await head('Environment').click();
  await page.waitForTimeout(400);

  // The side panel: opening, closing, its tabs, its menu of tabs.
  await change(
    'code',
    'side-panel-opens-first',
    () => press(head('Toggle side panel'), '.dock-strip'),
    undefined,
    1,
  );
  await page.waitForTimeout(1200);
  await change(
    'code',
    'side-panel-closes',
    () => press(head('Toggle side panel'), '.dock-strip', { gone: true }),
    async () => {
      await page.keyboard.press('Control+Alt+B');
      await page.locator('.dock-strip').waitFor();
    },
  );
  await page.keyboard.press('Control+Alt+B');
  await page
    .locator('.dock-strip')
    .waitFor({ state: 'detached' })
    .catch(() => undefined);
  await page.waitForTimeout(500);
  await change(
    'code',
    'side-panel-opens',
    () => press(head('Toggle side panel'), '.dock-strip'),
    async () => {
      await page.keyboard.press('Control+Alt+B');
      await page
        .locator('.dock-strip')
        .waitFor({ state: 'detached' })
        .catch(() => undefined);
    },
  );
  await page.keyboard.press('Control+Alt+B');
  await page.locator('.dock-strip').waitFor();
  await page.waitForTimeout(800);
  const kinds = await page
    .locator('.dock-tab')
    .evaluateAll((all) =>
      all.map((element) => [
        element.getAttribute('data-kind') ?? '',
        element.getAttribute('data-tab') ?? '',
      ]),
    );
  for (const [kind, id] of kinds) {
    // A shell is started by showing its tab, and a page is loaded by showing its: neither here.
    if (kind === 'terminal' || kind === 'browser' || kind === 'device') continue;
    const other = kinds.find(
      ([k]) => k !== kind && k !== 'terminal' && k !== 'browser' && k !== 'device',
    );
    if (other === undefined) continue;
    await change(
      'code',
      `side-panel-tab-${kind}`,
      () => press(page.locator(`.dock-tab[data-tab="${id}"]`), `.dock-body[data-tab="${id}"]`),
      undefined,
      TAKES,
      async () => {
        await page.locator(`.dock-tab[data-tab="${other[1]}"]`).click();
        await page.locator(`.dock-body[data-tab="${other[1]}"]`).waitFor();
      },
    );
  }
  await box({
    scene: 'code',
    name: 'side-panel-add-a-tab-menu',
    box: '.ui-menu',
    trigger: () => page.getByRole('button', { name: 'Add a tab' }),
  });
  await pointers('code', 'the side panel’s tabs', '.dock-strip');
  await pointers('code', 'a thread', main);
  await page.keyboard.press('Control+Alt+B');
  await page.waitForTimeout(600);

  // Between the two sections: the first visit builds Agents, the later ones find it.
  const tab = (name: string): Locator =>
    page
      .locator('.shell-titlebar')
      .getByRole('tab', { name, exact: true })
      .or(page.locator('.shell-titlebar .ui-seg-item', { hasText: name }));
  await change(
    'code',
    'to-agents-first-visit',
    () => press(tab('Agents').first(), '#section-agents:not([hidden]) > .shell-main'),
    undefined,
    1,
  );
  await page.waitForTimeout(1500);
  await change(
    'code',
    'to-code',
    () => press(tab('Code').first(), '#section-code:not([hidden]) > .shell-main'),
    async () => {
      await tab('Agents').first().click();
      await page.locator('#section-agents:not([hidden])').waitFor();
    },
  );
  await tab('Code').first().click();
  await page.waitForTimeout(600);
  await change(
    'code',
    'to-agents',
    () => press(tab('Agents').first(), '#section-agents:not([hidden]) > .shell-main'),
    async () => {
      await tab('Code').first().click();
      await page.locator('#section-code:not([hidden])').waitFor();
    },
  );
}

/** The Agents section: its dialog, its menus, an agent's room. */
async function agents(): Promise<void> {
  await page.keyboard.press('Control+2');
  await page.waitForSelector('.ag-starts[data-ready]', { timeout: 20_000 });
  await page.evaluate(install);
  await box({
    scene: 'agents',
    name: 'new-agent-dialog',
    box: '.ui-dialog',
    trigger: () => page.locator('[data-action="new-agent"]').first(),
  });
  await page.locator('[data-action="create-chief"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await page.waitForTimeout(500);
  rows.push({
    scene: 'agents',
    name: 'create-chief-dialog',
    open: [],
    close: [],
    fit: await fitOf('.ui-dialog'),
  });
  await picture('agents-create-chief-dialog', '.ui-dialog');
  line(rows[rows.length - 1] as Row);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector('.ag-head-name');
  await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
  await page.waitForTimeout(1500);
  if ((await page.locator('.ag-row[data-agent]:visible').count()) > 0) {
    await box({
      scene: 'agents',
      name: 'agent-row-context-menu',
      box: '.ui-menu',
      button: 'right',
      trigger: () => page.locator('.ag-row[data-agent]:visible').first(),
    });
  }
  const ring = page.locator('.ag-room .usage-indicator');
  if ((await ring.count()) > 0) {
    await box({
      scene: 'agents',
      name: 'usage-ring-in-a-room',
      box: '.usage-popover',
      trigger: () => ring.first(),
      byHover: true,
      close: 'away',
    });
  }
  for (const [name, id, selector] of [
    ['room-add-menu', 'add', '.ui-menu'],
    ['room-model-picker', 'model', '.ui-popover'],
    ['room-access-menu', 'access', '.ui-menu'],
  ] as const) {
    const control = page.locator(`.ag-room [data-control="${id}"]`).first();
    if ((await control.count()) === 0) continue;
    await box({ scene: 'agents', name, box: selector, trigger: () => control });
  }
  await pointers('agents', 'the left column', side);
  await pointers('agents', 'a room', main);
  const details = page.locator('[data-control="details"]').first();
  if ((await details.count()) > 0) {
    await change(
      'agents',
      'details-panel-opens',
      () => press(details, '[data-section="about"]'),
      async () => {
        await details.click();
        await page
          .locator('[data-section="about"]')
          .waitFor({ state: 'detached' })
          .catch(() => undefined);
      },
    );
  }
  await change(
    'agents',
    'schedule-opens',
    () =>
      press(
        page.locator('[data-action="open-schedule"]').first(),
        '.sched, [data-screen="schedule"], .ag-schedule',
      ),
    undefined,
    1,
  );
}

// ----------------------------------------------------------------------- run

try {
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
  await page.waitForTimeout(1500);
  await page.evaluate(install);
  const interval = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        const stamps: number[] = [];
        const tick = (at: number): void => {
          stamps.push(at);
          if (stamps.length < 90) requestAnimationFrame(tick);
          else done(Math.round(((at - (stamps[0] ?? at)) / 89) * 100) / 100);
        };
        requestAnimationFrame(tick);
      }),
  );
  say(
    `${values.label}: window ${JSON.stringify(await page.evaluate(() => [innerWidth, innerHeight]))}, one frame every ${interval} ms, ${TAKES} takes`,
  );
  if (ONLY.has('kit')) await kit();
  if (ONLY.has('usage')) await usage();
  if (ONLY.has('code')) await code();
  if (ONLY.has('agents')) await agents();
  const machine = load();
  say(`machine load over the run: ${machine} %`);
  if (values.out !== undefined) {
    writeFileSync(
      resolve(values.out),
      `${JSON.stringify({ label: values.label, takes: TAKES, frameMs: interval, machine, rows, audits }, null, 2)}\n`,
    );
  }
} finally {
  await app.close().catch(() => undefined);
  await feed.close().catch(() => undefined);
  try {
    removeDir(work);
  } catch (error) {
    say(`could not remove ${work}: ${(error as Error).message}`);
  }
}
