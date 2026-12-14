import { describe, expect, it } from 'vitest';
import { newLife } from './model';

describe('a new end for a routine started again', () => {
  it('reads a date, always, or until something; nothing half-said', () => {
    expect(newLife({ lasts: 'until', date: '2026-12-31', condition: '' })).toEqual({
      kind: 'until',
      at: '2026-12-31',
    });
    expect(newLife({ lasts: 'always', date: '', condition: '' })).toEqual({ kind: 'always' });
    expect(newLife({ lasts: 'when', date: '', condition: '  the box arrives ' })).toEqual({
      kind: 'when',
      condition: 'the box arrives',
    });
    expect(newLife({ lasts: 'when', date: '', condition: '  ' })).toBeNull();
    expect(newLife({ lasts: 'until', date: '', condition: '' })).toBeNull();
  });
});
