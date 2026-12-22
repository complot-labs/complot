import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, RoutineDraft } from '../../shared/agents';
import type { Item, Notice } from '../../shared/sessions';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { endedByDateWords, runText } from './lives';
import { agentsMigrations } from './migrations';
import { RoutineStore } from './routines';
import { FakeClock, makeCore, results, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore(options);
  cleanup.push(test.dispose);
  return test;
}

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

const notices = (items: readonly Item[]): Notice[] =>
  items.flatMap((i) => (i.kind === 'notice' ? [i.notice] : []));
const users = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'user' ? [(i as { text: string }).text] : []));

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

function routine(agentId: string, extra: Partial<RoutineDraft> = {}): RoutineDraft {
  return {
    agentId,
    name: 'Bets',
    instruction: 'Look at the bets.',
    schedule: { kind: 'daily', time: '10:00' },
    timeZone: 'UTC',
    target: 'main',
    ...extra,
  };
}

describe('routine lives', () => {
  it('ends a dated routine on its date with no turn, one line in its conversation and one notification', async () => {
    const clock = new FakeClock(Date.parse('2026-01-06T09:00:00Z'));
    const told: string[] = [];
    const { core, items } = await setup({
      clock,
      notify: {
        notify: async (n) => {
          told.push(n.body);
          return true;
        },
      },
    });
    const agent = await core.create(draft('Tipster'));
    const made = core.createRoutine(
      routine(agent.id, {
        reason: 'Follow the four bets',
        life: { kind: 'until', at: '2026-01-06' },
      }),
    );
    expect(made).toMatchObject({
      reason: 'Follow the four bets',
      life: { kind: 'until', at: '2026-01-06T23:59' },
    });
    // It runs on the 6th at ten.
    await clock.advance(HOUR);
    await until(() => core.routines.runs(made.id, 10)[0]?.outcome === 'completed');
    const thread = core.require(agent.id).mainThreadId as string;
    expect(users(items(thread))).toHaveLength(1);
    // The 6th's last instant: ended by its date, nothing more is due, no timer left.
    await clock.advance(14 * HOUR);
    const ended = core.routines.get(made.id);
    expect(ended).toMatchObject({ active: false, nextRunAt: null, ended: { by: 'date' } });
    expect(ended?.ended?.at).toBe(Date.parse('2026-01-06T23:59:59.999Z'));
    expect(clock.armed()).toBeNull();
    expect(users(items(thread))).toHaveLength(1);
    const line = notices(items(thread)).find((n) => n.code === 'ended');
    expect(line).toMatchObject({
      text: 'Bets ended: It was set to run until January\u00a06',
      subject: { kind: 'routine', id: made.id },
      life: { kind: 'routine', name: 'Bets', reason: 'It was set to run until January\u00a06' },
    });
    expect(told).toEqual(['Bets ended: It was set to run until January\u00a06']);
    // Days later: still one run, still one line.
    await clock.advance(3 * DAY);
    expect(core.routines.runs(made.id, 10)).toHaveLength(1);
    expect(notices(items(thread)).filter((n) => n.code === 'ended')).toHaveLength(1);
    // Kept, shown as ended; starting it again is refused while its end is behind.
    expect(core.routineList(agent.id).find((r) => r.id === made.id)?.ended?.by).toBe('date');
    expect(() => core.setRoutineActive(made.id, true)).toThrow(/passed/);
    expect(() => core.runRoutine(made.id)).toThrow();
    // With a new end it starts again, from now.
    core.updateRoutine(made.id, {
      name: null,
      instruction: null,
      schedule: null,
      timeZone: null,
      target: null,
      life: { kind: 'until', at: '2026-01-20' },
    });
    expect(core.setRoutineActive(made.id, true)).toMatchObject({ active: true, ended: null });
    // The scheduler wakes each minute: fourteen hours are 840 wakes, seconds on a loaded machine.
  }, 30_000);

  it('keeps its hours when it is saved with the schedule it had, and counts anew with another', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const { core } = await setup({ clock });
    const agent = await core.create(draft('Courier'));
    const every = (hours: number) =>
      ({
        kind: 'interval',
        every: hours,
        unit: 'hours',
        from: null,
        to: null,
        days: null,
      }) as const;
    const made = core.createRoutine(routine(agent.id, { name: 'Package', schedule: every(2) }));
    const next = core.routines.get(made.id)?.nextRunAt;
    expect(next).toBe(Date.parse('2026-03-02T10:00:00Z'));
    // Nine minutes later its form is opened and saved with another name alone.
    await clock.advance(9 * 60_000);
    const same = { schedule: { ...every(2) }, timeZone: made.timeZone };
    expect(core.anchorOf(made.id, same)).toBe(Date.parse('2026-03-02T08:00:00Z'));
    const patch = { name: 'Package watch', instruction: null, timeZone: null, target: null };
    expect(core.updateRoutine(made.id, { ...patch, schedule: { ...every(2) } }).nextRunAt).toBe(
      next,
    );
    // Another schedule is another start: it counts from now.
    expect(core.anchorOf(made.id, { ...same, schedule: every(3) })).toBeNull();
    expect(core.updateRoutine(made.id, { ...patch, schedule: every(3) }).nextRunAt).toBe(
      Date.parse('2026-03-02T11:09:00Z'),
    );
  }, 30_000);

  it('tells the agent the reason, the end and today at each run; the agent ends it with a tool', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const { core, items } = await setup({ clock });
    const agent = await core.create(draft('Courier'));
    const made = core.createRoutine(
      routine(agent.id, {
        name: 'Parcels',
        instruction: 'call complot-routines.end_routine {"reason":"every parcel arrived"}',
        reason: 'Know when the parcels arrive',
        life: { kind: 'when', condition: 'every parcel has arrived' },
      }),
    );
    core.runRoutine(made.id);
    await until(() => core.routines.get(made.id)?.ended !== null);
    const thread = core.require(agent.id).mainThreadId as string;
    const sent = users(items(thread)).at(-1) as string;
    expect(sent).toContain('It exists because: Know when the parcels arrive.');
    expect(sent).toContain('It runs until every parcel has arrived.');
    expect(sent).toMatch(/Today is Monday,? 2 March 2026,? (at )?08:00 \(UTC\)\./);
    expect(sent).toContain('end the routine with end_routine');
    expect(core.routines.get(made.id)).toMatchObject({
      active: false,
      ended: { by: 'agent', reason: 'every parcel arrived' },
    });
    await until(() => results(items(thread)).at(-1)?.endsWith('.') === true);
    expect(results(items(thread)).at(-1)).toBe('complot-routines.end_routine: Ended: Parcels.');
    expect(notices(items(thread)).find((n) => n.code === 'ended')).toMatchObject({
      text: 'Parcels ended: every parcel arrived',
      life: { kind: 'routine', name: 'Parcels', reason: 'every parcel arrived' },
    });
    // Ended is out of what is due and kept; Start again brings it back.
    expect(core.schedulerStatus().activeRoutines).toBe(0);
    expect(core.setRoutineActive(made.id, true)).toMatchObject({ active: true, ended: null });
  });

  it('asks a routine made before lives to record one, without approval, and keeps it running', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const { core, items } = await setup({ clock });
    const agent = await core.create(draft('Keeper'));
    const old = core.createRoutine(
      routine(agent.id, {
        name: 'Summary',
        instruction:
          'call complot-routines.set_routine_life {"reason":"A daily summary of the inbox","lasts":"always"}',
      }),
    );
    expect(old.life).toBeNull();
    expect(old.nextRunAt).not.toBeNull();
    core.runRoutine(old.id);
    await until(() => core.routines.get(old.id)?.life !== null);
    const thread = core.require(agent.id).mainThreadId as string;
    expect(users(items(thread)).at(-1)).toContain(
      'it was made before routines had a reason and an end',
    );
    expect(core.routines.get(old.id)).toMatchObject({
      reason: 'A daily summary of the inbox',
      life: { kind: 'always' },
      active: true,
    });
    await until(() => results(items(thread)).at(-1)?.endsWith('.') === true);
    expect(results(items(thread)).at(-1)).toBe(
      'complot-routines.set_routine_life: Recorded for Summary.',
    );
  });

  it('asks once whether to keep a routine that waits on something and keeps finding nothing', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const told: string[] = [];
    const { core, items } = await setup({
      clock,
      notify: {
        notify: async (n) => {
          told.push(n.body);
          return true;
        },
      },
    });
    const agent = await core.create(draft('Courier'));
    const made = core.createRoutine(
      routine(agent.id, {
        name: 'Parcels',
        instruction: 'Look at the tracking page.',
        reason: 'Know when the parcels arrive',
        life: { kind: 'when', condition: 'every parcel has arrived' },
      }),
    );
    const completed = () =>
      core.routines.runs(made.id, 20).filter((r) => r.outcome === 'completed').length;
    // Six quiet runs over eight days (kept as the engine counts them), then a seventh.
    const record = core.routines.get(made.id);
    if (record === null) throw new Error('no routine');
    core.routines.save({ ...record, quiet: { since: clock.now() - 8 * DAY, runs: 6 } });
    // A run that told the person something resets the count: not asked.
    const told1 = core.createRoutine(
      routine(agent.id, {
        name: 'Told',
        instruction: 'call complot-person.notify {"text":"One parcel arrived."}',
        reason: 'Know when the parcels arrive',
        life: { kind: 'when', condition: 'every parcel has arrived' },
      }),
    );
    const other = core.routines.get(told1.id);
    if (other === null) throw new Error('no routine');
    core.routines.save({ ...other, quiet: { since: clock.now() - 8 * DAY, runs: 6 } });
    core.runRoutine(told1.id);
    await until(() => core.routines.runs(told1.id, 1)[0]?.outcome === 'completed');
    expect(core.routines.runs(told1.id, 1)[0]?.news).toBe(true);
    expect(core.routines.get(told1.id)).toMatchObject({ asked: null, quiet: { runs: 0 } });
    core.runRoutine(made.id);
    await until(() => completed() === 1);
    await until(() => core.routines.get(made.id)?.asked !== null);
    const thread = core.require(agent.id).mainThreadId as string;
    const asked = notices(items(thread)).filter((n) => n.code === 'stillWanted');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      text: 'Keep “Parcels”?',
      subject: { kind: 'routine', id: made.id },
      life: { kind: 'routine', name: 'Parcels', answer: null },
    });
    // What it waits for, and how long it has had nothing new: one line.
    expect(asked[0]?.life?.reason).toBe(
      'Waiting until every parcel has arrived: nothing new for 8 days',
    );
    expect(told.at(-1)).toBe(
      'Keep “Parcels”? Waiting until every parcel has arrived: nothing new for 8 days',
    );
    // Another quiet run: not asked again.
    core.runRoutine(made.id);
    await until(() => completed() === 2);
    expect(notices(items(thread)).filter((n) => n.code === 'stillWanted')).toHaveLength(1);
    // A wrong notice is refused; Keep answers it in place and keeps the routine.
    expect(() => core.answerLife(made.id, 'nope', 'keep')).toThrow();
    const noticeId = core.routines.get(made.id)?.asked?.notice?.split(':')[1] as string;
    expect(core.answerLife(made.id, noticeId, 'keep')).toMatchObject({ active: true, ended: null });
    const answered = notices(items(thread)).filter((n) => n.code === 'stillWanted');
    expect(answered).toHaveLength(1);
    expect(answered[0]?.life?.answer).toBe('keep');
  });

  it('ends on the person’s answer, keeps ended routines 30 days, then lets them go', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const { core, events } = await setup({ clock });
    const agent = await core.create(draft('Keeper'));
    const made = core.createRoutine(
      routine(agent.id, {
        reason: 'A reminder',
        life: { kind: 'when', condition: 'the form is sent' },
      }),
    );
    const ended = core.endRoutine(made.id, null);
    expect(ended).toMatchObject({ active: false, ended: { by: 'person', reason: 'You ended it' } });
    // Pausing an ended routine changes nothing; it does not count toward the limit.
    expect(core.setRoutineActive(made.id, false).ended?.by).toBe('person');
    await clock.advance(29 * DAY);
    core.lives.purge();
    expect(core.routines.get(made.id)).not.toBeNull();
    await clock.advance(2 * DAY);
    core.lives.purge();
    expect(core.routines.get(made.id)).toBeNull();
    expect(events.some((e) => e.event === 'routineRemoved')).toBe(true);
  });

  it('refuses an end that already passed and a condition with nothing in it', async () => {
    const clock = new FakeClock(Date.parse('2026-03-02T08:00:00Z'));
    const { core } = await setup({ clock });
    const agent = await core.create(draft('Keeper'));
    expect(() =>
      core.createRoutine(routine(agent.id, { life: { kind: 'until', at: '2026-03-01' } })),
    ).toThrow(/passed/);
    expect(() =>
      core.createRoutine(routine(agent.id, { life: { kind: 'when', condition: '  ' } as never })),
    ).toThrow();
    // A one-time routine lives until its own time, whatever was sent.
    const once = core.createRoutine(
      routine(agent.id, { schedule: { kind: 'once', at: '2026-03-03T17:00' }, life: null }),
    );
    expect(once.life).toEqual({ kind: 'until', at: '2026-03-03T17:00' });
  });

  it('writes the run note in plain words and never with an id', () => {
    const base = {
      id: '0b8f7c62-1111-4222-8333-944455556666',
      agentId: 'a',
      name: 'Bets',
      instruction: 'Look at the bets.',
      schedule: { kind: 'daily', time: '10:00' } as const,
      timeZone: 'Europe/Madrid',
      target: 'main' as const,
      threadId: null,
      active: true,
      briefing: false,
      pausedReason: null,
      createdBy: 'agent' as const,
      anchor: 0,
      nextRunAt: null,
      lastRunAt: null,
      lastOutcome: null,
      failures: 0,
      createdAt: 0,
      updatedAt: 0,
      reason: 'Follow the four bets',
      life: { kind: 'until', at: '2026-12-13T23:59' } as const,
      ended: null,
      quiet: { since: 0, runs: 0 },
      asked: null,
    };
    const text = runText(base, Date.parse('2026-12-10T09:00:00Z'));
    expect(text).toContain('It ends after December 13 (the app ends it then).');
    expect(text).toMatch(/Today is Thursday,? 10 December 2026,? (at )?10:00 \(Europe\/Madrid\)\./);
    expect(text).not.toContain(base.id);
  });
});

