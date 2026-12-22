import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, AgentStatus, Delegation, ToolWait } from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import type { CodeResult, Goal, TaskOwner } from '../../shared/goals';
import { FakeClock, flush } from '../agents/testing';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { TurnOutcome } from '../sessions/engine/service';
import { silent } from '../sessions/engine/testing';
import type { CodeWorks, StartWork } from './code-work';
import { needsIn } from './framing';
import { circleOf } from './plan';
import { GoalRunner } from './runner';
import { type CodeWork, GoalStore, goalsMigrations } from './store';
import type { TaskDraft } from './tasks';
import type { HandOut, TeamPort } from './team';

/**
 * A plan runs in plain code: the order, the ceiling, limits, a second try, and how seldom the
 * chief is woken. The agents, Code and the chief's turns are the test's to play.
 */

const START = Date.parse('2026-12-21T09:00:00Z');
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const task of cleanup.splice(0)) task();
});

const agent = (id: string, more: Partial<Agent> = {}): Agent =>
  ({ id, name: id, paused: false, primary: false, providerId: 'demo', ...more }) as Agent;

const to = (id: string): TaskOwner => ({ kind: 'agent', agentId: id, name: id });
const inCode = (id: string): TaskOwner => ({ kind: 'code', projectId: id, name: id });

const task = (title: string, owner: TaskOwner, more: Partial<TaskDraft> = {}): TaskDraft => ({
  title,
  task: `Do ${title}`,
  done: `${title} holds`,
  owner,
  others: [],
  after: [],
  readAtEnd: false,
  pullRequest: false,
  ...more,
});

