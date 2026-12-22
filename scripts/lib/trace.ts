import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

/**
 * A browser trace of the running app, and what it says about a stretch of time: how busy each
 * thread was and on what, how many pictures were presented, and how often each stage of a
 * frame ran. For the measuring scripts; recording costs time of its own, so numbers taken
 * under a trace say where time goes, never how many frames were kept.
 */

const CATEGORIES = [
  'toplevel',
  'benchmark',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'blink',
  'cc',
  'viz',
  'gpu',
  'v8.execute',
];

/** What restyled each element, and why: many events, for a trace that is read event by event. */
export const INVALIDATIONS = ['disabled-by-default-devtools.timeline.invalidationTracking'];

/** Records a trace of everything the app does while `body` runs, into `file`. */
export async function traced(
  page: Page,
  file: string,
  body: () => Promise<void>,
  more: readonly string[] = [],
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const collected: unknown[] = [];
  session.on('Tracing.dataCollected', (event) => {
    for (const entry of event.value) collected.push(entry);
  });
  const complete = new Promise<void>((done) =>
    session.once('Tracing.tracingComplete', () => done()),
  );
  await session.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordContinuously',
      includedCategories: [...CATEGORIES, ...more],
      excludedCategories: ['*'],
    },
  });
  try {
    await body();
  } finally {
    await session.send('Tracing.end');
    await complete;
    await session.detach().catch(() => undefined);
    writeFileSync(file, JSON.stringify({ traceEvents: collected }));
  }
}

interface TraceEvent {
  readonly ph: string;
  readonly name: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly tdur?: number;
  readonly args?: Record<string, unknown>;
}

export interface ThreadBusy {
  /** `process / thread`. */
  readonly label: string;
  /** Busy time, in ms per second of the trace. */
  readonly msPerSecond: number;
  /** Self time by event name, in ms per second, largest first. */
  readonly top: readonly (readonly [string, number])[];
}

export interface TraceSummary {
  readonly seconds: number;
  readonly threads: readonly ThreadBusy[];
  /** The window's main thread, by stage of a frame, in ms per second. */
  readonly stages: Readonly<Record<string, number>>;
  /** How often each of these ran, per second. */
  readonly perSecond: Readonly<Record<string, number>>;
  /** Frames the compositor reported, by what became of them. */
  readonly frames: Readonly<Record<string, number>>;
  /** The longest tasks of the window's main thread, in ms. */
  readonly longestTasks: readonly number[];
}

/** The stage of a frame an event of the window's main thread belongs to. */
function stageOf(name: string): string {
  if (
    name === 'UpdateLayoutTree' ||
    name === 'RecalculateStyles' ||
    name === 'ParseAuthorStyleSheet'
  )
    return 'style';
  if (
    name === 'Layout' ||
    name === 'UpdateLayerTree' ||
    name === 'IntersectionObserverController::computeIntersections'
  )
    return 'layout';
  if (
    name === 'PrePaint' ||
    name === 'Paint' ||
    name === 'PaintImage' ||
    name === 'Layerize' ||
    name === 'Commit' ||
    name === 'UpdateLayer' ||
    name === 'CompositeLayers' ||
    name === 'PaintArtifactCompositor::Update' ||
    name.startsWith('LocalFrameView::RunPaint') ||
    name.startsWith('LocalFrameView::RunPrePaint') ||
    name.startsWith('LocalFrameView::PushPaint')
  )
    return 'paint';
  if (
    name === 'FunctionCall' ||
    name === 'EvaluateScript' ||
    name === 'v8.callFunction' ||
    name === 'V8.Execute' ||
    name === 'TimerFire' ||
    name === 'FireAnimationFrame' ||
    name === 'EventDispatch' ||
    name === 'RunMicrotasks' ||
    name === 'v8.run' ||
    name === 'MinorGC' ||
    name === 'MajorGC' ||
    name.startsWith('V8.GC') ||
    name.startsWith('v8.')
  )
    return 'script';
  return 'other';
}