describe('the lives migration', () => {
  it('keeps every routine made before running as it was; the briefing is for always, a one-time one until its time', () => {
    const db = openDatabase(':memory:');
    const at = agentsMigrations.findIndex((m) => m.name === 'routine-lives');
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations.slice(0, at) }], silent);
    db.prepare(
      `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id, controls,
         browser_mode, tools, workspace, folders, sort, created_at, updated_at)
       VALUES ('a1', 'Keeper', '', 'blue', 'x', '', 'demo', '{}', 'ask', '{}', 'w', '[]', 1, 1, 1)`,
    ).run();
    const insert = db.prepare(
      `INSERT INTO agents_routines (id, agent_id, name, instruction, schedule, time_zone, target,
         thread_id, active, paused_reason, created_by, anchor, next_run_at, last_run_at,
         last_outcome, failures, created_at, updated_at, briefing)
       VALUES (?, 'a1', ?, 'Do it.', ?, 'UTC', 'main', NULL, 1, NULL, 'agent', 1, ?, NULL, NULL, 0, 1, 1, ?)`,
    );
    const every5 =
      '{"kind":"interval","every":5,"unit":"minutes","from":"14:00","to":"23:00","days":[1,4]}';
    insert.run('r1', 'Watch the match', every5, 1_000, 0);
    insert.run('r2', 'Briefing', '{"kind":"daily","time":"09:00"}', 2_000, 1);
    insert.run('r3', 'Call', '{"kind":"once","at":"2026-12-20T17:00"}', 3_000, 0);
    db.prepare(
      `INSERT INTO agents_runs (id, routine_id, agent_id, thread_id, turn_id, scheduled_for,
         started_at, ended_at, outcome, catch_up, missed_count, error, nothing_new)
       VALUES ('run1', 'r1', 'a1', NULL, NULL, 1, 1, 2, 'completed', 0, 0, NULL, 0)`,
    ).run();
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
    const store = new RoutineStore(db);
    expect(store.get('r1')).toMatchObject({
      active: true,
      nextRunAt: 1_000,
      life: null,
      reason: null,
      ended: null,
      schedule: { kind: 'interval', every: 5, from: '14:00', to: '23:00', days: [1, 4] },
    });
    expect(store.get('r2')?.life).toEqual({ kind: 'always' });
    expect(store.get('r3')?.life).toEqual({ kind: 'until', at: '2026-12-20T17:00' });
    // All three are still due; nothing of the person's stops with the update.
    expect(store.schedulable(Date.parse('2026-12-13T12:00:00Z')).map((r) => r.id)).toEqual([
      'r1',
      'r2',
      'r3',
    ]);
    expect(store.run('run1')).toMatchObject({ outcome: 'completed', news: false });
    db.close();
  });
});

