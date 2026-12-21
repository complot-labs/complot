import { afterEach, describe, expect, it } from 'vitest';
import type { ModelEfforts } from '../../shared/composer';
import type { Item, Thread } from '../../shared/sessions';
import type { DriverContext } from '../sessions/driver';
import { createDemoDriver } from '../sessions/drivers/demo';
import { type Harness, makeHarness, projectScope } from '../sessions/engine/testing';
import { type MoveSessions, moveThread } from './move';

/**
 * A Code thread changing tool or model: the engine with the demo tool and a stand-in of it
 * named Beta (its own driver, its own sessions), the way `agents/switch-tool.test.ts` moves an
 * agent.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function boot(): Promise<Harness> {
  const harness = await makeHarness({
    drivers: {
      demo: async () => ({
        default: (ctx: DriverContext) => createDemoDriver(ctx, { delayMs: 1 }),
      }),
      beta: async () => ({
        default: (ctx: DriverContext) =>
          createDemoDriver(ctx, { delayMs: 1, standIn: { id: 'beta', name: 'Beta' } }),
      }),
    },
  });
  cleanup.push(() => harness.dispose());
  return harness;
}

function sessionsOf(harness: Harness): MoveSessions {
  const { engine } = harness;
  return {
    thread: (params) => engine.thread(params),
    threads: (params) => engine.threads(params),
    isReady: (id) => engine.isReady(id),
    controls: (params) => engine.controls(params),
    moveThread: (params) => engine.moveThread(params),
  };
}

const items = (harness: Harness, threadId: string): Item[] => [
  ...harness.engine.items({ threadId, beforeSeq: null, limit: 500 }).items,
];
const texts = (list: readonly Item[]) =>
  list.flatMap((item) => (item.kind === 'text' ? [item.text] : []));
const lines = (list: readonly Item[]) =>
  list.flatMap((item) =>
    item.kind === 'notice' && item.notice.code === 'continuedOn' ? [item.notice.text] : [],
  );

async function idle(harness: Harness, threadId: string): Promise<Thread> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const thread = harness.engine.thread({ id: threadId });
    if (thread !== null && thread.state === 'idle' && thread.queued.length === 0) return thread;
    if (Date.now() > deadline) throw new Error(`the thread did not settle (${thread?.state})`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function say(harness: Harness, threadId: string, text: string): Promise<void> {
  await harness.engine.send({ threadId, text, attachments: [], whenBusy: 'queue' });
  await idle(harness, threadId);
}

async function codeThread(
  harness: Harness,
  providerId = 'demo',
  controls: Record<string, string> = {},
): Promise<Thread> {
  return harness.engine.createThread({
    scope: projectScope,
    cwd: harness.dir,
    providerId,
    controls,
    title: 'Greeting',
    instructions: null,
  });
}

const none = (): ModelEfforts => ({});
const nothing = () => undefined;

describe('a Code thread whose tool changes', () => {
  it('goes on in the same thread on the new tool, which hears the conversation and where the work stands', async () => {
    const harness = await boot();
    const thread = await codeThread(harness);
    await say(harness, thread.id, 'Remember this: the release codename is Juniper');
    await say(harness, thread.id, 'Now run the tools on the greeting');
    const before = items(harness, thread.id).map((item) => item.id);
    // What the Code section knows of the thread: its folder, its branch, its changed files.
    harness.engine.addCarrySource((asked) =>
      asked.id === thread.id
        ? {
            folder: 'C:/work/greeting',
            branch: 'feat/greeting',
            files: [
              { path: 'src/greet.ts', status: 'modified' },
              { path: 'src/hello.ts', status: 'added' },
            ],
          }
        : null,
    );

    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'beta', model: 'demo-deep', effort: null },
      none,
      nothing,
    );
    // The same thread, on the new tool; nothing archived, nothing opened, nothing left out.
    expect(moved.id).toBe(thread.id);
    expect(moved).toMatchObject({ providerId: 'beta', archivedAt: null });
    expect(moved.controls.model).toBe('demo-deep');
    expect(harness.engine.threads({ scope: projectScope, archived: false })).toHaveLength(1);
    expect(harness.engine.threads({ scope: projectScope, archived: true })).toHaveLength(0);
    const after = items(harness, thread.id).map((item) => item.id);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(lines(items(harness, thread.id))).toEqual(['Now on Beta · Demo Deep']);

    // Its next message opens Beta's session with everything in front of it, once.
    await say(harness, thread.id, 'whoami');
    const told = texts(items(harness, thread.id)).at(-1) ?? '';
    expect(told).toContain('Until now it ran on Demo');
    expect(told).toContain('the release codename is Juniper');
    expect(told).toContain('Now run the tools on the greeting');
    expect(told).toContain('Folder: C:/work/greeting');
    expect(told).toContain('Branch: feat/greeting');
    expect(told).toContain('- src/greet.ts');
    expect(told).toContain('- src/hello.ts (new)');
    expect(told).toContain('do not redo it');
    await say(harness, thread.id, 'whoami');
    expect(texts(items(harness, thread.id)).at(-1)).not.toContain('Until now it ran on');
  }, 20_000);

  it('names the files the tool edited when nobody can tell more', async () => {
    const harness = await boot();
    const thread = await codeThread(harness);
    await say(harness, thread.id, 'Run the tools on the greeting');
    harness.engine.addCarrySource(() => ({ folder: harness.dir, branch: null, files: null }));
    await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'beta', model: null, effort: null },
      none,
      nothing,
    );
    await say(harness, thread.id, 'whoami');
    const told = texts(items(harness, thread.id)).at(-1) ?? '';
    expect(told).toContain(`Folder: ${harness.dir}`);
    expect(told).not.toContain('Branch:');
    expect(told).toContain('- src/greet.ts');
  }, 20_000);

  it('takes the new tool’s own access, never the thread’s, and the effort kept with the model', async () => {
    const harness = await boot();
    // The thread runs on the demo tool with its access open; Beta was last used here with edits.
    const thread = await codeThread(harness, 'demo', { access: 'never-ask' });
    await say(harness, thread.id, 'Hello there');
    const earlier = await codeThread(harness, 'beta', { access: 'edits' });
    expect(earlier.controls.access).toBe('edits');

    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'beta', model: 'demo-deep', effort: null },
      () => ({ beta: { 'demo-deep': 'high' } }),
      nothing,
    );
    expect(moved.controls).toMatchObject({ access: 'edits', model: 'demo-deep', effort: 'high' });

    // Back on the demo tool: what was chosen for it here last leaves the sandbox, so it is not
    // taken; the tool's own default is.
    await codeThread(harness, 'demo', { access: 'never-ask' });
    const back = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'demo', model: null, effort: null },
      none,
      nothing,
    );
    expect(back.controls.access).toBe('ask');
  }, 20_000);

  it('with no earlier choice for the tool in the project, starts in that tool’s default', async () => {
    const harness = await boot();
    const thread = await codeThread(harness, 'demo', { access: 'edits' });
    await say(harness, thread.id, 'Hello there');
    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'beta', model: null, effort: null },
      none,
      nothing,
    );
    expect(moved.controls.access).toBe('ask');
  }, 20_000);

  it('lets a running turn finish, says the change comes next, and moves with the next message', async () => {
    const harness = await boot();
    const thread = await codeThread(harness);
    await say(harness, thread.id, 'Hello there');
    await harness.engine.send({
      threadId: thread.id,
      text: 'slow',
      attachments: [],
      whenBusy: 'queue',
    });
    expect(harness.engine.thread({ id: thread.id })?.state).toBe('running');
    // A message waiting in the queue goes to the new tool.
    await harness.engine.send({
      threadId: thread.id,
      text: 'whoami',
      attachments: [],
      whenBusy: 'queue',
    });
    const pending = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'beta', model: null, effort: null },
      none,
      nothing,
    );
    expect(pending.providerId).toBe('demo');
    expect(lines(items(harness, thread.id))).toEqual(['From the next message: Beta · Demo Swift']);
    const done = await idle(harness, thread.id);
    expect(done.providerId).toBe('beta');
    const told = texts(items(harness, thread.id)).at(-1) ?? '';
    expect(told).toContain('Until now it ran on Demo');
    expect(told).toContain('Hello there');
  }, 20_000);

  it('writes one line for changes made one after another, and none in an empty thread', async () => {
    const harness = await boot();
    const empty = await codeThread(harness);
    await moveThread(
      sessionsOf(harness),
      { threadId: empty.id, providerId: 'beta', model: null, effort: null },
      none,
      nothing,
    );
    expect(items(harness, empty.id)).toHaveLength(0);

    const thread = await codeThread(harness);
    await say(harness, thread.id, 'Hello there');
    const sessions = sessionsOf(harness);
    await moveThread(
      sessions,
      { threadId: thread.id, providerId: 'beta', model: null, effort: null },
      none,
      nothing,
    );
    await moveThread(
      sessions,
      { threadId: thread.id, providerId: 'beta', model: 'demo-deep', effort: null },
      none,
      nothing,
    );
    expect(lines(items(harness, thread.id))).toEqual(['Now on Beta · Demo Deep']);
  }, 20_000);

  it('keeps the tool’s own session for another model of the same tool, and says it', async () => {
    const harness = await boot();
    const sessionOf = (id: string) =>
      (
        harness.db
          .prepare('SELECT provider_session_id AS id FROM sessions_threads WHERE id = ?')
          .get(id) as { id: string | null } | undefined
      )?.id ?? null;
    const thread = await codeThread(harness);
    await say(harness, thread.id, 'Hello there');
    const session = sessionOf(thread.id);
    expect(session).toBeTruthy();
    let cancelled: string | null = null;
    await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'demo', model: 'demo-deep', effort: null },
      none,
      (id) => {
        cancelled = id;
      },
    );
    expect(cancelled).toBe(thread.id);
    expect(lines(items(harness, thread.id))).toEqual(['Now on Demo · Demo Deep']);
    await say(harness, thread.id, 'whoami');
    expect(sessionOf(thread.id)).toBe(session);
    expect(texts(items(harness, thread.id)).at(-1)).not.toContain('Until now it ran on');
  }, 20_000);

  it('refuses an agent’s conversation and a tool that is not ready', async () => {
    const harness = await boot();
    const agent = await harness.engine.createThread({
      scope: { kind: 'agent', agentId: 'a1' },
      cwd: harness.dir,
      providerId: 'demo',
      controls: {},
      title: null,
      instructions: null,
    });
    await expect(
      moveThread(
        sessionsOf(harness),
        { threadId: agent.id, providerId: 'beta', model: null, effort: null },
        none,
        nothing,
      ),
    ).rejects.toMatchObject({ code: 'limits.agent' });
    const thread = await codeThread(harness);
    await expect(
      moveThread(
        sessionsOf(harness),
        { threadId: thread.id, providerId: 'gamma', model: null, effort: null },
        none,
        nothing,
      ),
    ).rejects.toMatchObject({ code: 'limits.not_ready' });
  }, 20_000);
});

/**
 * A mode of the effort (`ControlOption.mode`): the demo tool as a tool of its own, Delta, whose
 * effort has the mode "Steady" with the models named. The thread holds it; a model picked is only
 * ever its level.
 */
