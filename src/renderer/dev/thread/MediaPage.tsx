import { useEffect, useMemo, useState } from 'react';
import type { Item, MediaRef } from '../../../shared/sessions';
import { Timeline } from '../../features/thread';
import { presetToggle } from '../../features/thread/open-state';
import { CWD, Script } from './fixtures';
import { Bar, Stage, useActionLog, useStageWidth } from './parts';

/**
 * Pictures and files in a thread: what the steps saw under a folded group,
 * a running turn whose pictures arrive, an opened step, a picture that is no
 * longer kept, and a turn that made a chart, a PDF and a CSV. Pictures are
 * drawn here in the theme's own colors; nothing is read from disk.
 */

type Variant = 'done' | 'running' | 'opened' | 'viewer';

const STORE = 'C:\\data\\sessions\\media\\t-demo';
const MISSING = `${STORE}\\9f86d0.png`;

function seen(path: string, stored = false): MediaRef {
  return {
    kind: 'image',
    path,
    name: path.slice(path.lastIndexOf('\\') + 1),
    bytes: 182_000,
    width: 1280,
    height: 800,
    origin: 'seen',
    ...(stored ? { stored: true } : {}),
  };
}

function made(path: string, kind: MediaRef['kind'], bytes: number): MediaRef {
  return { kind, path, name: path.slice(path.lastIndexOf('\\') + 1), bytes, origin: 'made' };
}

const SHOTS = [1, 2, 3, 4].map((n) => seen(`${STORE}\\shot-${n}.png`, true));
const MOCKUP = seen(`${CWD}\\design\\mockup.png`);
const HEADER = seen(`${CWD}\\design\\header.png`);
const CHART = made(`${CWD}\\out\\chart.png`, 'image', 48_210);
const REPORT = made(`${CWD}\\out\\report.pdf`, 'file', 912_384);
const DATA = made(`${CWD}\\out\\data.csv`, 'file', 2_310);

const ANSWER = `The page matches the mockups, except the header: its button sits 8 px lower than in \`design/header.png\`. I drew the quarter numbers:

![Revenue by quarter](out/chart.png)

The [report](out/report.pdf) and the [data](out/data.csv) are next to it.`;

function thread(variant: Variant): Item[] {
  // Ids of their own: a variant's opened groups are remembered by id.
  const s = new Script(variant.slice(0, 2));
  s.user('Check the landing page against the mockups, then chart the quarter numbers');
  s.reasoning('I will look at the page and the mockups first, then draw the numbers.', 4000);
  const shot = (ref: MediaRef, status: 'done' | 'running' = 'done') => {
    const id = s.tool(
      'screenshot',
      'browser',
      'Screenshot',
      { type: 'generic', input: '{}', output: null },
      { ms: 900, status },
    );
    const item = s.items.at(-1);
    if (item?.kind === 'tool')
      s.items[s.items.length - 1] = { ...item, tool: { ...item.tool, media: [ref] } };
    return id;
  };
  const look = (ref: MediaRef) => {
    s.tool('Read', 'read', ref.path.slice(CWD.length + 1), { type: 'read', path: ref.path });
    const item = s.items.at(-1);
    if (item?.kind === 'tool')
      s.items[s.items.length - 1] = { ...item, tool: { ...item.tool, media: [ref] } };
  };
  shot(SHOTS[0] as MediaRef);
  look(MOCKUP);
  shot(SHOTS[1] as MediaRef);
  look(HEADER);
  if (variant === 'running') {
    shot(SHOTS[2] as MediaRef, 'running');
    return s.items;
  }
  shot(SHOTS[2] as MediaRef);
  shot(seen(MISSING, true));
  for (const ref of [CHART, REPORT, DATA]) {
    s.tool('Write', 'edit', ref.path.slice(CWD.length + 1), {
      type: 'edit',
      path: ref.path,
      added: 0,
      removed: 0,
      patch: null,
    });
    const item = s.items.at(-1);
    if (item?.kind === 'tool')
      s.items[s.items.length - 1] = { ...item, tool: { ...item.tool, media: [ref] } };
  }
  s.text(ANSWER);
  s.end({ durationMs: 48_000, filesChanged: 3, media: [CHART, REPORT, DATA] });
  return s.items;
}

