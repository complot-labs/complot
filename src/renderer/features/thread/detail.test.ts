import { describe, expect, it } from 'vitest';
import type { PersonRequest } from '../../../shared/sessions';
import { parseAnsi, stripAnsi, tailLines } from './ansi';
import { numberWidth, parsePatch, wordDiff } from './diff';
import { formatDuration, formatElapsed } from './format';
import { asFileRef, splitFileRefs } from './markdown/paths';
import {
  answerOf,
  canSubmit,
  choiceAnswer,
  dismissChoice,
  EMPTY_DRAFT,
  keyAction,
  primaryChoice,
  type RequestDraft,
  setText,
  togglePick,
} from './request-keys';

const ESC = String.fromCharCode(27);

describe('parseAnsi', () => {
  it('turns colors and weights into spans and drops every other sequence', () => {
    const spans = parseAnsi(
      `${ESC}[32m✓${ESC}[39m src/greet.test.ts ${ESC}[2m(3 tests)${ESC}[22m ${ESC}[1;31mFAIL${ESC}[0m${ESC}[2K${ESC}[1A`,
    );
    expect(spans.map((span) => [span.text, span.fg, span.bold, span.dim])).toEqual([
      ['✓', 'green', false, false],
      [' src/greet.test.ts ', null, false, false],
      ['(3 tests)', null, false, true],
      [' ', null, false, false],
      ['FAIL', 'red', true, false],
    ]);
  });

  it('maps extended colors to the nearest basic name', () => {
    expect(parseAnsi(`${ESC}[38;5;196mred${ESC}[0m`)[0]?.fg).toBe('red');
    expect(parseAnsi(`${ESC}[38;2;40;200;60mgreen${ESC}[0m`)[0]?.fg).toBe('green');
    expect(parseAnsi(`${ESC}[38;5;244mgray${ESC}[0m`)[0]?.fg).toBe('white');
    expect(parseAnsi(`${ESC}[48;5;196mplain${ESC}[0m`)[0]?.fg).toBe(null);
    expect(parseAnsi(`${ESC}[94mbright blue${ESC}[0m`)[0]?.fg).toBe('blue');
  });

  it('lets a carriage return rewrite its line, like a terminal', () => {
    expect(stripAnsi('Downloading 10%\rDownloading 80%\rDone      \r\nnext\r\n')).toBe(
      'Done      \nnext\n',
    );
  });

  it('drops window titles and other operating-system sequences', () => {
    expect(stripAnsi(`${ESC}]0;npm test${String.fromCharCode(7)}ready`)).toBe('ready');
  });

  it('keeps the last lines of a long output', () => {
    expect(tailLines('a\nb\nc\nd\n', 2)).toEqual({ text: 'c\nd', hidden: 2 });
    expect(tailLines('a\nb\n', 5)).toEqual({ text: 'a\nb\n', hidden: 0 });
  });
});

const PATCH = `--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,5 +1,6 @@ export const DEFAULT = 'world';
 export function greet(name: string): string {
-  return 'Hello ' + name;
+  const who = name.trim() || DEFAULT;
+  return \`Hello, \${who}!\`;
 }

-export const farewell = (name: string) => 'Bye ' + name;
+export const farewell = (name: string) => 'Goodbye ' + name;
\\ No newline at end of file
`;

describe('parsePatch', () => {
  const hunks = parsePatch(PATCH);

  it('numbers both sides and skips what is not a line of the file', () => {
    expect(hunks).toHaveLength(1);
    const hunk = hunks[0];
    expect(hunk?.context).toBe("export const DEFAULT = 'world';");
    expect(hunk?.lines.map((line) => [line.type, line.oldNo, line.newNo])).toEqual([
      ['ctx', 1, 1],
      ['del', 2, null],
      ['add', null, 2],
      ['add', null, 3],
      ['ctx', 3, 4],
      ['ctx', 4, 5],
      ['del', 5, null],
      ['add', null, 6],
    ]);
    expect(numberWidth(hunks)).toBe(1);
  });

  it('marks the words that changed when a line was rewritten', () => {
    const lines = hunks[0]?.lines ?? [];
    const removed = lines[6];
    const added = lines[7];
    expect(removed?.marks.map(([from, to]) => removed.text.slice(from, to))).toEqual(['Bye']);
    expect(added?.marks.map(([from, to]) => added.text.slice(from, to))).toEqual(['Goodbye']);
  });

  it('leaves a line that was replaced outright without emphasis', () => {
    expect(wordDiff('const a = 1;', 'import { readFile } from "node:fs/promises";')).toBeNull();
    expect(wordDiff('x'.repeat(10), 'y'.repeat(10))).toBeNull();
  });

  it('reads a patch with several hunks and Windows line endings', () => {
    const two = parsePatch('@@ -1 +1 @@\r\n-a\r\n+b\r\n@@ -10,2 +10,2 @@\r\n c\r\n-d\r\n+e\r\n');
    expect(two.map((hunk) => hunk.lines.length)).toEqual([2, 3]);
    expect(two[1]?.lines[2]).toMatchObject({ type: 'add', newNo: 11, text: 'e' });
  });
});

