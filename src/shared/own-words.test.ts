import { describe, expect, it } from 'vitest';
import { ownWords } from './own-words';
import type { Attachment } from './sessions';

const picture = (name: string): Attachment => ({ kind: 'image', path: `C:/pics/${name}`, name });
const file = (name: string): Attachment => ({ kind: 'file', path: `C:/docs/${name}`, name });

describe('the words of a message without the names of what it attaches', () => {
  it('takes out the names that open the message, spaces in them included', () => {
    const attached = [picture('Workout screen.png'), file('Invoice March.pdf')];
    expect(ownWords('Workout screen.png Invoice March.pdf Compare the two', attached)).toBe(
      'Compare the two',
    );
    expect(ownWords('Workout screen.png Invoice March.pdf\n\n  Compare', attached)).toBe('Compare');
  });

  it('is empty for a message that is only its attachments', () => {
    expect(ownWords('a.png b.png', [picture('a.png'), picture('b.png')])).toBe('');
  });

  it('leaves a name that stands among the words, and any text without attachments', () => {
    expect(ownWords('Look at a.png first', [picture('a.png')])).toBe('Look at a.png first');
    expect(ownWords('a.png is the old one', [])).toBe('a.png is the old one');
    expect(ownWords('a.png is the old one', undefined)).toBe('a.png is the old one');
  });

  it('never cuts a longer word that only begins like a name', () => {
    expect(ownWords('planning the week', [file('plan')])).toBe('planning the week');
  });

  it('passes over notes, which leave no name in the text', () => {
    const note: Attachment = {
      kind: 'selection',
      path: 'src/app.ts',
      startLine: 1,
      endLine: 2,
      text: 'a',
      note: null,
    };
    expect(ownWords('a.png Look', [note, picture('a.png')])).toBe('Look');
  });
});