const drawn = new Map<string, string>();

/** A picture in the theme's colors: a page, or a bar chart for the chart. */
function draw(path: string): string | undefined {
  const known = drawn.get(path);
  if (known !== undefined) return known;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 400;
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  const probe = document.createElement('span');
  document.body.append(probe);
  const color = (token: string): string => {
    probe.style.color = `var(${token})`;
    return getComputedStyle(probe).color;
  };
  const seed = [...path].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  context.fillStyle = color('--bg-window');
  context.fillRect(0, 0, 640, 400);
  context.fillStyle = color('--bg-surface');
  context.fillRect(20, 20, 600, 360);
  if (path.endsWith('chart.png')) {
    const bars = [0.42, 0.68, 0.55, 0.81];
    bars.forEach((value, index) => {
      context.fillStyle = color(index === 3 ? '--accent' : '--text-3');
      const height = value * 280;
      context.fillRect(80 + index * 130, 350 - height, 72, height);
    });
  } else {
    const hues = ['--accent', '--ok', '--warn', '--bad'];
    context.fillStyle = color('--text');
    context.fillRect(60, 64, 260 + (seed % 5) * 30, 24);
    context.fillStyle = color('--text-3');
    for (let line = 0; line < 5; line++) {
      context.fillRect(60, 120 + line * 28, 480 - ((line * 67 + seed) % 200), 10);
    }
    context.fillStyle = color(hues[seed % hues.length] as string);
    context.fillRect(60, 290 + (path.includes('header') ? 8 : 0), 140, 44);
  }
  probe.remove();
  const url = canvas.toDataURL('image/png');
  drawn.set(path, url);
  return url;
}

function MediaPage({ variant }: { readonly variant: Variant }) {
  const [width, setWidth] = useStageWidth();
  const { actions: logged, last, say } = useActionLog();
  const items = useMemo(() => thread(variant), [variant]);
  const [ready, setReady] = useState(variant !== 'opened');
  useEffect(() => {
    if (variant !== 'opened') return;
    // The group of steps open, and the step whose picture was let go open with it.
    const first = items.find((item) => item.kind === 'reasoning');
    if (first !== undefined) presetToggle(`work:${first.id}`, true);
    const gone = items.find(
      (item) => item.kind === 'tool' && item.tool.media?.some((ref) => ref.path === MISSING),
    );
    if (gone !== undefined) presetToggle(gone.id, true);
    setReady(true);
  }, [variant, items]);
  useEffect(() => {
    if (variant !== 'viewer') return;
    // The second picture under the steps, once the timeline has drawn it.
    let tries = 0;
    const timer = setInterval(() => {
      const thumb = document.querySelectorAll<HTMLButtonElement>('.md-strip .md-thumb')[1];
      tries++;
      if (thumb !== undefined) thumb.click();
      if (thumb !== undefined || tries > 50) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [variant]);
  const actions = useMemo(
    () => ({
      ...logged,
      mediaSrc: (path: string) => {
        const full = /^[A-Za-z]:/.test(path) ? path : `${CWD}\\${path.replace(/\//g, '\\')}`;
        if (full === MISSING || !/\.(png|jpe?g)$/i.test(full)) return undefined;
        return draw(full);
      },
      onOpenMedia: (path: string) => say(`onOpenMedia ${path}`),
      onRevealMedia: (path: string) => say(`onRevealMedia ${path}`),
      onSaveMedia: (path: string) => say(`onSaveMedia ${path}`),
    }),
    [logged, say],
  );
  return (
    <div className="flex h-full flex-col">
      <Bar title="Thread · Pictures and files" width={width} onWidth={setWidth} note={last} />
      <Stage width={width} fill>
        {ready && (
          <Timeline
            threadId={`media-${variant}`}
            items={items}
            running={variant === 'running'}
            activity={null}
            {...actions}
          />
        )}
      </Stage>
    </div>
  );
}

export const ThreadMedia = () => <MediaPage variant="done" />;
export const ThreadMediaRunning = () => <MediaPage variant="running" />;
export const ThreadMediaOpened = () => <MediaPage variant="opened" />;
export const ThreadMediaViewer = () => <MediaPage variant="viewer" />;