describe('file references', () => {
  it('finds paths, with and without a line', () => {
    expect(
      splitFileRefs('The guard is in src/auth/session.ts:42 and README.md mentions it.'),
    ).toEqual([
      'The guard is in ',
      { path: 'src/auth/session.ts', line: 42, column: null, text: 'src/auth/session.ts:42' },
      ' and ',
      { path: 'README.md', line: null, column: null, text: 'README.md' },
      ' mentions it.',
    ]);
    expect(splitFileRefs('See C:\\work\\app\\main.ts:7:3.')[1]).toEqual({
      path: 'C:\\work\\app\\main.ts',
      line: 7,
      column: 3,
      text: 'C:\\work\\app\\main.ts:7:3',
    });
  });

  it('leaves versions, sentences, addresses and words alone', () => {
    for (const text of [
      'Version 1.2.3 is out.',
      'This works, e.g. on Windows.',
      'It took 4.1 s and/or more.',
      'Open https://example.com/docs/page.html today',
      'Send it to someone@example.com',
      'No dots here',
    ]) {
      expect(splitFileRefs(text)).toEqual([text]);
    }
  });

  it('reads inline code that is exactly one path', () => {
    expect(asFileRef('src/renderer/main.tsx')).toEqual({
      path: 'src/renderer/main.tsx',
      line: null,
      column: null,
    });
    expect(asFileRef('package.json:12')).toEqual({ path: 'package.json', line: 12, column: null });
    expect(asFileRef('pnpm test')).toBeNull();
    expect(asFileRef('1.5')).toBeNull();
    expect(asFileRef('user.name')).toBeNull();
  });
});

describe('durations', () => {
  it('stays compact and keeps its unit', () => {
    expect(formatDuration(420)).toBe('0.4 s');
    expect(formatDuration(4120)).toBe('4.1 s');
    expect(formatDuration(9990)).toBe('10 s');
    expect(formatDuration(12_400)).toBe('12 s');
    expect(formatDuration(72_000)).toBe('1 min 12 s');
    expect(formatDuration(3_840_000)).toBe('1 h 04 min');
    expect(formatElapsed(900)).toBe('0 s');
    expect(formatElapsed(64_000)).toBe('1 min 04 s');
  });
});

const approval: PersonRequest = {
  id: 'r',
  type: 'approval',
  title: 'Run git status?',
  detail: null,
  questions: [],
  choices: [
    { id: 'allow', label: 'Allow', role: 'allow' },
    { id: 'always', label: 'Always allow', role: 'allowAlways' },
    { id: 'deny', label: 'Deny', role: 'deny' },
  ],
  state: 'pending',
  answeredWith: null,
};

/** A tool whose list has no decline: accept, accept for the session, cancel. */
const decisions: PersonRequest = {
  ...approval,
  choices: [
    { id: 'accept', label: 'Accept', role: 'allow' },
    { id: 'acceptForSession', label: 'Accept for this session', role: 'allowAlways' },
    { id: 'cancel', label: 'Cancel', role: 'other', dismisses: true },
  ],
};

const question: PersonRequest = {
  id: 'q',
  type: 'question',
  title: 'A question',
  detail: null,
  questions: [
    {
      id: 'color',
      prompt: 'Which color should the button be?',
      options: [
        { id: 'blue', label: 'Blue', hint: 'Matches the accent' },
        { id: 'gray', label: 'Gray', hint: null },
      ],
      multiple: false,
      allowText: true,
    },
    {
      id: 'sizes',
      prompt: 'Which sizes?',
      options: [
        { id: 's', label: 'Small', hint: null },
        { id: 'm', label: 'Medium', hint: null },
      ],
      multiple: true,
      allowText: false,
    },
  ],
  choices: [],
  state: 'pending',
  answeredWith: null,
};

