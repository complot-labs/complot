import { describe, expect, it } from 'vitest';
import { questionOn, stepsTo, withControl } from './screen';

const ASKS = [
  ' Bash command',
  '',
  '   npx linkinator notes/2026-10',
  '   Check the links of the notes',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, and don’t ask again for npx linkinator commands in',
  '      C:\\dev\\field-notes',
  '   3. No, and tell Claude what to do differently (esc)',
  '',
  ' Esc to cancel',
];

describe('a question on a screen', () => {
  it('is read with the tool’s own words, a long choice whole', () => {
    expect(questionOn(ASKS)).toEqual({
      at: 1,
      choices: [
        { number: 1, label: 'Yes' },
        {
          number: 2,
          label: 'Yes, and don’t ask again for npx linkinator commands in C:\\dev\\field-notes',
        },
        { number: 3, label: 'No, and tell Claude what to do differently (esc)' },
      ],
    });
  });

  it('is read inside a box, and where the mark is', () => {
    const boxed = [
      '│ Allow it?            │',
      '│   1. Yes, proceed (y) │',
      '│ › 2. No (n)           │',
      '╰───╯',
    ];
    expect(questionOn(boxed)).toEqual({
      at: 2,
      choices: [
        { number: 1, label: 'Yes, proceed (y)' },
        { number: 2, label: 'No (n)' },
      ],
    });
  });

  it('is the last one of the screen', () => {
    const two = [' ❯ 1. Old', '   2. Older', '', ...ASKS];
    expect(questionOn(two)?.choices[0]?.label).toBe('Yes');
  });

  it('is nothing without a mark, without a first number, or with only one choice', () => {
    expect(questionOn(['1. Read the file', '2. Write the test'])).toBeNull();
    expect(questionOn([' ❯ 2. No', '   3. Never'])).toBeNull();
    expect(questionOn([' ❯ 1. Go on'])).toBeNull();
    expect(questionOn(['PS C:\\dev> ', ''])).toBeNull();
    expect(questionOn([' ❯ 1. Yes', ' ❯ 2. No'])).toBeNull();
  });

  it('is not made of a list that words were written in the middle of', () => {
    expect(questionOn([' ❯ 1. Yes', 'and then', '   2. No'])).toBeNull();
  });
});

describe('the keys', () => {
  it('take the mark to a choice one at a time', () => {
    const asked = questionOn(ASKS);
    if (asked === null) throw new Error('no question');
    expect(stepsTo(asked, 3)).toEqual(['down', 'down']);
    expect(stepsTo({ ...asked, at: 3 }, 1)).toEqual(['up', 'up']);
    expect(stepsTo(asked, 1)).toEqual([]);
  });

  it('with Control held send the letter’s place in the alphabet', () => {
    expect(withControl('c').charCodeAt(0)).toBe(3);
    expect(withControl('Z').charCodeAt(0)).toBe(26);
    expect(withControl('[').charCodeAt(0)).toBe(27);
    expect(withControl('1')).toBe('1');
  });
});
