import { beforeEach, describe, expect, it } from 'vitest';
import type { ControlOption, ProviderStatus, SessionControl } from '../../../../shared/sessions';
import {
  accessGlyph,
  appliesNote,
  can,
  chipName,
  controlTone,
  flattenGroups,
  groupOptions,
  LONG_LIST,
  needsConfirmation,
  nextLevel,
  optionOf,
  otherTools,
  readContext,
  riskTone,
  searchOptions,
  sendKind,
  splitControls,
  startLevel,
  unrestrictedGrants,
  valueLabel,
  whyNot,
} from './model';

const option = (id: string, extra: Partial<ControlOption> = {}): ControlOption => ({
  id,
  label: id,
  hint: null,
  risk: 'none',
  group: null,
  unavailable: null,
  ...extra,
});

const control = (
  id: string,
  role: SessionControl['role'],
  options: readonly ControlOption[],
  extra: Partial<SessionControl> = {},
): SessionControl => ({
  id,
  role,
  label: id,
  options,
  value: options[0]?.id ?? '',
  defaultValue: options[0]?.id ?? '',
  applies: 'now',
  ...extra,
});

const approval = control('approvalPolicy', 'access', [
  option('untrusted'),
  option('on-request', { risk: 'elevated' }),
  option('never', { risk: 'unrestricted' }),
]);
const sandbox = control('sandbox', 'access', [
  option('read-only'),
  option('workspace-write'),
  option('danger-full-access', { risk: 'unrestricted' }),
]);

describe('controls from a tool', () => {
  it('are placed by their role, each access control on its own', () => {
    const model = control('model', 'model', [option('m1')]);
    const effort = control('effort', 'effort', [option('low'), option('high')]);
    const extra = control('fast', 'other', [option('off'), option('on')]);
    const sets = splitControls([model, effort, approval, sandbox, extra]);
    expect(sets.model).toBe(model);
    expect(sets.effort).toBe(effort);
    expect(sets.access).toEqual([approval, sandbox]);
    expect(sets.other).toEqual([extra]);
  });

  it('with nothing to choose are left out, and a tool may have no effort at all', () => {
    const sets = splitControls([
      control('model', 'model', [option('m1')]),
      control('effort', 'effort', []),
      approval,
    ]);
    expect(sets.effort).toBeNull();
    expect(sets.access).toEqual([approval]);
    expect(splitControls([])).toEqual({ model: null, effort: null, access: [], other: [] });
  });

  it("show the current value in the tool's words", () => {
    const mode = control(
      'permissionMode',
      'access',
      [option('default', { label: 'Ask before edits' }), option('plan', { label: 'Plan mode' })],
      { value: 'plan' },
    );
    expect(valueLabel(mode)).toBe('Plan mode');
    expect(valueLabel({ ...mode, value: 'unknown-to-the-list' })).toBe('unknown-to-the-list');
    expect(optionOf(mode, 'default')?.label).toBe('Ask before edits');
  });

  it('gives the warning tone only to a value that stops asking', () => {
    expect(riskTone('none')).toBeUndefined();
    expect(riskTone('elevated')).toBeUndefined();
    expect(riskTone('unrestricted')).toBe('warn');
    expect(controlTone(approval)).toBeUndefined();
    expect(controlTone({ ...approval, value: 'on-request' })).toBeUndefined();
    expect(controlTone({ ...sandbox, value: 'danger-full-access' })).toBe('warn');
  });

  it('keep a different glyph each when their words are shed', () => {
    expect(accessGlyph(approval, 0)).toBe('shield');
    expect(accessGlyph(sandbox, 1)).toBe('box');
    expect(accessGlyph(control('other', 'access', [option('a')]), 1)).toBe('lock');
  });

  it('say when a change waits, only where that matters', () => {
    const next = { ...approval, applies: 'nextTurn' as const };
    const fresh = { ...approval, applies: 'newSession' as const };
    expect(appliesNote(approval, { busy: true, started: true })).toBeNull();
    expect(appliesNote(next, { busy: false, started: true })).toBeNull();
    expect(appliesNote(next, { busy: true, started: true })).toBe('nextTurn');
    expect(appliesNote(fresh, { busy: false, started: false })).toBeNull();
    expect(appliesNote(fresh, { busy: false, started: true })).toBe('newSession');
  });
});