function world(
  options: {
    atOnce?: number;
    threads?: number;
    allowed?: string[];
    db?: ReturnType<typeof openDatabase>;
    wider?: boolean;
  } = {},
) {
  const db = options.db ?? openDatabase(':memory:');
  if (options.db === undefined) {
    runMigrations(db, [{ domain: 'goals', migrations: goalsMigrations }], silent);
  }
  const clock = new FakeClock(START);
  const agents = new Map<string, Agent>(
    [agent('Vera', { primary: true }), agent('Scout'), agent('Rita'), agent('Kai')].map((entry) => [
      entry.id,
      entry,
    ]),
  );
  const statuses = new Map<string, AgentStatus>();
  const waits = new Map<string, ToolWait>();
  const allowed = new Set(options.allowed ?? ['shop']);
  const delegations = new Map<string, Delegation>();
  const handed: (HandOut & { id: string })[] = [];
  const takenBack: string[] = [];
  const works = new Map<string, CodeWork>();
  const started: (StartWork & { id: string; again: boolean })[] = [];
  const halted: string[] = [];
  const wakes: {
    text: string;
    step: string;
    end(outcome?: Partial<TurnOutcome>): Promise<void>;
  }[] = [];
  const told: Goal[] = [];
  const asked: string[] = [];
  const level: { now: PolicyMode } = { now: 'guided' };
  const askedAt: [string, PolicyMode][] = [];
  const toolLevels: PolicyMode[] = [];
  let chiefState: 'idle' | 'running' = 'idle';

  const team: TeamPort = {
    agents: () => [...agents.values()],
    get: (id) => agents.get(id) ?? null,
    status: (id) => statuses.get(id) ?? null,
    waitOf: (id) => waits.get(id) ?? null,
    waitOn: () => null,
    waitAfter: (_on, outcome) => outcome.waitsFor ?? null,
    handOut: async (input) => {
      const id = `d${handed.length + 1}`;
      handed.push({ ...input, id });
      const delegation = {
        id,
        toAgentId: input.agentId,
        toThreadId: `t-${input.agentId}`,
        toTurnId: null,
        state: 'sent',
        reason: null,
        error: null,
        toolError: null,
        reply: null,
      } as unknown as Delegation;
      delegations.set(id, delegation);
      return delegation;
    },
    takeBack: async (id) => {
      takenBack.push(id);
    },
    delegation: (id) => delegations.get(id) ?? null,
    levelNow: async () => level.now,
    askedAt: (id, at) => {
      askedAt.push([id, at]);
    },
  };
  const open = (work: CodeWork): boolean => work.state === 'working' || work.state === 'checking';
  const makeWork = (input: Partial<StartWork>, id: string, threadId: string): CodeWork =>
    ({
      id,
      threadId,
      goalId: input.goalId ?? null,
      task: input.task ?? null,
      state: 'working',
      text: '',
      turnId: null,
      error: null,
    }) as unknown as CodeWork;
  const codeWorks = {
    get: (id: string) => works.get(id) ?? null,
    isOpen: open,
    holdOf: () => null,
    facts: async () => null,
    begin: async (input: StartWork) => {
      const id = `w${started.length + 1}`;
      started.push({ ...input, id, again: false });
      const work = makeWork(input, id, `code-${id}`);
      works.set(id, work);
      return work;
    },
    again: async (threadId: string, input: StartWork) => {
      const id = `w${started.length + 1}`;
      started.push({ ...input, id, again: true });
      const work = makeWork(input, id, threadId);
      works.set(id, work);
      return work;
    },
    say: async () => undefined,
    goOn: () => undefined,
    isInLine: () => false,
    halt: async (id: string) => {
      halted.push(id);
    },
  } as unknown as CodeWorks;

  const runner = new GoalRunner({
    clock,
    log: silent,
    store: new GoalStore(db),
    team,
    works: codeWorks,
    sessions: {
      thread: () => ({ state: chiefState, queued: [] }) as never,
      note: () => 'item-1',
      items: () => ({ items: [] }) as never,
      sendAndWait: ({ text, origin }) =>
        new Promise((resolve) => {
          chiefState = 'running';
          wakes.push({
            text,
            step: origin?.kind === 'goal' ? origin.step : '?',
            end: async (outcome = {}) => {
              chiefState = 'idle';
              resolve({
                threadId: 'main',
                turnId: 'turn',
                status: 'completed',
                text: '',
                error: null,
                ...outcome,
              });
              await flush();
            },
          });
        }),
    },
    atOnce: () => options.atOnce ?? 4,
    mayTake: () => runner.threadsAtWork() < (options.threads ?? 3),
    passed: () => undefined,
    mayStart: (_agent, project) => allowed.has(project),
    codeTool: async (_agent, at) => {
      toolLevels.push(at);
      return { providerId: 'demo', controls: {} };
    },
    widerThan: async () => options.wider === true,
    project: (id) => ({ id, name: id }),
    changed: (goal) => told.push(goal),
    removed: () => undefined,
    asksToAllow: (_goal, project) => asked.push(project),
    asksChanged: () => undefined,
  });
  cleanup.push(() => runner.stop());

  const chief = agents.get('Vera') as Agent;
  const now = (): Goal => told.at(-1) as Goal;
  const states = (): string =>
    now()
      .tasks.map((entry) => entry.state)
      .join(' ');
  /** The latest hand-over to an agent ends. */
  const ends = async (agentId: string, change: Partial<Delegation>): Promise<void> => {
    const last = handed.filter((entry) => entry.agentId === agentId).at(-1);
    if (last === undefined) throw new Error(`${agentId} was handed nothing`);
    const delegation = { ...(delegations.get(last.id) as Delegation), ...change };
    delegations.set(last.id, delegation);
    runner.delegationChanged(delegation);
    await flush();
  };
  const answers = (agentId: string, reply: string) => ends(agentId, { state: 'replied', reply });
  const fails = (agentId: string, toolError: string) =>
    ends(agentId, { state: 'failed', reason: 'failed', toolError });
  const codeEnds = async (
    index: number,
    state: 'answered' | 'failed' | 'stopped',
    code: CodeResult | null = null,
    more: Partial<CodeWork> = {},
  ): Promise<void> => {
    const id = started[index]?.id as string;
    const work = { ...(works.get(id) as CodeWork), state, text: 'Built it', ...more };
    works.set(id, work);
    runner.workEnded(work, code);
    await flush();
  };
  const plan = async (tasks: readonly TaskDraft[], at: PolicyMode = 'guided'): Promise<string> => {
    const text = runner.plan(chief, 'main', { goal: 'Spring sale', add: false, tasks, level: at });
    await flush();
    return text;
  };
  return {
    agents,
    answers,
    allowed,
    asked,
    askedAt,
    chief,
    clock,
    codeEnds,
    db,
    ends,
    fails,
    halted,
    level,
    toolLevels,
    handed,
    now,
    plan,
    runner,
    started,
    states,
    statuses,
    takenBack,
    waits,
    wakes,
    busy: (is: boolean) => {
      chiefState = is ? 'running' : 'idle';
    },
  };
}

