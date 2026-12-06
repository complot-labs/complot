import { describe, expect, it } from 'vitest';
import { isField } from './caret';

const thing = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable });

describe('a field a person types or picks in', () => {
  it('is an input, a text area, a select, or anything editable', () => {
    expect(isField(thing('INPUT'))).toBe(true);
    expect(isField(thing('TEXTAREA'))).toBe(true);
    expect(isField(thing('SELECT'))).toBe(true);
    expect(isField(thing('DIV', true))).toBe(true);
  });

  it('is not a button, a row, the page, or nothing', () => {
    expect(isField(thing('BUTTON'))).toBe(false);
    expect(isField(thing('DIV'))).toBe(false);
    expect(isField(thing('BODY'))).toBe(false);
    expect(isField(null)).toBe(false);
  });
});
