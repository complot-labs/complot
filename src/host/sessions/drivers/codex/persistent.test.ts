/**
 * Codex's Persistent mode, against what the installed tool (0.179.0) said in a home of its own,
 * with no account and without a turn: its model list (`persistent-catalog`), a thread started in
 * the mode (`persistent`) and one started at a level (`persistent-level`).
 *
 * A turn is never recorded here: it would spend a plan. What a turn has to carry is checked on
 * the line the driver writes, which no recording answers. Lines the tool sends by itself are
 * added in the shapes of its protocol, as the other replay tests add them.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { modeOption, type SessionControl } from '../../../../shared/sessions.ts';
import { presentControls } from '../../../../shared/wording.ts';
import { buildControls, offersPersistent, PERSISTENT, resolveValues } from './controls.ts';
import type { CodexDriver } from './index.ts';
import type { Model } from './protocol.ts';
import { loadFixture, type Recorded, type Replay } from './replay.ts';
import { codexStrings } from './strings.ts';
import { Collector, choose, replayDriver } from './test-support.ts';

const ASTRA = 'gpt-6.3-astra';
const SOL = 'gpt-6.2-sol';
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
/** The thread of the `persistent` recording. */
const THREAD = '01a298c4-5731-7e03-ab49-bae41c27a0a0';

let current: { driver: CodexDriver; replay: Replay } | null = null;

function setup(recording: readonly Recorded[]) {
  current = replayDriver(recording, { readVersion: async () => '0.179.0' });
  return current;
}

afterEach(async () => {
  await current?.driver.dispose();
  current = null;
});

const written = (replay: Replay, method: string) =>
  replay.connections
    .flatMap((connection) => connection.written)
    .filter((message) => message.method === method);

/** Everything the driver wrote that the recording does not hold. */
const unrecorded = (replay: Replay) =>
  replay.connections.flatMap((connection) => connection.unexpected.map((line) => line.method));

const effortOf = (controls: readonly SessionControl[]): SessionControl => {
  const effort = controls.find((control) => control.role === 'effort');
  if (effort === undefined) throw new Error('no effort control');
  return effort;
};

/** The recording with lines the tool would send by itself, after everything recorded. */
function withLines(name: string, ...lines: Record<string, unknown>[]): Recorded[] {
  const recording = loadFixture(name);
  const conn = recording.find((entry) => entry.msg.method === 'thread/start')?.conn ?? 2;
  return [...recording, ...lines.map((msg) => ({ conn, dir: 'in' as const, msg }))];
}

/**
 * The first message of a thread, up to the line that starts its turn: no recording answers that
 * line, so the send stays open until the session closes. Codex asks about its sandbox first
 * (`notConfigured` when this was recorded); "Not now" lets the message go.
 */
async function turnLine(
  session: { send: (input: { text: string; attachments: [] }) => Promise<void> },
  replay: Replay,
): Promise<Record<string, unknown>> {
  session.send({ text: 'Keep the build green', attachments: [] }).catch(() => undefined);
  await vi.waitFor(() => expect(written(replay, 'turn/start')).toHaveLength(1));
  return written(replay, 'turn/start')[0]?.params as Record<string, unknown>;
}

