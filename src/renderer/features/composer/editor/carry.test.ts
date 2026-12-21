import { describe, expect, it } from 'vitest';
import { onThreadChange } from './carry';

describe('the message box when its thread changes', () => {
  it('keeps what was typed after Send when the thread that Send made takes the draft’s place', () => {
    // A new thread's first message: the box wrote to the draft `new`, the thread `t1` is the
    // one its Send made. Keys typed in that moment are the next message to `t1`.
    expect(onThreadChange({ previous: 'new', next: 't1', carriedFrom: 'new' })).toBe('keep');
  });

  it('shows the thread’s own draft when the person goes to a thread', () => {
    expect(onThreadChange({ previous: 'new', next: 't1', carriedFrom: undefined })).toBe('load');
    expect(onThreadChange({ previous: 't2', next: 't1', carriedFrom: undefined })).toBe('load');
    // The thread was made from a draft once, but the box now comes from another thread.
    expect(onThreadChange({ previous: 't2', next: 't1', carriedFrom: 'new' })).toBe('load');
  });

  it('loads on a fresh box and on the same thread', () => {
    expect(onThreadChange({ previous: null, next: 't1', carriedFrom: 'new' })).toBe('load');
    expect(onThreadChange({ previous: 't1', next: 't1', carriedFrom: 'new' })).toBe('load');
  });
});