describe('an unrestricted value', () => {
  beforeEach(() => unrestrictedGrants.clear());
  const never = optionOf(approval, 'never') as ControlOption;
  const careful = optionOf(approval, 'untrusted') as ControlOption;

  it('asks first, once per thread', () => {
    expect(needsConfirmation(never, 'untrusted', unrestrictedGrants.has('t1'))).toBe(true);
    unrestrictedGrants.add('t1');
    expect(needsConfirmation(never, 'untrusted', unrestrictedGrants.has('t1'))).toBe(false);
    // The second access control of the same thread does not ask again; another thread does.
    const full = optionOf(sandbox, 'danger-full-access') as ControlOption;
    expect(needsConfirmation(full, 'workspace-write', unrestrictedGrants.has('t1'))).toBe(false);
    expect(needsConfirmation(full, 'workspace-write', unrestrictedGrants.has('t2'))).toBe(true);
  });

  it('does not ask for careful values or for the value already set', () => {
    expect(needsConfirmation(careful, 'never', false)).toBe(false);
    expect(needsConfirmation(never, 'never', false)).toBe(false);
    const elevated = optionOf(approval, 'on-request') as ControlOption;
    expect(needsConfirmation(elevated, 'untrusted', false)).toBe(false);
  });
});

describe('the model list', () => {
  const few = ['Swift 4', 'Deep 4', 'Mini 4'].map((label) =>
    option(label.toLowerCase(), { label }),
  );
  const many = Array.from({ length: 10 }, (_, n) =>
    option(`m${n}`, { label: `Model ${n}`, group: n < 6 ? 'Hosted' : 'Local' }),
  );

  it("keeps the tool's order and never adds a row of its own", () => {
    const groups = groupOptions(few, '', ['mini 4']);
    expect(groups).toEqual([{ label: null, recent: false, options: few }]);
  });

  it('puts the recently used models first when the list is long', () => {
    expect(many.length).toBeGreaterThan(LONG_LIST);
    const groups = groupOptions(many, '', ['m7', 'gone', 'm2']);
    expect(
      groups.map((group) => [group.label, group.recent, group.options.map((o) => o.id)]),
    ).toEqual([
      [null, true, ['m7', 'm2']],
      ['Hosted', false, ['m0', 'm1', 'm3', 'm4', 'm5']],
      ['Local', false, ['m6', 'm8', 'm9']],
    ]);
    expect(flattenGroups(groups)).toHaveLength(many.length);
  });

  it('searches by every word typed, best first', () => {
    const list = [
      option('a', { label: 'Deep Reasoner 4.1' }),
      option('b', { label: 'Swift 4.1' }),
      option('c', { label: 'Swift 4.1 Mini' }),
      option('d-fast', { label: 'Other' }),
    ];
    expect(searchOptions(list, 'swift').map((o) => o.id)).toEqual(['b', 'c']);
    expect(searchOptions(list, '4.1 mini').map((o) => o.id)).toEqual(['c']);
    expect(searchOptions(list, 'reason').map((o) => o.id)).toEqual(['a']);
    expect(searchOptions(list, 'fast').map((o) => o.id)).toEqual(['d-fast']);
    expect(groupOptions(list, 'nothing')).toEqual([]);
    expect(groupOptions(list, 'swift')).toEqual([
      { label: null, recent: false, options: [list[1], list[2]] },
    ]);
  });
});

describe("the model chip's name", () => {
  it('leaves out the size of the context window, however the tool writes it', () => {
    expect(chipName('Opus 5.5 1M')).toBe('Opus 5.5');
    expect(chipName('Claude Fable 5.2 [1m]')).toBe('Claude Fable 5.2');
    expect(chipName('Opus 5.5 (1M context)')).toBe('Opus 5.5');
    expect(chipName('Sonnet 5 · 200K context')).toBe('Sonnet 5');
    expect(chipName('Opus 4.8 [context=1m,effort=high,fast=false]')).toBe('Opus 4.8');
    expect(chipName('Muse 2 128k')).toBe('Muse 2');
  });

  it('keeps every other part of a name', () => {
    for (const name of [
      'Opus 5.5',
      'GPT-5.3-Codex',
      'GPT-5 mini',
      'o4-mini',
      'Llama 3.1 70B',
      'Kimi K2',
      'Claude Haiku 4.5 20251001',
      'Muse Ember 1.1 Free',
    ]) {
      expect(chipName(name)).toBe(name);
    }
  });

  it('never leaves the chip without a name', () => {
    expect(chipName('1M')).toBe('1M');
  });
});