describe("codex's persistent mode: where it is offered", () => {
  it('is a mode of the reasoning effort, only with the model that lists it', async () => {
    const { driver, replay } = setup(loadFixture('persistent-catalog'));
    const effort = effortOf(await driver.controls({ model: ASTRA }));
    // Beside the levels, not one of them; and never what the control starts with.
    expect(modeOption(effort)).toMatchObject({ id: PERSISTENT, mode: true, unavailable: null });
    expect(effort.options.filter((option) => option.mode !== true).map((o) => o.id)).toEqual(
      LEVELS,
    );
    expect(effort.value).toBe('low');
    expect(effort.defaultValue).toBe('low');
    expect(effort.applies).toBe('nextTurn');
    // In Codex's own word.
    expect(modeOption(effortOf(presentControls('codex', [effort])))?.label).toBe('Persistent');

    // Every other model the tool lists: no such option at all.
    const models = (await driver.controls({})).find((control) => control.role === 'model');
    const others = (models?.options ?? []).filter((option) => option.id !== ASTRA);
    expect(others.length).toBeGreaterThan(5);
    for (const model of others) {
      const list = effortOf(await driver.controls({ model: model.id }));
      expect(modeOption(list)).toBeNull();
      expect(list.options.map((option) => option.id)).not.toContain(PERSISTENT);
    }
    expect(unrecorded(replay)).toEqual([]);
  });

  it('holds when chosen with its model, and falls to the level with another', async () => {
    const { driver } = setup(loadFixture('persistent-catalog'));
    const on = effortOf(await driver.controls({ model: ASTRA, effort: PERSISTENT }));
    expect(on.value).toBe(PERSISTENT);
    expect(on.defaultValue).toBe('low');
    const dropped = effortOf(await driver.controls({ model: SOL, effort: PERSISTENT }));
    expect(dropped.value).toBe('low');
  });

  it("follows Codex's own rule: a listed, visible model that is not its reserve", () => {
    const model = (name: string, hidden: boolean, efforts: string[]): Model => ({
      id: name,
      model: name,
      displayName: name,
      description: '',
      hidden,
      isDefault: false,
      defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: efforts.map((reasoningEffort) => ({
        reasoningEffort,
        description: '',
      })),
      inputModalities: ['text'],
    });
    const listed = ['medium', 'high', PERSISTENT];
    expect(offersPersistent(model('a', false, listed))).toBe(true);
    expect(offersPersistent(model('a', false, ['medium', 'high']))).toBe(false);
    expect(offersPersistent(model('a', true, listed))).toBe(false);
    expect(offersPersistent(model('gpt-reserve', false, listed))).toBe(false);

    // A hidden model the person's configuration selects can be picked, still without the mode.
    const models = [model('a', false, listed), model('b', false, listed), model('h', true, listed)];
    const hidden = { model: 'h', effort: null };
    expect(resolveValues(models, hidden, { effort: PERSISTENT })?.effort).toBe('medium');
    const words = {
      model: 'Model',
      reasoningEffort: 'Reasoning effort',
      approvalPolicy: '',
      sandbox: '',
    };
    expect(modeOption(effortOf(buildControls(models, hidden, {}, words)))).toBeNull();

    // It is carried to another model that has it, and is never a default: not from the tool's
    // configuration, not from a model whose own default it would be.
    const none = { model: null, effort: null };
    expect(resolveValues(models, none, { model: 'b', effort: PERSISTENT })?.effort).toBe(
      PERSISTENT,
    );
    expect(resolveValues(models, { model: 'a', effort: PERSISTENT }, {})?.effort).toBe('medium');
    const own = [{ ...model('a', false, listed), defaultReasoningEffort: PERSISTENT }];
    expect(resolveValues(own, none, {})?.effort).toBe('medium');
  });
});