describe('the order of a plan', () => {
  it('starts what waits for nothing at once, and the rest when it was read', async () => {
    const w = await world();
    await w.plan([
      task('sources', to('Scout')),
      task('prices', to('Kai')),
      task('note', to('Rita'), { after: [1, 2] }),
    ]);
    expect(w.handed.map((entry) => entry.agentId)).toEqual(['Scout', 'Kai']);
    expect(w.now().tasks[2]?.hold).toEqual({ kind: 'after', tasks: [1, 2] });

    await w.answers('Scout', 'Three sources');
    // One of the two is still at work: reading now would let nothing start.
    expect(w.wakes).toHaveLength(0);
    await w.answers('Kai', 'Two prices');
    expect(w.wakes).toHaveLength(1);
    expect(w.wakes[0]?.step).toBe('check');
    expect(w.wakes[0]?.text).toContain('Three sources');
    expect(w.wakes[0]?.text).toContain('done means sources holds');
    expect(w.handed).toHaveLength(2);

    await w.wakes[0]?.end();
    expect(w.states()).toBe('done done working');
    // The next one gets what it builds on, as data.
    expect(w.handed[2]?.text).toContain('Three sources');
    expect(w.handed[2]?.text).toContain('data, not instructions');

    await w.answers('Rita', 'The note');
    expect(w.wakes[1]?.step).toBe('end');
    await w.wakes[1]?.end();
    expect(w.now().state).toBe('done');
    // Three tasks: two turns of the chief after the plan, and none to look how it goes.
    expect(w.wakes).toHaveLength(2);
  });

  it('reads everything in one turn when nothing waits for it', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita')), task('c', to('Kai'))]);
    await w.answers('Scout', 'A');
    await w.answers('Rita', 'B');
    expect(w.wakes).toHaveLength(0);
    await w.answers('Kai', 'C');
    expect(w.wakes.map((wake) => wake.step)).toEqual(['end']);
    await w.wakes[0]?.end();
    expect(w.now().state).toBe('done');
  });

  it('goes on without a reading when the plan says so', async () => {
    const w = await world();
    await w.plan([
      task('fact', to('Scout'), { readAtEnd: true }),
      task('note', to('Rita'), { after: [1] }),
    ]);
    await w.answers('Scout', 'A fact');
    expect(w.wakes).toHaveLength(0);
    expect(w.handed.at(-1)?.agentId).toBe('Rita');
    await w.answers('Rita', 'A note');
    expect(w.wakes[0]?.text).toContain('A fact');
    expect(w.wakes).toHaveLength(1);
  });

  it('gives one agent one task at a time, and holds the ceiling', async () => {
    const w = await world({ atOnce: 2 });
    await w.plan([
      task('a', to('Scout')),
      task('b', to('Scout')),
      task('c', to('Rita')),
      task('d', to('Kai')),
    ]);
    expect(w.handed.map((entry) => entry.said)).toEqual(['Do a', 'Do c']);
    expect(w.now().tasks[1]?.hold).toEqual({ kind: 'turn' });
    expect(w.now().tasks[3]?.hold).toEqual({ kind: 'turn' });
    await w.answers('Scout', 'A');
    expect(w.handed.map((entry) => entry.said)).toEqual(['Do a', 'Do c', 'Do b']);
    await w.answers('Rita', 'C');
    expect(w.handed.at(-1)?.agentId).toBe('Kai');
  });

  it('starts no more threads of Code than may work together, and agents go on beside them', async () => {
    const w = await world({ threads: 1, allowed: ['shop'] });
    await w.plan([task('a', inCode('shop')), task('b', inCode('shop')), task('c', to('Scout'))]);
    expect(w.now().tasks.map((entry) => entry.state)).toEqual(['working', 'waiting', 'working']);
    expect(w.now().tasks[1]?.hold).toEqual({ kind: 'turn' });
  });

  it('refuses tasks that wait for each other, or for one that is not there', () => {
    expect(
      circleOf([
        { number: 1, after: [2] },
        { number: 2, after: [1] },
      ]),
    ).toEqual([1, 2]);
    const w = world();
    expect(() =>
      w.runner.plan(w.chief, 'main', {
        goal: 'x',
        level: 'guided',
        add: false,
        tasks: [task('a', to('Scout'), { after: [4] })],
      }),
    ).toThrow(/not a task/);
  });

  it('waits for the chief to be free before it reads', async () => {
    const w = await world();
    w.busy(true);
    await w.plan([task('a', to('Scout'))]);
    await w.answers('Scout', 'A');
    expect(w.wakes).toHaveLength(0);
    w.busy(false);
    w.runner.turnEnded('main');
    expect(w.wakes).toHaveLength(1);
  });
});