async function bootWithMode(models: readonly string[]): Promise<Harness> {
  const harness = await makeHarness({
    drivers: {
      delta: async () => ({
        default: (ctx: DriverContext) => {
          const driver = createDemoDriver(ctx, {
            delayMs: 1,
            standIn: { id: 'delta', name: 'Delta' },
          });
          const levels = driver.controls.bind(driver);
          driver.controls = async (values) => {
            const list = await levels(values);
            const model = list.find((control) => control.role === 'model')?.value ?? '';
            if (!models.includes(model)) return list;
            return list.map((control) =>
              control.role !== 'effort'
                ? control
                : {
                    ...control,
                    options: [
                      ...control.options,
                      {
                        id: 'steady',
                        label: 'Steady',
                        hint: null,
                        risk: 'none' as const,
                        group: null,
                        unavailable: null,
                        mode: true as const,
                      },
                    ],
                    value: values.effort === 'steady' ? 'steady' : control.value,
                  },
            );
          };
          return driver;
        },
      }),
    },
  });
  cleanup.push(() => harness.dispose());
  return harness;
}

const dropped = (list: readonly Item[]) =>
  list.flatMap((item) =>
    item.kind === 'notice' && item.notice.code === 'modeDropped' ? [item.notice.text] : [],
  );

describe('a mode of the effort', () => {
  it('goes with its thread to a model that has it, whatever level is kept with that model', async () => {
    const harness = await bootWithMode(['demo-deep', 'demo-swift']);
    const thread = await codeThread(harness, 'delta', { model: 'demo-deep', effort: 'steady' });
    expect(thread.controls).toMatchObject({ model: 'demo-deep', effort: 'steady' });
    await say(harness, thread.id, 'Hello there');
    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'delta', model: 'demo-swift', effort: null },
      () => ({ delta: { 'demo-swift': 'medium' } }),
      nothing,
    );
    expect(moved.controls).toMatchObject({ model: 'demo-swift', effort: 'steady' });
    expect(dropped(items(harness, thread.id))).toEqual([]);
  }, 20_000);

  it('is dropped, with one line, by a model that does not have it', async () => {
    const harness = await bootWithMode(['demo-deep']);
    const thread = await codeThread(harness, 'delta', { model: 'demo-deep', effort: 'steady' });
    await say(harness, thread.id, 'Hello there');
    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'delta', model: 'demo-swift', effort: null },
      none,
      nothing,
    );
    expect(moved.controls).toMatchObject({ model: 'demo-swift', effort: 'low' });
    expect(dropped(items(harness, thread.id))).toEqual([
      'Steady is off: Demo Swift does not have it',
    ]);
    expect(lines(items(harness, thread.id)).at(-1)).toBe('Now on Delta · Demo Swift');
  }, 20_000);

  it('turned off by the person, leaves no line', async () => {
    const harness = await bootWithMode(['demo-deep']);
    const thread = await codeThread(harness, 'delta', { model: 'demo-deep', effort: 'steady' });
    await say(harness, thread.id, 'Hello there');
    const updated = await harness.engine.updateThread({
      id: thread.id,
      controls: { effort: 'high' },
      title: null,
      cwd: null,
      archived: null,
      unread: null,
    });
    expect(updated.controls.effort).toBe('high');
    expect(dropped(items(harness, thread.id))).toEqual([]);
  }, 20_000);

  it('is never what a new thread starts with: the level used before it is', async () => {
    const harness = await bootWithMode(['demo-deep']);
    await codeThread(harness, 'delta', { model: 'demo-deep', effort: 'high' });
    const held = await codeThread(harness, 'delta', { model: 'demo-deep', effort: 'steady' });
    expect(held.controls.effort).toBe('steady');
    expect(harness.engine.defaults({ providerId: 'delta' })).toMatchObject({
      model: 'demo-deep',
      effort: 'high',
    });
    const next = await codeThread(harness, 'delta');
    expect(next.controls).toMatchObject({ model: 'demo-deep', effort: 'high' });
    // Nor from Settings: a mode asked for there is not kept.
    await harness.engine.setDefaults({ providerId: 'delta', controls: { effort: 'steady' } });
    expect(harness.engine.defaults({ providerId: 'delta' }).effort).toBe('high');
  }, 20_000);

  it('a level the model picked does not have falls to that model’s own, and the change is made', async () => {
    const harness = await boot();
    const thread = await codeThread(harness, 'demo', { model: 'demo-deep', effort: 'high' });
    await say(harness, thread.id, 'Hello there');
    const moved = await moveThread(
      sessionsOf(harness),
      { threadId: thread.id, providerId: 'demo', model: 'demo-swift', effort: null },
      none,
      nothing,
    );
    expect(moved.controls).toMatchObject({ model: 'demo-swift', effort: 'low' });
    expect(dropped(items(harness, thread.id))).toEqual([]);
    // What the change itself asks for is still refused when the tool does not offer it.
    await expect(
      harness.engine.updateThread({
        id: thread.id,
        controls: { effort: 'high' },
        title: null,
        cwd: null,
        archived: null,
        unread: null,
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' });
  }, 20_000);
});