/** Reads a trace file and sums it up, optionally only between two of its own timestamps (µs). */
export function summarize(file: string, from?: number, to?: number): TraceSummary {
  const all = (JSON.parse(readFileSync(file, 'utf8')) as { traceEvents: TraceEvent[] }).traceEvents;
  const processNames = new Map<number, string>();
  const threadNames = new Map<string, string>();
  for (const event of all) {
    if (event.ph !== 'M') continue;
    const name = String((event.args as { name?: string } | undefined)?.name ?? '');
    if (event.name === 'process_name') processNames.set(event.pid, name);
    if (event.name === 'thread_name') threadNames.set(`${event.pid}:${event.tid}`, name);
  }
  const inside = (event: TraceEvent): boolean =>
    (from === undefined || event.ts >= from) && (to === undefined || event.ts <= to);
  const timed = all.filter(
    (event) => event.ph === 'X' && typeof event.dur === 'number' && inside(event),
  );
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const event of timed) {
    first = Math.min(first, event.ts);
    last = Math.max(last, event.ts + (event.dur ?? 0));
  }
  const seconds = Math.max(0.001, (last - first) / 1e6);
  const byThread = new Map<string, TraceEvent[]>();
  for (const event of timed) {
    const key = `${event.pid}:${event.tid}`;
    const list = byThread.get(key) ?? [];
    list.push(event);
    byThread.set(key, list);
  }
  const threads: ThreadBusy[] = [];
  const stages: Record<string, number> = {};
  let longestTasks: number[] = [];
  for (const [key, list] of byThread) {
    list.sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const self = new Map<string, number>();
    const stack: { event: TraceEvent; end: number; child: number }[] = [];
    const tops: number[] = [];
    let busy = 0;
    const close = (upTo: number): void => {
      while (stack.length > 0 && (stack.at(-1) as { end: number }).end <= upTo) {
        const done = stack.pop() as { event: TraceEvent; end: number; child: number };
        const mine = Math.max(0, (done.event.dur ?? 0) - done.child) / 1000;
        self.set(done.event.name, (self.get(done.event.name) ?? 0) + mine);
      }
    };
    for (const event of list) {
      close(event.ts);
      const parent = stack.at(-1);
      if (parent === undefined) {
        busy += (event.dur ?? 0) / 1000;
        tops.push((event.dur ?? 0) / 1000);
      } else parent.child += event.dur ?? 0;
      stack.push({ event, end: event.ts + (event.dur ?? 0), child: 0 });
    }
    close(Number.POSITIVE_INFINITY);
    const [pid] = key.split(':');
    const process = processNames.get(Number(pid)) ?? `pid ${pid}`;
    const thread = threadNames.get(key) ?? key;
    const top = [...self.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, ms]) => [name, Math.round((ms / seconds) * 10) / 10] as const);
    threads.push({
      label: `${process} / ${thread}`,
      msPerSecond: Math.round((busy / seconds) * 10) / 10,
      top,
    });
    if (process === 'Renderer' && thread === 'CrRendererMain') {
      for (const [name, ms] of self) {
        const stage = stageOf(name);
        stages[stage] = (stages[stage] ?? 0) + ms / seconds;
      }
      longestTasks = tops
        .sort((a, b) => b - a)
        .slice(0, 8)
        .map((ms) => Math.round(ms * 10) / 10);
    }
  }
  threads.sort((a, b) => b.msPerSecond - a.msPerSecond);
  for (const key of Object.keys(stages)) stages[key] = Math.round((stages[key] ?? 0) * 10) / 10;

  const frames: Record<string, number> = {};
  for (const event of all) {
    if (event.name !== 'PipelineReporter' || event.ph !== 'b' || !inside(event)) continue;
    const reporter = (event.args as { frame_reporter?: { state?: string } } | undefined)
      ?.frame_reporter;
    const state = String(reporter?.state ?? 'unknown')
      .replace(/^STATE_/, '')
      .toLowerCase();
    frames[state] = (frames[state] ?? 0) + 1;
  }
  const count = (name: string): number =>
    Math.round((timed.filter((event) => event.name === name).length / seconds) * 10) / 10;
  return {
    seconds: Math.round(seconds * 100) / 100,
    threads: threads.filter((thread) => thread.msPerSecond >= 2).slice(0, 8),
    stages,
    perSecond: {
      drawAndSwap: count('Display::DrawAndSwap'),
      beginMainFrame: count('ProxyMain::BeginMainFrame'),
      paint: count('Paint'),
      layout: count('Layout'),
      style: count('UpdateLayoutTree'),
      functionCall: count('FunctionCall'),
      timerFire: count('TimerFire'),
    },
    frames,
    longestTasks,
  };
}