describe('the row', () => {
  it('starts further along the narrower it is', () => {
    expect(startLevel(900)).toBe(0);
    expect(startLevel(400)).toBe(0);
    expect(startLevel(380)).toBe(0);
    expect(startLevel(379)).toBe(3);
    expect(startLevel(360)).toBe(3);
    expect(startLevel(300)).toBe(3);
    expect(startLevel(299)).toBe(4);
    expect(nextLevel(0)).toBe(1);
    expect(nextLevel(4)).toBe(4);
  });

  it('reads the context only when the tool reports a window', () => {
    expect(readContext(null)).toBeNull();
    expect(readContext({ usedTokens: 10, windowTokens: null })).toBeNull();
    expect(readContext({ usedTokens: 10, windowTokens: 0 })).toBeNull();
    expect(readContext({ usedTokens: 124_000, windowTokens: 200_000 })).toEqual({
      percent: 62,
      used: 124_000,
      window: 200_000,
      tone: 'neutral',
    });
    expect(readContext({ usedTokens: 170_000, windowTokens: 200_000 })?.tone).toBe('warn');
    expect(readContext({ usedTokens: 328_000, windowTokens: 200_000 })).toMatchObject({
      percent: 100,
      tone: 'bad',
    });
  });

  it('turns Send into Stop, Queue or the split choice', () => {
    const tool = { canSteer: true, canInterrupt: true };
    expect(sendKind({ state: 'idle', empty: true, ...tool })).toBe('none');
    expect(sendKind({ state: 'idle', empty: false, ...tool })).toBe('send');
    expect(sendKind({ state: 'failed', empty: false, ...tool })).toBe('send');
    expect(sendKind({ state: 'running', empty: true, ...tool })).toBe('stop');
    expect(sendKind({ state: 'running', empty: false, ...tool })).toBe('split');
    expect(sendKind({ state: 'running', empty: false, ...tool, canSteer: false })).toBe('queue');
    expect(sendKind({ state: 'waiting', empty: false, ...tool })).toBe('queue');
    expect(sendKind({ state: 'waiting', empty: true, ...tool })).toBe('stop');
    expect(sendKind({ state: 'running', empty: true, ...tool, canInterrupt: false })).toBe('none');
  });

  it('keeps Send where a message goes out at once, and still offers Stop', () => {
    const room = { canSteer: true, canInterrupt: true, atOnce: true };
    expect(sendKind({ state: 'running', empty: false, ...room })).toBe('send');
    expect(sendKind({ state: 'running', empty: true, ...room })).toBe('stop');
    expect(sendKind({ state: 'idle', empty: true, ...room })).toBe('none');
  });
});

describe('what a tool can do', () => {
  const provider: ProviderStatus = {
    id: 'demo',
    name: 'Demo',
    state: 'ready',
    reason: null,
    version: '1.0.0',
    path: null,
    account: null,
    capabilities: ['interrupt', 'steer'],
    missing: { images: 'This tool reads text only.' },
  };

  it('comes from its capabilities, with its own reason for what is missing', () => {
    expect(can(provider, 'steer')).toBe(true);
    expect(can(provider, 'images')).toBe(false);
    expect(can(null, 'images')).toBe(false);
    expect(whyNot(provider, 'images')).toBe('This tool reads text only.');
    expect(whyNot(provider, 'approvals')).toBeNull();
  });
});

describe('the other tools of a begun conversation', () => {
  const tool = (id: string, state: ProviderStatus['state'] = 'ready'): ProviderStatus => ({
    id,
    name: id,
    state,
    reason: null,
    version: '1.0.0',
    path: null,
    account: null,
    capabilities: [],
    missing: {},
  });

  it("are the ready tools other than its own, in the app's order", () => {
    const list = [tool('gamma'), tool('alpha'), tool('beta', 'signedOut'), tool('delta')];
    expect(otherTools(list, 'alpha').map((entry) => entry.id)).toEqual(['gamma', 'delta']);
  });
});