describe("codex's persistent mode: what the driver sends", () => {
  it('starts the thread in the mode and does not repeat it on the turn', async () => {
    const { driver, replay } = setup(loadFixture('persistent'));
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    expect(seen.of('session')[0]?.providerSessionId).toBe(THREAD);
    const [start] = written(replay, 'thread/start');
    expect(start?.params).toMatchObject({
      model: ASTRA,
      config: { model_reasoning_effort: PERSISTENT },
    });
    // The tool answered that the thread runs with it: the turn has nothing to add.
    const turn = await turnLine(session, replay);
    expect(turn).not.toHaveProperty('effort');
    expect(turn).not.toHaveProperty('model');
    expect(unrecorded(replay)).toEqual(['turn/start']);
    await session.close();
  });

  it('turned on in a thread, goes with the next turn as its effort', async () => {
    const { driver, replay } = setup(loadFixture('persistent-level'));
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(seen.options({ controls: { model: ASTRA, effort: 'low' } }));
    expect(written(replay, 'thread/start')[0]?.params).toMatchObject({
      config: { model_reasoning_effort: 'low' },
    });
    expect(await session.setControl('effort', PERSISTENT)).toBe('nextTurn');
    const turn = await turnLine(session, replay);
    expect(turn.effort).toBe(PERSISTENT);
    expect(turn).not.toHaveProperty('model');
    await session.close();
  });

  it('turned off, sends the level it goes back to', async () => {
    const { driver, replay } = setup(loadFixture('persistent'));
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    expect(await session.setControl('effort', 'high')).toBe('nextTurn');
    expect((await turnLine(session, replay)).effort).toBe('high');
    await session.close();
  });

  it('on a change to a model without it, sends that model with a level of its own', async () => {
    const { driver, replay } = setup(loadFixture('persistent'));
    const seen = new Collector().answer(choose('later'));
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    await session.setControl('model', SOL);
    // The tool keeps `persistent` through a change of model unless it is told a level.
    await expect(session.setControl('effort', PERSISTENT)).rejects.toThrow(
      codexStrings.en.unknownOption('effort', PERSISTENT),
    );
    const turn = await turnLine(session, replay);
    expect(turn).toMatchObject({ model: SOL, effort: 'low' });
    await session.close();
  });

  it('restores it when a thread that had it is opened again', async () => {
    // The `resume` recording (0.172.0), with the model list 0.179.0 gave in the place of its own.
    const recording = loadFixture('resume');
    const catalog = loadFixture('persistent-catalog').find(
      (entry) =>
        entry.dir === 'in' && Array.isArray((entry.msg.result as { data?: unknown })?.data),
    );
    const asked = recording.find((entry) => entry.msg.method === 'model/list');
    const answer = recording.find(
      (entry) =>
        entry.conn === asked?.conn &&
        entry.dir === 'in' &&
        entry.msg.method === undefined &&
        entry.msg.id === asked?.msg.id,
    );
    if (catalog === undefined || answer === undefined) throw new Error('no model list');
    (answer.msg as { result: unknown }).result = catalog.msg.result;

    const { driver, replay } = setup(recording);
    const seen = new Collector();
    const session = await driver.open(
      seen.options({
        resume: '01a244bf-f9fb-78c1-b627-7b476376c78f',
        controls: { model: ASTRA, effort: PERSISTENT },
      }),
    );
    expect(written(replay, 'thread/resume')[0]?.params).toMatchObject({
      threadId: '01a244bf-f9fb-78c1-b627-7b476376c78f',
      model: ASTRA,
      config: { model_reasoning_effort: PERSISTENT },
    });
    await session.close();
  });
});

