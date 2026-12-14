import { describe, expect, it } from 'vitest';
import { type Classified, classify, programName } from './classify';
import type { RunEnd } from './runner';

const LAUNCH = { file: 'npm.cmd', args: ['install', '-g', 'tool@latest'] };

function run(end: Partial<RunEnd>, output = '', folder: string | null = 'C:\\npm'): Classified {
  return {
    end: { code: null, how: 'exit', error: null, ...end },
    output,
    launch: LAUNCH,
    folder,
    limitMs: 600_000,
  };
}

const writable = () => true;
const readOnly = () => false;

describe('why an update failed', () => {
  it('ended well: nothing failed (the version then tells)', () => {
    expect(classify(run({ code: 0 }, 'added 1 package'))).toBeNull();
  });

  it('needs administrator rights', () => {
    expect(classify(run({ code: 740 }))).toEqual({ kind: 'elevation', code: 740 });
    expect(
      classify(run({ code: 1 }, 'Error: The requested operation requires elevation.')),
    ).toMatchObject({ kind: 'elevation' });
    expect(classify(run({ code: 1 }, 'npm error code EACCES'))).toMatchObject({
      kind: 'elevation',
    });
    // Windows refused the write, and this user may not write the folder.
    expect(
      classify(run({ code: 1 }, 'npm error code EPERM\nnpm error syscall mkdir'), readOnly),
    ).toEqual({ kind: 'elevation', code: 1 });
    expect(classify(run({ code: 1 }, 'Acceso denegado.'), readOnly)).toMatchObject({
      kind: 'elevation',
    });
  });

  it('finds the tool in use', () => {
    expect(
      classify(run({ code: 1 }, 'npm error code EBUSY\nnpm error syscall rename'), writable),
    ).toEqual({ kind: 'inUse', code: 1 });
    expect(
      classify(
        run(
          { code: 1 },
          'The process cannot access the file because it is being used by another process.',
        ),
      ),
    ).toMatchObject({ kind: 'inUse' });
    // Windows' Spanish words, as they arrive from a console in its own code page.
    expect(
      classify(
        run(
          { code: 1 },
          'El proceso no tiene acceso al archivo porque est\uFFFD siendo utilizado por otro proceso.',
        ),
      ),
    ).toMatchObject({ kind: 'inUse' });
    expect(classify(run({ code: 1 }, 'Error: failed to replace (os error 32)'))).toMatchObject({
      kind: 'inUse',
    });
    // A refused write in a folder this user may write: a program holds the file.
    expect(classify(run({ code: 1 }, 'npm error code EPERM'), writable)).toMatchObject({
      kind: 'inUse',
    });
    expect(classify(run({ code: 1 }, 'Access is denied. (os error 5)'), writable)).toMatchObject({
      kind: 'inUse',
    });
  });

  it('finds no network', () => {
    expect(
      classify(run({ code: 1 }, 'npm error code ENOTFOUND\nnpm error syscall getaddrinfo')),
    ).toEqual({ kind: 'network', code: 1 });
    expect(
      classify(run({ code: 1 }, 'error sending request for url (https://example.invalid/)')),
    ).toMatchObject({ kind: 'network' });
    expect(classify(run({ code: 1 }, 'connect ECONNREFUSED 127.0.0.1:443'))).toMatchObject({
      kind: 'network',
    });
  });

  it('finds the package manager missing', () => {
    expect(
      classify(run({ code: 9009 }, "'npm' is not recognized as an internal or external command,")),
    ).toEqual({ kind: 'missing', program: 'npm' });
    expect(
      classify(run({ code: 9009 }, '"npm" no se reconoce como un comando interno o externo,')),
    ).toEqual({ kind: 'missing', program: 'npm' });
    expect(classify(run({ how: 'notStarted', error: 'spawn C:\\x\\claude.exe ENOENT' }))).toEqual({
      kind: 'missing',
      program: 'npm',
    });
    expect(programName('C:\\Users\\a\\AppData\\Roaming\\npm\\codex.cmd')).toBe('codex');
  });

  it('stopped at a question, or after its time', () => {
    expect(classify(run({ how: 'question' }))).toEqual({ kind: 'question' });
    expect(classify(run({ how: 'timeout' }))).toEqual({ kind: 'timeout', afterMs: 600_000 });
    // It read the empty answer and gave up, with the question as its last words.
    expect(classify(run({ code: 1 }, 'Replace the installed version? [y/N]'))).toEqual({
      kind: 'question',
    });
  });

  it('could not start, or failed for a reason it does not know', () => {
    expect(classify(run({ how: 'notStarted', error: 'spawn UNKNOWN' }))).toEqual({
      kind: 'start',
      message: 'spawn UNKNOWN',
    });
    expect(classify(run({ code: 3 }, 'stand-in: something odd'))).toEqual({
      kind: 'exit',
      code: 3,
    });
  });
});
