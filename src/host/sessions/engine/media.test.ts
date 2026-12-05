import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Item, ToolCall } from '../../../shared/sessions';
import { encodePng } from '../drivers/demo/pictures';
import { type Harness, ManualDriver, makeHarness, sleep, threadParams } from './testing';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const settle = () => sleep(5);
const png = (seed: number) => encodePng(24, 16, () => [seed, 80, 160, 255]);

function call(name: string, overrides: Partial<ToolCall> = {}): ToolCall {
  return {
    name,
    category: 'other',
    title: name,
    status: 'running',
    detail: null,
    startedAt: 1,
    endedAt: null,
    parentItemId: null,
    ...overrides,
  };
}

async function setup() {
  const driver = new ManualDriver();
  const harness = await makeHarness({ drivers: [driver] });
  const cwd = mkdtempSync(join(tmpdir(), 'complot-media-cwd-'));
  cleanup.push(async () => {
    await harness.dispose();
    rmSync(cwd, { recursive: true, force: true });
  });
  const thread = await harness.engine.createThread({ ...threadParams(), cwd });
  await harness.engine.send({
    threadId: thread.id,
    text: 'look',
    attachments: [],
    whenBusy: 'auto',
  });
  await settle();
  return { harness, driver, engine: harness.engine, thread, cwd, session: driver.last };
}

function itemsOf(harness: Harness, threadId: string): Item[] {
  return [...harness.engine.items({ threadId, beforeSeq: null, limit: 500 }).items];
}

function storedRows(harness: Harness, threadId: string): string {
  const rows = harness.db
    .prepare('SELECT data FROM sessions_items WHERE thread_id = ?')
    .all(threadId) as { data: string }[];
  return rows.map((row) => row.data).join('\n');
}

describe('session engine: media', () => {
  it('keeps a screenshot on disk, never in the database, and lists what a turn made', async () => {
    const { harness, thread, cwd, session } = await setup();
    const data = png(1).toString('base64');
    writeFileSync(join(cwd, 'seen.png'), png(2));
    mkdirSync(join(cwd, 'out'));
    session.emit({ type: 'turnStarted', model: null });
    session.emit({ type: 'tool', id: 's', tool: call('screenshot', { category: 'browser' }) });
    session.emit({
      type: 'tool',
      id: 's',
      tool: call('screenshot', { category: 'browser', status: 'done', endedAt: 2 }),
      media: [{ type: 'inline', mime: 'image/png', data }],
    });
    session.emit({
      type: 'tool',
      id: 'r',
      tool: call('Read', {
        category: 'read',
        status: 'done',
        detail: { type: 'read', path: 'seen.png' },
      }),
    });
    writeFileSync(join(cwd, 'out', 'chart.png'), png(3));
    session.emit({
      type: 'tool',
      id: 'w',
      tool: call('Write', {
        category: 'edit',
        status: 'done',
        detail: { type: 'edit', path: 'out/chart.png', added: 0, removed: 0, patch: null },
      }),
    });
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();

    const all = itemsOf(harness, thread.id);
    const tools = all.filter((item) => item.kind === 'tool');
    const shot = tools[0]?.kind === 'tool' ? tools[0].tool.media?.[0] : undefined;
    expect(shot).toMatchObject({ kind: 'image', origin: 'seen', stored: true, width: 24 });
    expect(existsSync(shot?.path ?? '')).toBe(true);
    expect(shot?.path.startsWith(join(harness.dir, 'media', thread.id))).toBe(true);
    expect(tools[1]?.kind === 'tool' && tools[1].tool.media?.[0]).toMatchObject({
      path: join(cwd, 'seen.png'),
      origin: 'seen',
    });
    const end = all.find((item) => item.kind === 'turnEnd');
    expect(end?.kind === 'turnEnd' && end.summary.media?.map((ref) => ref.name)).toEqual([
      'chart.png',
    ]);
    expect(storedRows(harness, thread.id)).not.toContain(data.slice(0, 64));
  });

  it('adds files found in the turn changes to its end, once each', async () => {
    const { harness, engine, thread, cwd, session } = await setup();
    session.emit({ type: 'turnStarted', model: null });
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    const end = itemsOf(harness, thread.id).find((item) => item.kind === 'turnEnd');
    if (end === undefined || end.turnId === null) throw new Error('no turn end');
    writeFileSync(join(cwd, 'plot.png'), png(4));
    writeFileSync(join(cwd, 'notes.md'), '# notes');
    engine.addTurnMedia(thread.id, end.turnId, [join(cwd, 'plot.png'), 'notes.md', 'gone.pdf']);
    engine.addTurnMedia(thread.id, end.turnId, ['plot.png']);
    const after = itemsOf(harness, thread.id).find((item) => item.kind === 'turnEnd');
    expect(after?.kind === 'turnEnd' && after.summary.media?.map((ref) => ref.name)).toEqual([
      'plot.png',
    ]);
  });

  it('removes a thread with its pictures and gives a fork its own copies', async () => {
    const { harness, engine, thread, session } = await setup();
    session.emit({ type: 'turnStarted', model: null });
    session.emit({
      type: 'tool',
      id: 's',
      tool: call('screenshot', { category: 'browser', status: 'done' }),
      media: [{ type: 'inline', mime: 'image/png', data: png(5).toString('base64') }],
    });
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    const root = join(harness.dir, 'media');
    expect(readdirSync(join(root, thread.id))).toHaveLength(1);

    const fork = await engine.forkThread({ id: thread.id });
    const forked = itemsOf(harness, fork.id).find((item) => item.kind === 'tool');
    const path = forked?.kind === 'tool' ? (forked.tool.media?.[0]?.path ?? '') : '';
    expect(path.startsWith(join(root, fork.id))).toBe(true);
    expect(existsSync(path)).toBe(true);

    await engine.removeThread({ id: thread.id });
    expect(existsSync(join(root, thread.id))).toBe(false);
    expect(existsSync(path)).toBe(true);
  });
});
