import { describe, expect, it } from 'vitest';
import { composerSettings, RECENT_MODELS_KEPT, withRecentModel } from './composer';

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
});