export function formatTrace(summary: TraceSummary): string {
  const lines: string[] = [];
  lines.push(`    trace ${summary.seconds} s; busy per thread, ms per second:`);
  for (const thread of summary.threads) {
    lines.push(
      `      ${String(thread.msPerSecond).padStart(6)}  ${thread.label}: ${thread.top
        .slice(0, 8)
        .map(([name, ms]) => `${name} ${ms}`)
        .join(' · ')}`,
    );
  }
  lines.push(
    `    window main thread by stage, ms/s: ${Object.entries(summary.stages)
      .sort((a, b) => b[1] - a[1])
      .map(([name, ms]) => `${name} ${ms}`)
      .join(', ')}`,
  );
  lines.push(
    `    per second: ${Object.entries(summary.perSecond)
      .map(([name, n]) => `${name} ${n}`)
      .join(', ')}`,
  );
  lines.push(
    `    compositor frames: ${Object.entries(summary.frames)
      .map(([state, n]) => `${state} ${n}`)
      .join(', ')}; longest main-thread tasks (ms): ${summary.longestTasks.join(', ')}`,
  );
  return lines.join('\n');
}

interface ProfileNode {
  readonly id: number;
  readonly callFrame: {
    readonly functionName: string;
    readonly url: string;
    readonly lineNumber: number;
  };
  readonly children?: readonly number[];
}

export interface ProfileSummary {
  readonly seconds: number;
  /** Self time by function, in ms per second, largest first. */
  readonly self: readonly (readonly [string, number])[];
  /** Time under each function (itself and what it calls), in ms per second, largest first. */
  readonly total: readonly (readonly [string, number])[];
}

/**
 * Samples the window's script while `body` runs: which functions the time is in. Names are
 * the build's own, so read it on a build made without minifying.
 */
export async function profiled(page: Page, body: () => Promise<void>): Promise<ProfileSummary> {
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 200 });
  await session.send('Profiler.start');
  try {
    await body();
  } finally {
    // Stopped below, whatever the body did.
  }
  const { profile } = await session.send('Profiler.stop');
  await session.detach().catch(() => undefined);
  const nodes = new Map<number, ProfileNode>();
  const parent = new Map<number, number>();
  for (const node of profile.nodes as readonly ProfileNode[]) {
    nodes.set(node.id, node);
    for (const child of node.children ?? []) parent.set(child, node.id);
  }
  const label = (node: ProfileNode): string => {
    const file = node.callFrame.url.split('/').at(-1) ?? '';
    const name = node.callFrame.functionName || '(anonymous)';
    return file === '' ? name : `${name} ${file}:${node.callFrame.lineNumber + 1}`;
  };
  const seconds = Math.max(0.001, (profile.endTime - profile.startTime) / 1e6);
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  for (let index = 0; index < samples.length; index++) {
    const ms = (deltas[index] ?? 0) / 1000;
    const node = nodes.get(samples[index] as number);
    if (node === undefined) continue;
    const own = label(node);
    self.set(own, (self.get(own) ?? 0) + ms);
    const seen = new Set<string>();
    for (let at: ProfileNode | undefined = node; at !== undefined; ) {
      const name = label(at);
      if (!seen.has(name)) {
        seen.add(name);
        total.set(name, (total.get(name) ?? 0) + ms);
      }
      const up = parent.get(at.id);
      at = up === undefined ? undefined : nodes.get(up);
    }
  }
  const top = (map: Map<string, number>, count: number): (readonly [string, number])[] =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, count)
      .map(([name, ms]) => [name, Math.round((ms / seconds) * 10) / 10] as const);
  return { seconds: Math.round(seconds * 100) / 100, self: top(self, 60), total: top(total, 400) };
}