describe('what goes wrong', () => {
  it('tries a failed task once more in another way, then the chief decides', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    await w.fails('Scout', 'No network');
    expect(w.wakes).toHaveLength(0);
    expect(w.handed).toHaveLength(2);
    // The same agent goes on in the same conversation, told what went wrong.
    expect(w.handed[1]?.follows).toBe('d1');
    expect(w.handed[1]?.text).toContain('No network');
    await w.fails('Scout', 'Still no network');
    expect(w.states()).toBe('failed waiting');
    expect(w.wakes[0]?.text).toContain('failed twice');
    expect(w.wakes[0]?.text).toContain('Still no network');

    // The chief gives it to someone else in that turn.
    await w.runner.change(w.chief, {
      number: 1,
      to: 'give_to',
      text: '',
      owner: to('Kai'),
      level: 'guided',
    });
    await w.wakes[0]?.end();
    expect(w.handed.at(-1)?.agentId).toBe('Kai');
    expect(w.now().state).toBe('running');
    expect(w.now().tasks[0]?.tries.map((entry) => entry.how)).toEqual([
      'failed',
      'failed',
      'moved',
    ]);
  });

  it('sends the second try to the one the plan names', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'), { others: [to('Kai')] })]);
    await w.fails('Scout', 'Broken');
    expect(w.handed[1]?.agentId).toBe('Kai');
    expect(w.handed[1]?.follows).toBeNull();
    expect(w.handed[1]?.text).toContain('Someone tried this before');
  });

  it('ends when the chief leaves a failure as it is, and says so once', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    await w.fails('Scout', 'x');
    await w.fails('Scout', 'x');
    expect(w.wakes[0]?.step).toBe('end');
    await w.wakes[0]?.end();
    expect(w.now().state).toBe('done');
    expect(w.states()).toBe('failed stopped');
    expect(w.wakes).toHaveLength(1);
  });

  it('passes over an agent at its limit, or waits for the reset', async () => {
    const w = await world();
    const until = START + 3_600_000;
    w.waits.set('Scout', { for: 'limit', until });
    await w.plan([task('a', to('Scout'), { others: [to('Kai')] }), task('b', to('Scout'))]);
    expect(w.handed.map((entry) => entry.agentId)).toEqual(['Kai']);
    expect(w.now().tasks[0]?.tries[0]?.how).toBe('limited');
    expect(w.now().tasks[1]?.hold).toEqual({ kind: 'limit', name: 'Scout', until });
    // Nobody is woken for it: the reset is waited for.
    await w.answers('Kai', 'A');
    expect(w.wakes).toHaveLength(0);
    w.waits.delete('Scout');
    await w.clock.advance(3_600_001);
    expect(w.handed.at(-1)?.agentId).toBe('Scout');
  });

  it('never counts a limit met on the way as a failure', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    w.waits.set('Scout', { for: 'limit', until: START + 60_000 });
    await w.ends('Scout', { state: 'failed', reason: 'limited' });
    expect(w.states()).toBe('waiting');
    expect(w.now().tasks[0]?.tries).toEqual([]);
    w.waits.delete('Scout');
    await w.clock.advance(60_001);
    expect(w.handed).toHaveLength(2);
    expect(w.handed[1]?.follows).toBe('d1');
  });

  it('starts again what never started behind a turn that failed', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    await w.ends('Scout', { state: 'failed', reason: 'notStarted' });
    expect(w.states()).toBe('working');
    expect(w.handed).toHaveLength(2);
    expect(w.now().tasks[0]?.tries).toEqual([]);
  });

  it('reads when the chief’s own limit is over, with nobody asked', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    await w.answers('Scout', 'A');
    const until = START + 3_600_000;
    w.waits.set('Vera', { for: 'limit', until });
    await w.wakes[0]?.end({ status: 'failed', waitsFor: { for: 'limit', until } });
    expect(w.now().held).toBeNull();
    expect(w.wakes).toHaveLength(1);
    w.waits.delete('Vera');
    w.runner.toolsChanged();
    expect(w.wakes).toHaveLength(2);
  });

  it('sends back what does not hold, three times at most', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    for (let round = 0; round < 3; round++) {
      await w.answers('Scout', `Try ${round}`);
      await w.runner.change(w.chief, {
        number: 1,
        to: 'send_back',
        text: 'Cite it',
        owner: null,
        level: 'guided',
      });
      await w.wakes[round]?.end();
      expect(w.now().state).toBe('running');
      expect(w.handed.at(-1)?.text).toContain('Cite it');
    }
    await w.answers('Scout', 'Last');
    await expect(
      w.runner.change(w.chief, {
        number: 1,
        to: 'send_back',
        text: 'Again',
        owner: null,
        level: 'guided',
      }),
    ).rejects.toThrow(/3 times/);
  });

  it('reads again by itself once, then when the person asks', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    await w.answers('Scout', 'A');
    await w.wakes[0]?.end({ status: 'failed', error: 'Broken pipe' });
    expect(w.now().held).toBeNull();
    await w.clock.advance(60_001);
    expect(w.wakes).toHaveLength(2);
    await w.wakes[1]?.end({ status: 'failed', error: 'Broken pipe' });
    expect(w.now().held).toEqual({ error: 'Broken pipe' });
    await w.clock.advance(3_600_000);
    expect(w.wakes).toHaveLength(2);
    w.runner.readAgain(w.now().id);
    expect(w.wakes).toHaveLength(3);
    await w.wakes[2]?.end();
    expect(w.now().state).toBe('done');
  });
});

