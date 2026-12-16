import { describe, expect, it } from 'vitest';
import {
  composerSettings,
  MODEL_EFFORTS_KEPT,
  RECENT_MODELS_KEPT,
  withModelEffort,
  withRecentModel,
} from './composer';

describe('recently used models', () => {
  it('move the picked model to the front of its tool, bounded', () => {
    let recent = withRecentModel({}, 'demo', 'a');
    recent = withRecentModel(recent, 'demo', 'b');
    recent = withRecentModel(recent, 'demo', 'a');
    recent = withRecentModel(recent, 'other', 'x');
    expect(recent).toEqual({ demo: ['a', 'b'], other: ['x'] });
    expect(withRecentModel(recent, 'demo', 'a')).toBe(recent);
    for (let n = 0; n < 10; n++) recent = withRecentModel(recent, 'demo', `m${n}`);
    expect(recent.demo).toHaveLength(RECENT_MODELS_KEPT);
    expect(recent.demo?.[0]).toBe('m9');
  });

  it('are read back only in the shape they were saved', () => {
    const { parse } = composerSettings.recentModels;
    expect(parse({ demo: ['a', 'b'] })).toEqual({ demo: ['a', 'b'] });
    expect(parse({ demo: 'a' })).toBeUndefined();
    expect(parse({ 'Not An Id': ['a'] })).toBeUndefined();
    expect(parse({ demo: [1] })).toBeUndefined();
    expect(parse(['a'])).toBeUndefined();
    expect(parse(null)).toBeUndefined();
  });

  it('the send key is one of two', () => {
    expect(composerSettings.sendKey.default).toBe('enter');
    expect(composerSettings.sendKey.parse('shiftEnter')).toBe('shiftEnter');
    expect(composerSettings.sendKey.parse('space')).toBeUndefined();
  });

  it('keeps the effort last set per tool and model, bounded', () => {
    const one = withModelEffort({}, 'claude', 'opus', 'max');
    expect(one).toEqual({ claude: { opus: 'max' } });
    expect(withModelEffort(one, 'claude', 'opus', 'max')).toBe(one);
    expect(withModelEffort(one, 'claude', 'opus', 'low').claude?.opus).toBe('low');
    let many = one;
    for (let index = 0; index < MODEL_EFFORTS_KEPT + 3; index++) {
      many = withModelEffort(many, 'claude', `model-${index}`, 'high');
    }
    expect(Object.keys(many.claude ?? {})).toHaveLength(MODEL_EFFORTS_KEPT);
    expect(many.claude?.opus).toBeUndefined();
    const { parse } = composerSettings.modelEfforts;
    expect(parse({ codex: { 'gpt-5.3-codex': 'xhigh' } })).toEqual({
      codex: { 'gpt-5.3-codex': 'xhigh' },
    });
    expect(parse({ codex: { model: 3 } })).toBeUndefined();
    expect(parse({ 'Not An Id': {} })).toBeUndefined();
    expect(parse([])).toBeUndefined();
  });
});
