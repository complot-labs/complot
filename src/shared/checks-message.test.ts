import { describe, expect, it } from 'vitest';
import {
  checksMessageStrings,
  fenceFor,
  type MessageCheck,
  readChecksMessage,
  writeChecksMessage,
} from './checks-message';

const TYPECHECK: MessageCheck = {
  name: 'typecheck',
  command: 'pnpm run typecheck',
  exitCode: 2,
  slowMinutes: null,
  output: "src/cart.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
};
const LINT_TYPES: MessageCheck = {
  name: 'lint:types',
  command: 'npm run lint:types -- --max-warnings=0',
  exitCode: null,
  slowMinutes: null,
  output: 'a line\n\nafter a blank line\n```\na fence inside the output\n```',
};
const TESTS: MessageCheck = {
  name: 'Unit tests',
  command: 'node --test',
  exitCode: null,
  slowMinutes: 10,
  output: '',
};

describe('the checks message', () => {
  it('is read back as it was written, in each language', () => {
    for (const words of [checksMessageStrings.en, checksMessageStrings.es]) {
      expect(readChecksMessage(writeChecksMessage([TYPECHECK], words))).toEqual([TYPECHECK]);
      expect(readChecksMessage(writeChecksMessage([TYPECHECK, LINT_TYPES, TESTS], words))).toEqual([
        TYPECHECK,
        LINT_TYPES,
        TESTS,
      ]);
    }
  });

  it('fences an output with a fence it cannot close', () => {
    expect(fenceFor('plain')).toBe('```');
    expect(fenceFor('```\ncode\n```')).toBe('````');
    const message = writeChecksMessage([LINT_TYPES], checksMessageStrings.en);
    expect(message).toContain('\n````\n');
  });

  it('is read with Windows line ends too', () => {
    const message = writeChecksMessage([TYPECHECK], checksMessageStrings.en).replace(/\n/g, '\r\n');
    expect(readChecksMessage(message)).toEqual([TYPECHECK]);
  });

  it('reads nothing else: the person’s own words, a message that goes on, an older build’s', () => {
    expect(readChecksMessage('Please fix the type error in `src/cart.ts`.')).toBeNull();
    const message = writeChecksMessage([TYPECHECK], checksMessageStrings.en);
    expect(readChecksMessage(`${message}\n\nAnd also rename the file.`)).toBeNull();
    expect(readChecksMessage(message.replace('(exit code 2)', '(exit code two)'))).toBeNull();
    // Two announced, one written.
    expect(
      readChecksMessage(
        message.replace(checksMessageStrings.en.intro(1), checksMessageStrings.en.intro(2)),
      ),
    ).toBeNull();
    const older = [
      'A check of the project fails after the last changes. Fix it, then run it again to be sure:',
      '',
      '`npm run typecheck` failed (exit code 1):',
      '```',
      TYPECHECK.output,
      '```',
    ].join('\n');
    expect(readChecksMessage(older)).toBeNull();
  });
});