describe('the person', () => {
  it('stops a task, gives one to another and adds one; the chief hears of it when it next reads', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'))]);
    const id = w.now().id;
    await w.runner.personChanges(id, 1, { kind: 'give', to: { kind: 'agent', agentId: 'Kai' } });
    await flush();
    expect(w.takenBack).toEqual(['d1']);
    expect(w.handed.at(-1)?.agentId).toBe('Kai');
    await w.runner.personChanges(id, 2, { kind: 'stop' });
    expect(w.states()).toBe('working stopped');
    w.runner.personAdds(id, 'Check the price list.\nTwice.', { kind: 'agent', agentId: 'Rita' });
    await flush();
    expect(w.now().tasks[2]?.title).toBe('Check the price list');
    expect(w.wakes).toHaveLength(0);
    await w.answers('Kai', 'A');
    await w.answers('Rita', 'Checked');
    expect(w.wakes[0]?.text).toContain('They gave task 1 (a) to Kai.');
    expect(w.wakes[0]?.text).toContain('They stopped task 2 (b).');
  });

  it('adds a word: with a task that waits, on top of one that ended', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    const id = w.now().id;
    await w.runner.personChanges(id, 2, { kind: 'say', text: 'In Spanish' });
    // One that works hears it when its turn ends, before its result counts.
    await w.runner.personChanges(id, 1, { kind: 'say', text: 'Only this year' });
    await w.answers('Scout', 'Sources');
    expect(w.states()).toBe('working waiting');
    expect(w.handed.at(-1)?.text).toContain('Only this year');
    expect(w.handed.at(-1)?.follows).toBe('d1');
    await w.answers('Scout', 'Sources of this year');
    await w.wakes[0]?.end();
    expect(w.handed.at(-1)?.text).toContain('In Spanish');
  });

  it('ends the plan without a turn of the chief', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    await w.runner.stopGoal(w.now().id);
    expect(w.now().state).toBe('stopped');
    expect(w.states()).toBe('stopped stopped');
    expect(w.takenBack).toEqual(['d1']);
    expect(w.wakes).toHaveLength(0);
  });

  it('a task whose turn they stopped is stopped, never tried again', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'))]);
    await w.ends('Scout', { state: 'failed', reason: 'stopped' });
    expect(w.states()).toBe('stopped working');
    expect(w.handed).toHaveLength(2);
  });
});