const context = (
  draft: RequestDraft = EMPTY_DRAFT,
  inText = false,
  focusedQuestion: string | null = null,
) => ({
  draft,
  // Pressed on the card (in one of its fields, with `inText`).
  place: inText ? ('cardText' as const) : ('card' as const),
  typingElsewhere: false,
  focusedQuestion,
  modified: false,
});

describe('request keys', () => {
  it('Enter takes the plain allow, never the choice that widens access', () => {
    expect(primaryChoice(approval)?.id).toBe('allow');
    expect(keyAction(approval, 'Enter', context())).toEqual({ type: 'choose', choiceId: 'allow' });
    const onlyAlways: PersonRequest = { ...approval, choices: approval.choices.slice(1) };
    expect(primaryChoice(onlyAlways)).toBeNull();
    expect(keyAction(onlyAlways, 'Enter', context())).toEqual({ type: 'none' });
  });

  it('Esc takes the choice the tool marked as the way out, else its deny, else nothing', () => {
    expect(keyAction(approval, 'Escape', context())).toEqual({ type: 'choose', choiceId: 'deny' });
    expect(dismissChoice(decisions)?.id).toBe('cancel');
    expect(keyAction(decisions, 'Escape', context())).toEqual({
      type: 'choose',
      choiceId: 'cancel',
    });
    const noWayOut: PersonRequest = { ...approval, choices: approval.choices.slice(0, 2) };
    expect(keyAction(noWayOut, 'Escape', context())).toEqual({ type: 'none' });
    expect(keyAction(question, 'Escape', context())).toEqual({ type: 'none' });
  });

  it('does nothing once the request is answered, or with a modifier held', () => {
    expect(keyAction({ ...approval, state: 'answered' }, 'Enter', context())).toEqual({
      type: 'none',
    });
    expect(keyAction(approval, 'Enter', { ...context(), modified: true })).toEqual({
      type: 'none',
    });
  });

  it('digits pick the options of the question in turn, but not while typing', () => {
    expect(keyAction(question, '2', context())).toEqual({
      type: 'pick',
      questionId: 'color',
      optionId: 'gray',
    });
    const first = togglePick(EMPTY_DRAFT, question.questions[0] as never, 'gray');
    expect(keyAction(question, '1', context(first))).toEqual({
      type: 'pick',
      questionId: 'sizes',
      optionId: 's',
    });
    expect(keyAction(question, '1', context(first, false, 'color'))).toEqual({
      type: 'pick',
      questionId: 'color',
      optionId: 'blue',
    });
    expect(keyAction(question, '9', context())).toEqual({ type: 'none' });
    expect(keyAction(question, '1', context(EMPTY_DRAFT, true))).toEqual({ type: 'none' });
    expect(keyAction(approval, '1', context())).toEqual({ type: 'none' });
  });

  it('Enter sends a question card only when every question has an answer', () => {
    const [color, sizes] = question.questions as [never, never];
    expect(keyAction(question, 'Enter', context())).toEqual({ type: 'none' });
    let draft = togglePick(EMPTY_DRAFT, color, 'blue');
    expect(canSubmit(question, draft)).toBe(false);
    draft = togglePick(togglePick(draft, sizes, 's'), sizes, 'm');
    expect(keyAction(question, 'Enter', context(draft))).toEqual({ type: 'submit' });
    expect(answerOf(question, draft)).toEqual({
      choiceId: null,
      text: null,
      picks: { color: ['blue'], sizes: ['s', 'm'] },
      texts: {},
    });
  });

  it('a typed answer replaces the pick of a single-choice question, and the other way round', () => {
    const [color] = question.questions as [never];
    let draft = togglePick(EMPTY_DRAFT, color, 'blue');
    draft = setText(draft, color, 'Teal');
    expect(draft.picks.color).toEqual([]);
    expect(togglePick(draft, color, 'gray').texts.color).toBe('');
    const single: PersonRequest = { ...question, questions: [question.questions[0] as never] };
    expect(answerOf(single, draft)).toEqual({
      choiceId: null,
      text: 'Teal',
      picks: {},
      texts: { color: 'Teal' },
    });
  });

  it('passes a reason only with a decline', () => {
    expect(choiceAnswer(approval.choices[2] as never, ' use the staging branch ')).toMatchObject({
      choiceId: 'deny',
      note: 'use the staging branch',
    });
    expect(choiceAnswer(approval.choices[0] as never, 'ignored')).toMatchObject({
      choiceId: 'allow',
      note: null,
      text: null,
    });
  });
});