describe("codex's persistent mode: what the tool reports", () => {
  /** `ThreadSettingsUpdatedNotification`, as 0.179.0 wrote it when a thread's effort changed. */
  const settings = (effort: string | null) => ({
    method: 'thread/settings/updated',
    params: {
      threadId: THREAD,
      threadSettings: {
        disabledPluginIds: [],
        cwd: 'C:\\work\\project',
        approvalPolicy: 'untrusted',
        approvalsReviewer: 'user',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        model: ASTRA,
        modelProvider: 'openai',
        serviceTier: null,
        effort,
        summary: null,
      },
    },
  });

  it('turns the option off, with a line, when the tool no longer holds the mode', async () => {
    const { driver } = setup(withLines('persistent', settings('low')));
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    await seen.until((event) => event.type === 'control');
    expect(seen.of('control')).toEqual([{ type: 'control', id: 'effort', value: 'low' }]);
    expect(seen.of('notice').filter((notice) => notice.code === 'persistentUnavailable')).toEqual([
      {
        type: 'notice',
        level: 'warn',
        code: 'persistentUnavailable',
        text: codexStrings.en.persistentUnavailable,
        resetsAt: null,
      },
    ]);
    await session.close();
  });

  it('turns it off, with the same line, when a thread that had it opens on a tool without it', async () => {
    // The `one-word` recording: 0.172.0, whose list has the mode with no model.
    const { driver, replay } = setup(loadFixture('one-word'));
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ controls: { model: 'gpt-6-luna', effort: PERSISTENT } }),
    );
    const config = (written(replay, 'thread/start')[0]?.params as { config?: unknown })?.config;
    const level = (config as { model_reasoning_effort?: string }).model_reasoning_effort;
    expect(level).toBeDefined();
    expect(level).not.toBe(PERSISTENT);
    expect(seen.of('control')).toEqual([{ type: 'control', id: 'effort', value: level }]);
    expect(
      seen.of('notice').filter((notice) => notice.code === 'persistentUnavailable'),
    ).toHaveLength(1);
    await session.close();
  });

  it('leaves the option alone while the tool still reports the mode', async () => {
    const { driver } = setup(withLines('persistent', settings(PERSISTENT)));
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    await seen.until((event) => event.type === 'notice' && event.code === 'sandboxNotReady');
    await new Promise((done) => setImmediate(done));
    expect(seen.of('control')).toEqual([]);
    expect(seen.of('notice').map((notice) => notice.code)).not.toContain('persistentUnavailable');
    await session.close();
  });

  it('does not read a report about a thread that never asked for the mode', async () => {
    const lines = withLines('persistent-level', {
      ...settings('medium'),
      params: { ...settings('medium').params, threadId: '01a298c5-f620-7d40-ad21-686f7adf2d99' },
    });
    const { driver } = setup(lines);
    const seen = new Collector();
    const session = await driver.open(seen.options({ controls: { model: ASTRA, effort: 'low' } }));
    await seen.until((event) => event.type === 'notice' && event.code === 'sandboxNotReady');
    await new Promise((done) => setImmediate(done));
    expect(seen.of('control')).toEqual([]);
    await session.close();
  });

  it("says the goal's state each time it changes, and a rest when it begins", async () => {
    /** `ThreadGoal` of the protocol of 0.179.0. */
    const goal = (status: string, tokensUsed: number) => ({
      method: 'thread/goal/updated',
      params: {
        threadId: THREAD,
        turnId: null,
        goal: {
          threadId: THREAD,
          objective: 'Keep the build green',
          status,
          tokenBudget: 50_000,
          tokensUsed,
          timeUsedSeconds: 12,
          createdAt: 1,
          updatedAt: 2,
        },
      },
    });
    const { driver } = setup(
      withLines(
        'persistent',
        goal('active', 100),
        // Its counters moved; its state did not.
        goal('active', 900),
        {
          method: 'item/started',
          params: {
            threadId: THREAD,
            turnId: 't',
            item: { type: 'sleep', id: 's1', durationMs: 600_000 },
          },
        },
        goal('budgetLimited', 50_000),
        { method: 'thread/goal/cleared', params: { threadId: THREAD } },
      ),
    );
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ controls: { model: ASTRA, effort: PERSISTENT } }),
    );
    await seen.until((event) => event.type === 'notice' && event.code === 'goal.cleared');
    const said = seen
      .of('notice')
      .filter((notice) => notice.code.startsWith('goal.') || notice.code === 'resting')
      .map((notice) => [notice.level, notice.code, notice.text]);
    const words = codexStrings.en;
    expect(said).toEqual([
      ['info', 'goal.active', words.goal('active', 'Keep the build green')],
      ['info', 'resting', words.resting(10)],
      ['warn', 'goal.budgetLimited', words.goal('budgetLimited', 'Keep the build green')],
      ['info', 'goal.cleared', words.goal('cleared', '')],
    ]);
    await session.close();
  });
});
