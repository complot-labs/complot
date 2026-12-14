import { describe, expect, it } from 'vitest';
import { asks, codeIn, needsTerminal, pageIn, questionIn, shownDetail } from './parse';

describe('pageIn', () => {
  it('takes the https page and leaves the tool’s own loopback server out', () => {
    const text = [
      'Starting local login server on http://localhost:1455.',
      'If your browser did not open, navigate to this URL to authenticate:',
      '',
      '  https://auth.example.com/oauth/authorize?client=x&state=y.',
    ].join('\n');
    expect(pageIn(text)).toBe('https://auth.example.com/oauth/authorize?client=x&state=y');
  });

  it('is the last page named, and nothing when there is none', () => {
    expect(pageIn('visit https://a.example.com/one then https://a.example.com/two')).toBe(
      'https://a.example.com/two',
    );
    expect(pageIn('Waiting for authentication...')).toBeNull();
    expect(pageIn('http://example.com/plain')).toBeNull();
  });
});

describe('codeIn', () => {
  it('reads a one-time code on the line after the one that asks for it', () => {
    const text = ['2. Enter this one-time code (expires in 15 minutes)', '   WDJB-MJHT'].join('\n');
    expect(codeIn(text)).toBe('WDJB-MJHT');
  });

  it('reads a code after a colon, and never a plain word', () => {
    expect(codeIn('Your user code: ABCD-1234')).toBe('ABCD-1234');
    expect(codeIn('Enter the code shown\nACCOUNT')).toBeNull();
    expect(codeIn('device code authorization:\n\n1. Open this link')).toBeNull();
  });
});

describe('asks', () => {
  it('knows the lines that wait for an answer', () => {
    expect(asks('Paste code here if prompted >')).toBe(true);
    expect(asks('Select login method:')).toBe(true);
    expect(asks('Choose a method (1-2): ')).toBe(true);
    expect(asks('Open the browser now? (y/N)')).toBe(true);
    expect(asks('Sign in to continue. (press Enter to open in browser)')).toBe(true);
    expect(asks('API key:')).toBe(true);
  });

  it('does not take a line that introduces an address for a question', () => {
    expect(asks('If your browser did not open, navigate to this URL to authenticate:')).toBe(false);
    expect(asks('2. Enter this one-time code (expires in 15 minutes)')).toBe(false);
    expect(asks('Successfully logged in')).toBe(false);
  });
});

describe('questionIn', () => {
  it('offers numbered choices with the number as the answer', () => {
    const text = [
      'How do you want to sign in?',
      '1. Subscription account',
      '2. Console account',
      'Choose a method (1-2): ',
    ].join('\n');
    expect(questionIn(text)).toEqual({
      text: 'Choose a method (1-2):',
      choices: [
        { label: 'Subscription account', answer: '1' },
        { label: 'Console account', answer: '2' },
      ],
      secret: false,
      enter: false,
    });
  });

  it('offers a list moved with the arrows, from where its pointer stands', () => {
    const question = questionIn(
      ['Select login method:', '> Google', '  Other sign-in options'].join('\n'),
    );
    expect(question?.text).toBe('Select login method:');
    expect(question?.choices.map((choice) => choice.label)).toEqual([
      'Google',
      'Other sign-in options',
    ]);
    const ESC = String.fromCharCode(27);
    expect(question?.choices.map((choice) => choice.answer)).toEqual(['\r', `${ESC}[B\r`]);
  });

  it('says yes or no as the tool’s letters, Enter alone, and a secret', () => {
    expect(questionIn('Open the browser now? (y/N)')?.choices.map((c) => c.answer)).toEqual([
      'y',
      'n',
    ]);
    const enter = questionIn('Sign in to continue. (press Enter to open in browser)');
    expect(enter?.enter).toBe(true);
    expect(enter?.choices).toEqual([]);
    expect(questionIn('Paste your API key:')?.secret).toBe(true);
    expect(questionIn('Paste code here if prompted >')?.secret).toBe(false);
  });

  it('is nothing when the output ends on anything but a question', () => {
    expect(questionIn('Waiting for authentication...')).toBeNull();
    expect(
      questionIn(
        'If your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.example.com/x',
      ),
    ).toBeNull();
    expect(questionIn('')).toBeNull();
  });
});

describe('needsTerminal and shownDetail', () => {
  it('hears a tool that can only be answered in a terminal', () => {
    expect(
      needsTerminal(
        'Error: setRawMode failed because it was called on something that is not a TTY',
      ),
    ).toBe(true);
    expect(needsTerminal('Successfully logged in')).toBe(false);
  });

  it('keeps the last lines with their addresses half hidden', () => {
    const detail = shownDetail('one\n\ntwo\nLogged in as julian.reyes@example.com\n');
    expect(detail).toBe('one\ntwo\nLogged in as jul…@example.com');
    expect(shownDetail('a\nb\nc', 2)).toBe('b\nc');
    expect(shownDetail('\n\n')).toBeNull();
  });
});