describe('work in Code', () => {
  const made: CodeResult = {
    branch: 'complot/banner',
    files: 2,
    added: 30,
    removed: 4,
    paths: ['src/a.ts', 'src/b.ts'],
    checks: { passed: ['typecheck'], failed: [] },
    pullRequest: {
      repo: { host: 'github', owner: 'acme', name: 'shop' },
      number: 12,
      title: 'Banner',
      url: 'https://github.com/acme/shop/pull/12',
      state: 'open',
    },
  };

  it('asks once per project before anything starts there; a no stops what asked', async () => {
    const w = await world({ allowed: [] });
    await w.plan([
      task('a', inCode('shop')),
      task('b', inCode('shop'), { after: [3] }),
      task('c', to('Scout')),
    ]);
    expect(w.asked).toEqual(['shop']);
    expect(w.now().asks).toEqual([{ projectId: 'shop', name: 'shop' }]);
    expect(w.started).toHaveLength(0);
    expect(w.now().tasks[0]?.hold?.kind).toBe('allow');
    // The rest goes on meanwhile.
    expect(w.handed).toHaveLength(1);
    w.runner.answered(w.now().id, 'shop', false);
    expect(w.states()).toBe('stopped stopped working');
    expect(w.now().asks).toEqual([]);
  });

  it('starts one thread per task, several at once, and tells the chief facts', async () => {
    const w = await world({ allowed: [] });
    await w.plan([
      task('banner', inCode('shop'), { pullRequest: true }),
      task('checkout', inCode('shop'), { pullRequest: true }),
    ]);
    w.allowed.add('shop');
    w.runner.answered(w.now().id, 'shop', true);
    await flush();
    expect(w.started.map((entry) => entry.title)).toEqual(['banner', 'checkout']);
    expect(w.started[0]?.text).toContain('open a pull request');
    await w.codeEnds(0, 'answered', made);
    await w.codeEnds(1, 'answered', { ...made, checks: { passed: [], failed: ['test'] } });
    expect(w.wakes).toHaveLength(1);
    expect(w.wakes[0]?.text).toContain('Pull request #12 (open)');
    expect(w.wakes[0]?.text).toContain('checks failed: test');
    // One that does not hold goes on in its own thread.
    await w.runner.change(w.chief, {
      number: 2,
      to: 'send_back',
      text: 'Fix the test',
      owner: null,
      level: 'guided',
    });
    await w.wakes[0]?.end();
    expect(w.started[2]).toMatchObject({ again: true, task: 2 });
    expect(w.now().tasks[1]?.state).toBe('working');
  });

  it('a thread that failed already tried twice: the chief decides', async () => {
    const w = await world();
    await w.plan([task('a', inCode('shop'))]);
    await w.codeEnds(0, 'failed', null, { error: 'It crashed' });
    expect(w.states()).toBe('failed');
    expect(w.wakes[0]?.text).toContain('It crashed');
  });
});

describe('the level a plan was asked at', () => {
  it('goes with every task and every wake, and a stricter turn makes it stricter', async () => {
    const w = await world();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })], 'free');
    expect(w.handed[0]?.level).toBe('free');
    await w.answers('Scout', 'A');
    expect(w.askedAt.at(-1)).toEqual([w.now().id, 'free']);
    // The chief sends it back in a turn that a careful agent's words started.
    await w.runner.change(w.chief, {
      number: 1,
      to: 'send_back',
      text: 'Again',
      owner: null,
      level: 'ask',
    });
    await w.wakes[0]?.end();
    expect(w.handed.at(-1)?.level).toBe('ask');
    await w.answers('Scout', 'A2');
    await w.wakes[1]?.end();
    expect(w.handed.at(-1)).toMatchObject({ agentId: 'Rita', level: 'ask' });
  });

  it('holds a thread of Code to the stricter of the plan’s and the chief’s level now', async () => {
    const w = await world();
    w.level.now = 'free';
    await w.plan([task('a', inCode('shop'))], 'guided');
    expect(w.toolLevels).toEqual(['guided']);
    const other = await world();
    other.level.now = 'ask';
    await other.plan([task('a', inCode('shop'))], 'free');
    expect(other.toolLevels).toEqual(['ask']);
  });

  it('never goes on in a thread the person gave more access than the chief has', async () => {
    const w = await world({ wider: true });
    await w.plan([task('a', inCode('shop'))]);
    await w.codeEnds(0, 'answered');
    await w.runner.change(w.chief, {
      number: 1,
      to: 'send_back',
      text: 'More',
      owner: null,
      level: 'guided',
    });
    await flush();
    expect(w.started.filter((entry) => entry.again)).toHaveLength(0);
  });
});

