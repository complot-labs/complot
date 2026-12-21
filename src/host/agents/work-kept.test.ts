import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, RoutineDraft, RoutineSchedule } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { agentsMigrations } from './migrations';
import { AgentStore } from './store';
import { FakeClock, makeCore, results, until } from './testing';

/**
 * Nothing an agent was left to do is lost, stuck or switched off without the person knowing:
 * over the real engine, the demo tool and the real tool hub.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const draft = (name: string): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
});
const every5: RoutineSchedule = {
  kind: 'interval',
  every: 5,
  unit: 'minutes',
  from: null,
  to: null,
  days: null,
};
const routine = (agentId: string, extra: Partial<RoutineDraft> = {}): RoutineDraft => ({
  agentId,
  name: 'Digest',
  instruction: 'Look at the inbox.',
  schedule: every5,
  timeZone: 'UTC',
  target: 'main',
  ...extra,
});
const notices = (items: readonly Item[], code: string) =>
  items.flatMap((i) => (i.kind === 'notice' && i.notice.code === code ? [i.notice] : []));
const call = (tool: string, args: unknown) => `call ${tool} ${JSON.stringify(args)}`;

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore({ waitMs: 50, ...options });
  cleanup.push(test.dispose);
  const main = (agentId: string) => test.core.require(agentId).mainThreadId as string;
  return { ...test, main };
}

describe('a routine at its tool’s limit', () => {
  it('waits, whatever number of times pass, and runs once when the limit lifts', async () => {
    const clock = new FakeClock(Date.now());
    const { core, say, main, items } = await setup({ clock });
    const agent = await core.create(draft('Writer'));
    await say(agent.id, 'limit reached');
    await until(() => core.status.get(agent.id)?.state === 'limited');
    const resetsAt = core.status.get(agent.id)?.resetsAt as number;
    const made = core.createRoutine(routine(agent.id));
    await clock.advance(25 * MINUTE);
    expect(core.routines.runs(made.id, 10)).toHaveLength(0);
    // Said in one place, on the routine: until when.
    expect(core.routineList(agent.id)[0]).toMatchObject({
      active: true,
      waits: { for: 'limit', until: resetsAt },
      nextRunAt: resetsAt,
    });
    // The tool's figure has room again (another plan): it does not wait for the old reset.
    await say(agent.id, 'limit lifted');
    await until(() => core.routines.runs(made.id, 10)[0]?.outcome === 'completed');
    expect(core.routines.runs(made.id, 10)).toMatchObject([{ missedCount: 5 }]);
    expect(core.routineList(agent.id)[0]?.waits).toBeNull();
    expect(items(main(agent.id)).filter((i) => i.kind === 'user' && i.origin != null)).toHaveLength(
      1,
    );
  }, 30_000);
});

describe('a task behind a turn that did not finish', () => {
  it('ends with its reason, and the chief hears it', async () => {
    const { core, say, sessions, main, items } = await setup();
    const writer = await core.create(draft('Writer'));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    await say(writer.id, 'hello');
    await core.send(writer.id, null, 'slow answer', 'queue');
    await until(() => sessions.thread({ id: main(writer.id) })?.state === 'running');
    await say(
      chief.id,
      call('complot-agents.assign', { agent: 'Writer', task: 'Draft the invitation' }),
    );
    const task = () => core.delegations.list(chief.id)[0];
    expect(task()?.state).toBe('sent');
    await sessions.interrupt({ threadId: main(writer.id) });
    await until(() => task()?.state === 'failed');
    expect(task()).toMatchObject({ reason: 'notStarted' });
    // Off the queue: it never starts later by itself, after the chief was told.
    expect(sessions.thread({ id: main(writer.id) })?.queued).toEqual([]);
    const heard = () =>
      items(main(chief.id)).flatMap((i) =>
        i.kind === 'user' && i.origin?.kind === 'agent' ? [i.text] : [],
      );
    await until(() => heard().length === 1);
    expect(heard()[0]).toContain('The task did not start: the turn before it was stopped');
  }, 30_000);
});

describe('runs missed while nothing could run', () => {
  it('are one line for all of an agent’s, the same one until something else is said', async () => {
    const clock = new FakeClock(new Date(2026, 11, 7, 8, 0).getTime());
    const { core, say, main, items } = await setup({ clock });
    const agent = await core.create(draft('Writer'));
    await say(agent.id, 'hello');
    const zone = { timeZone: null };
    const mail = core.createRoutine(
      routine(agent.id, { name: 'Mail', schedule: { kind: 'daily', time: '09:00' }, ...zone }),
    );
    core.createRoutine(
      routine(agent.id, { name: 'News', schedule: { kind: 'daily', time: '10:00' }, ...zone }),
    );
    clock.sleep(4 * HOUR);
    await clock.advance(MINUTE);
    const lines = () => notices(items(main(agent.id)), 'routinesMissed').map((n) => n.text);
    expect(lines()).toEqual(['Missed: “Mail” at 9:00 am · “News” at 10:00 am']);
    // The routine says it by itself too; it was not run late.
    expect(core.routineList(agent.id).find((r) => r.id === mail.id)).toMatchObject({
      lastOutcome: 'missed',
      missedAt: new Date(2026, 11, 7, 9, 0).getTime(),
    });
    expect(core.routines.runs(mail.id, 5).map((run) => run.outcome)).toEqual(['missed']);
    clock.sleep(24 * HOUR);
    await clock.advance(MINUTE);
    expect(lines()).toEqual([
      'Missed: “Mail” 2 times, the last at 9:00 am · “News” 2 times, the last at 10:00 am',
    ]);
    await say(agent.id, 'thanks');
    clock.sleep(23 * HOUR);
    await clock.advance(MINUTE);
    expect(lines()).toHaveLength(2);
  }, 30_000);
});

describe('fires skipped one after another', () => {
  it('are one line in the chief’s conversation, which counts them', async () => {
    const clock = new FakeClock(Date.now());
    const { core, sessions, main, items } = await setup({ clock });
    const writer = await core.create(draft('Writer'));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    const made = core.createRoutine(routine(writer.id, { instruction: 'slow digest' }));
    const skips = () =>
      core.routines.runs(made.id, 10).filter((run) => run.outcome === 'skipped').length;
    await clock.advance(5 * MINUTE);
    const thread = main(writer.id);
    for (let index = 0; index < 3; index++) {
      if (sessions.thread({ id: thread })?.state !== 'running') break;
      await clock.advance(5 * MINUTE);
      await until(() => core.listCheckIns(null).length === 1);
    }
    expect(skips()).toBeGreaterThanOrEqual(2);
    const lines = notices(items(main(chief.id)), 'checkIn').map((n) => n.text);
    expect(lines).toEqual([
      `Writer: the routine “Digest” was skipped ${skips()} times because its previous run was still going`,
    ]);
    // The card draws the check-in itself: it counts too.
    expect(core.listCheckIns(null)[0]?.facts[0]?.text).toBe(lines[0]);
  }, 30_000);
});

describe('an agent that turns a routine on again', () => {
  it('asks when the person paused or ended it, not when it paused it itself', async () => {
    const { core, say, sessions, main, items } = await setup();
    const agent = await core.create(draft('Writer'));
    const made = core.createRoutine(routine(agent.id));
    const resume = call('complot-routines.pause_routine', { id: made.id, paused: false });
    await say(agent.id, call('complot-routines.pause_routine', { id: made.id, paused: true }));
    expect(core.routines.get(made.id)).toMatchObject({ active: false, pausedReason: 'agent' });
    await say(agent.id, resume);
    expect(core.routines.get(made.id)?.active).toBe(true);

    core.setRoutineActive(made.id, false);
    // Pausing it again does not make the person's pause the agent's.
    await say(agent.id, call('complot-routines.pause_routine', { id: made.id, paused: true }));
    expect(core.routines.get(made.id)?.pausedReason).toBe('person');
    for (const [choiceId, active] of [
      ['deny', false],
      ['allow', true],
    ] as const) {
      const turn = say(agent.id, resume);
      const threadId = main(agent.id);
      await until(() => sessions.thread({ id: threadId })?.pendingRequestId != null);
      const requestId = sessions.thread({ id: threadId })?.pendingRequestId as string;
      const asked = items(threadId).findLast((i) => i.kind === 'request');
      expect(asked?.kind === 'request' ? asked.request.title : '').toBe(
        'Writer wants to turn the routine “Digest” back on',
      );
      sessions.answer({ threadId, requestId, answer: { choiceId, text: null, picks: {} } });
      await turn;
      expect(core.routines.get(made.id)?.active).toBe(active);
    }
    expect(results(items(main(agent.id))).at(-1)).toContain('Resumed.');
  }, 30_000);
});

describe('the chief’s template gained the browser and the apps', () => {
  it('for a chief left as the template made it, and for no one else', () => {
    const db = openDatabase(':memory:');
    const before = agentsMigrations.findIndex((m) => m.name === 'chief-browser-and-apps');
    const run = (count: number) =>
      runMigrations(
        db,
        [{ domain: 'agents', migrations: agentsMigrations.slice(0, count) }],
        silent,
      );
    run(before);
    const insert = db.prepare(
      `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id, controls,
         browser_mode, tools, workspace, folders, sort, created_at, updated_at, is_primary)
       VALUES (?, ?, '', 'blue', 's', '', 'demo', '{}', 'guided', ?, '', '[]', 0, 0, 0, ?)`,
    );
    const template = { browser: false, memory: true, routines: true, agents: true, apps: false };
    insert.run('chief', 'Lead', JSON.stringify(template), 1);
    insert.run('writer', 'Writer', JSON.stringify(template), 0);
    run(before + 1);
    const store = new AgentStore(db);
    expect(store.get('chief')?.tools).toEqual({ ...template, browser: true, apps: true });
    expect(store.get('writer')?.tools).toEqual(template);

    const changed = openDatabase(':memory:');
    const steps = (count: number) =>
      runMigrations(
        changed,
        [{ domain: 'agents', migrations: agentsMigrations.slice(0, count) }],
        silent,
      );
    steps(before);
    changed
      .prepare(
        `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id, controls,
           browser_mode, tools, workspace, folders, sort, created_at, updated_at, is_primary)
         VALUES ('chief', 'Lead', '', 'blue', 's', '', 'demo', '{}', 'guided', ?, '', '[]', 0, 0, 0, 1)`,
      )
      .run(JSON.stringify({ ...template, memory: false }));
    steps(before + 1);
    expect(new AgentStore(changed).get('chief')?.tools).toEqual({ ...template, memory: false });
  });
});
