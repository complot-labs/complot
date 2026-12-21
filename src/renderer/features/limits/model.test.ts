import { describe, expect, it } from 'vitest';
import { CONTINUE_GRACE_MS } from '../../../shared/limits';
import type {
  ControlOption,
  Notice,
  ProviderLimits,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../../shared/sessions';
import { limitChoices, otherModel, resetOf, stillReached } from './model';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const notice = (patch: Partial<Notice> = {}): Notice => ({
  level: 'error',
  code: 'limitReached',
  text: 'The usage limit was reached.',
  resetsAt: NOW + HOUR,
  ...patch,
});

const thread = (patch: Partial<Thread> = {}): Thread => ({
  id: 't1',
  scope: { kind: 'project', projectId: 'p1' },
  title: 'Fix the form',
  titleSource: 'person',
  providerId: 'alpha',
  controls: { model: 'atlas-2' },
  cwd: 'C:/work',
  state: 'failed',
  pendingRequestId: null,
  unread: false,
  preview: null,
  queued: [],
  context: null,
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  ...patch,
});

const limits = (
  providerId: string,
  windows: readonly { id: string; used: number; resetsAt?: number | null }[],
  state: ProviderLimits['state'] = 'ok',
): ProviderLimits => ({
  providerId,
  account: null,
  state,
  windows: windows.map((w) => ({
    id: w.id,
    label: '',
    usedPercent: w.used,
    resetsAt: w.resetsAt ?? null,
  })),
  updatedAt: NOW,
  unavailable: null,
});

const provider = (id: string, state: ProviderStatus['state'] = 'ready'): ProviderStatus => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  state,
  reason: null,
  version: '1.0.0',
  path: null,
  account: null,
  capabilities: [],
  missing: {},
});

const option = (id: string, label: string): ControlOption => ({
  id,
  label,
  hint: null,
  risk: 'none',
  group: null,
  unavailable: null,
});

const models: SessionControl = {
  id: 'model',
  role: 'model',
  label: 'Model',
  options: [option('atlas-2', 'Atlas 2'), option('breeze-1', 'Breeze 1')],
  value: 'atlas-2',
  defaultValue: 'atlas-2',
  applies: 'nextTurn',
};

describe('the limit card', () => {
  it('offers to continue a minute after the reset, and nothing once it passed', () => {
    const input = {
      notice: notice(),
      thread: thread(),
      limits: [],
      providers: [],
      model: null,
      now: NOW,
    };
    expect(limitChoices(input)).toEqual([{ kind: 'continue', at: NOW + HOUR + CONTINUE_GRACE_MS }]);
    expect(limitChoices({ ...input, now: NOW + HOUR + 1 })).toEqual([]);
    expect(limitChoices({ ...input, notice: notice({ code: 'limitWarning' }) })).toEqual([]);
  });

  it('waits for the last full window to reset', () => {
    const own = limits('alpha', [
      { id: 'five_hour', used: 100, resetsAt: NOW + HOUR },
      { id: 'seven_day', used: 100, resetsAt: NOW + 30 * HOUR },
      { id: 'other', used: 40, resetsAt: NOW + 90 * HOUR },
    ]);
    expect(resetOf(notice(), own)).toBe(NOW + 30 * HOUR);
    expect(resetOf(notice({ resetsAt: null }), undefined)).toBeNull();
  });

  it('without a reset time, offers only while the tool still reports the limit', () => {
    const reached = limits('alpha', [{ id: 'five_hour', used: 100 }], 'reached');
    expect(stillReached(notice({ resetsAt: null }), reached, NOW)).toBe(true);
    expect(stillReached(notice({ resetsAt: null }), limits('alpha', []), NOW)).toBe(false);
    expect(stillReached(notice({ resetsAt: null }), undefined, NOW)).toBe(false);
  });

  it('offers another model only when the full window is one model family', () => {
    const family = limits('alpha', [{ id: 'seven_day_atlas', used: 100 }], 'reached');
    expect(otherModel(family, models)?.id).toBe('breeze-1');
    // The whole plan is full: another model would not help.
    const plan = limits('alpha', [
      { id: 'seven_day_atlas', used: 100 },
      { id: 'five_hour', used: 100 },
    ]);
    expect(otherModel(plan, models)).toBeNull();
    // The thread already uses a model outside the family.
    expect(otherModel(family, { ...models, value: 'breeze-1' })).toBeNull();
    // No other model can be picked.
    const only = {
      ...models,
      options: [
        models.options[0] as ControlOption,
        { ...option('breeze-1', 'Breeze 1'), unavailable: 'Not on this plan' },
      ],
    };
    expect(otherModel(family, only)).toBeNull();
  });

  it('goes on only with a signed-in tool with room, or another account with room', () => {
    const input = {
      notice: notice(),
      thread: thread(),
      limits: [
        limits('alpha', [{ id: 'five_hour', used: 100, resetsAt: NOW + HOUR }], 'reached'),
        limits('gamma', [{ id: 'five_hour', used: 100 }], 'reached'),
      ],
      providers: [
        provider('alpha'),
        provider('beta'),
        provider('gamma'),
        provider('delta', 'signedOut'),
      ],
      model: models,
      now: NOW,
    };
    expect(
      limitChoices(input).map(
        (choice) => `${choice.kind}:${'providerId' in choice ? choice.providerId : ''}`,
      ),
    ).toEqual(['continue:', 'handOff:beta']);
    // An agent stopped at its limit goes on from where it stands: another tool (in place),
    // and another account of its tool when one has room.
    const agent = limitChoices({
      ...input,
      thread: thread({ scope: { kind: 'agent', agentId: 'a1' } }),
      otherAccount: 'home-2',
    });
    expect(agent.map((choice) => choice.kind)).toEqual(['continue', 'account', 'handOff']);
    // A thread of the Code section goes on with another account the same way.
    expect(limitChoices({ ...input, otherAccount: 'home-2' }).map((choice) => choice.kind)).toEqual(
      ['continue', 'account', 'handOff'],
    );
  });

  it('offers nothing once the thread went on with another tool, model or account', () => {
    const input = {
      notice: notice(),
      thread: thread(),
      limits: [limits('alpha', [{ id: 'five_hour', used: 100, resetsAt: NOW + HOUR }], 'reached')],
      providers: [provider('alpha'), provider('beta')],
      model: models,
      now: NOW,
      otherAccount: 'home-2',
    };
    expect(limitChoices(input)).not.toHaveLength(0);
    expect(limitChoices({ ...input, moved: true })).toEqual([]);
  });
});