describe('why a dated routine ended', () => {
  const zone = 'America/Argentina/Buenos_Aires';
  it('says the time alone when it ends on its own day, the date when later', () => {
    // 2:56 pm on December 14 in Buenos Aires is 17:56 UTC.
    const onTime = Date.parse('2026-12-14T17:57:00Z');
    expect(endedByDateWords('2026-12-14T14:56', zone, 'en', onTime)).toBe(
      'It was set to run until 2:56 pm',
    );
    expect(endedByDateWords('2026-12-14T14:56', zone, 'es', onTime)).toBe(
      'Estaba programada hasta las 14:56',
    );
    expect(endedByDateWords('2026-12-14T13:30', zone, 'es', onTime)).toBe(
      'Estaba programada hasta las 13:30',
    );
    // The app was closed: it ends the next morning, and says the date. The month and its day
    // never part at a line's end: a no-break space holds them.
    const later = Date.parse('2026-12-15T12:00:00Z');
    expect(endedByDateWords('2026-12-14T14:56', zone, 'en', later)).toBe(
      'It was set to run until December 14, 2:56 pm',
    );
    expect(endedByDateWords('2026-12-14T14:56', zone, 'es', later)).toBe(
      'Estaba programada hasta el 14 de diciembre, 14:56',
    );
    // A whole day: the date.
    expect(endedByDateWords('2026-12-14T23:59', zone, 'en', onTime)).toBe(
      'It was set to run until December 14',
    );
  });
});