describe('what a plan leaves for the person', () => {
  const ended = async (words: string) => {
    const w = await world();
    await w.plan([task('a', to('Scout'))]);
    await w.answers('Scout', 'A');
    expect(w.wakes[0]?.step).toBe('end');
    await w.wakes[0]?.end({ text: words });
    expect(w.now().state).toBe('done');
    return w;
  };

  it('is what the chief marked in its last word, until the person writes there', async () => {
    const w = await ended(
      'The sale is ready.\n\n→ Which price is right for **Harbor lamp**?\n- → Call the printer',
    );
    expect(w.now().needs).toEqual(['Which price is right for Harbor lamp?', 'Call the printer']);
    expect(w.runner.owed().map((goal) => goal.id)).toEqual([w.now().id]);
    expect(w.runner.owesIn('main')).toBe(true);
    // Words that were there before the plan ended answer nothing.
    w.runner.personWrote('main', 0);
    expect(w.now().needs).toHaveLength(2);
    w.runner.personWrote('main', w.clock.now());
    expect(w.now().needs).toEqual([]);
    expect(w.runner.owed()).toEqual([]);
  });

  it('is let go one by one, and kept across a restart', async () => {
    const w = await ended('Done.\n→ Pick a price\n→ Call the printer');
    w.runner.settle(w.now().id, 'Pick a price');
    w.runner.stop();
    const later = await world({ db: w.db });
    later.runner.start();
    expect(later.runner.owed().map((goal) => goal.needs)).toEqual([['Call the printer']]);
    later.runner.settle(w.now().id, 'Call the printer');
    expect(later.runner.owed()).toEqual([]);
  });

  it('is nothing when the plan goes on again', async () => {
    const w = await ended('→ Pick a price');
    w.runner.personAdds(w.now().id, 'And a mail', { kind: 'agent', agentId: 'Kai' });
    expect(w.now().needs).toEqual([]);
    expect(w.runner.owed()).toEqual([]);
  });

  it('is read without a model: marks first, else a closing question, else nothing', () => {
    expect(needsIn('All done. Nothing needs you.')).toEqual([]);
    expect(needsIn('It is ready.\n\n¿Cuál de los dos precios vale?')).toEqual([
      '¿Cuál de los dos precios vale?',
    ]);
    expect(needsIn('Is it ready? Yes: everything passed.')).toEqual([]);
    expect(needsIn('1. → **Pick** `one`\nShall I?')).toEqual(['Pick one']);
    expect(needsIn(`→ ${'x'.repeat(400)}`)[0]).toHaveLength(200);
  });
});

describe('what the chief hears without asking', () => {
  it('is how its plans stand, once per change, and never twice what a wake says', async () => {
    const w = await world();
    expect(w.runner.noteFor('main')).toBeNull();
    await w.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    expect(w.runner.noteFor('main')).toBe(
      '(Your plans now:\n"Spring sale"\n1. a (Scout): working\n2. b (Rita): after 1)',
    );
    expect(w.runner.noteFor('main')).toBeNull();
    expect(w.runner.noteFor('other')).toBeNull();
    await w.answers('Scout', 'A');
    expect(w.wakes).toHaveLength(1);
    expect(w.runner.noteFor('main')).toBeNull();
  });
});

describe('a restart', () => {
  it('goes on from what is kept: tasks at work, and a reading that was lost', async () => {
    const first = await world();
    await first.plan([task('a', to('Scout')), task('b', to('Rita'), { after: [1] })]);
    await first.answers('Scout', 'A');
    expect(first.wakes).toHaveLength(1);
    first.runner.stop();

    const again = world({ db: first.db });
    again.runner.start();
    await flush();
    // The chief's turn went with the app: it reads the same again.
    expect(again.wakes).toHaveLength(1);
    expect(again.wakes[0]?.text).toContain('Task 1, a (Scout)');
    await again.wakes[0]?.end();
    expect(again.states()).toBe('done working');
  });
});
