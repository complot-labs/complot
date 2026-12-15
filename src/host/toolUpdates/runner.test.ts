import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  asksSomething,
  lastLine,
  onPath,
  percentIn,
  plainText,
  startLine,
  startUpdate,
} from './runner';

const ESC = String.fromCharCode(27);

describe('what an update printed', () => {
  it('is plain text: colours and titles out, a line rewritten in place kept as it ended', () => {
    expect(plainText(`${ESC}[32mok${ESC}[0m\r\n`)).toBe('ok\n');
    expect(plainText(`${ESC}]0;npm install${String.fromCharCode(7)}added 1 package\n`)).toBe(
      'added 1 package\n',
    );
    expect(plainText('Downloading 10%\rDownloading 60%\rDownloading 100%\nDone\n')).toBe(
      'Downloading 100%\nDone\n',
    );
  });

  it('gives the last percent it reports, and nothing when it reports none', () => {
    expect(percentIn('Downloading... 12%\nDownloading... 37%')).toBe(37);
    expect(percentIn('[####      ] 41.5 %')).toBe(41);
    expect(percentIn('Installing 2.4.5')).toBeNull();
    // Not a percent of anything: out of range.
    expect(percentIn('used 250% of the quota')).toBeNull();
  });

  it('knows a line that waits for an answer', () => {
    for (const line of [
      'Replace the installed version? [y/N]',
      'Do you want to continue?',
      'Proceed (y/n)?',
      'Ok to proceed? (y)',
      '¿Desea continuar? [S/n]',
      'Press any key to continue . . .',
      'Password:',
    ]) {
      expect(asksSomething(line), line).toBe(true);
    }
    for (const line of ['Downloading 12%', 'Updated to 2.4.5', 'Contacting the update server...']) {
      expect(asksSomething(line), line).toBe(false);
    }
    expect(lastLine('one\ntwo\n\n  \n')).toBe('two');
  });
});

describe('how an update starts', () => {
  it('starts an executable as it is, and a launcher through cmd.exe, never PowerShell', () => {
    expect(startLine({ file: 'C:\\a\\claude.exe', args: ['update'] }, 'cmd.exe')).toEqual({
      file: 'C:\\a\\claude.exe',
      args: ['update'],
      verbatim: false,
    });
    expect(
      startLine(
        { file: 'npm.cmd', args: ['install', '-g', '--prefix', 'D:\\my tools', 'x@latest'] },
        'cmd.exe',
        (name) => (name === 'npm.cmd' ? 'C:\\Program Files\\nodejs\\npm.cmd' : null),
      ),
    ).toEqual({
      file: 'cmd.exe',
      args: [
        '/d',
        '/s',
        '/c',
        '""C:\\Program Files\\nodejs\\npm.cmd" install -g --prefix "D:\\my tools" x@latest"',
      ],
      verbatim: true,
    });
  });

  it('finds a launcher named without its folder on PATH, never in the working folder', () => {
    const found = onPath(
      'npm.cmd',
      'C:\\empty;C:\\Program Files\\nodejs;',
      (path) => path.toLowerCase() === 'c:\\program files\\nodejs\\npm.cmd',
    );
    expect(found).toBe('C:\\Program Files\\nodejs\\npm.cmd');
    expect(onPath('npm.cmd', '"C:\\Program Files\\nodejs"', () => true)).toBe(
      'C:\\Program Files\\nodejs\\npm.cmd',
    );
    expect(onPath('npm.cmd', 'C:\\empty', () => false)).toBeNull();
    // A launcher named with its folder is left as it is.
    expect(onPath('C:\\a\\agent.cmd', 'C:\\other', () => false)).toBe('C:\\a\\agent.cmd');
  });

  it('refuses what cmd.exe cannot be handed safely', () => {
    expect(() => startLine({ file: 'a.cmd', args: ['100%'] }, 'cmd.exe')).toThrow();
    expect(() => startLine({ file: 'a.cmd', args: ['say "hi"'] }, 'cmd.exe')).toThrow();
  });
});

/** npm's own launcher on this computer, when Node.js is installed. */
const npmHere = (process.env.PATH ?? '')
  .split(';')
  .some((dir) => dir !== '' && existsSync(join(dir.replace(/^"|"$/g, ''), 'npm.cmd')));

describe.skipIf(process.platform !== 'win32' || !npmHere)(
  'npm started the way an update starts it',
  () => {
    // cmd.exe given a quoted bare name ("npm.cmd") runs it from PATH but tells the script it lives
    // in the working folder: npm then looks for itself there and fails. Every update starts in the
    // home folder.
    it('runs from the home folder and answers with its version', async () => {
      const run = startUpdate({ file: 'npm.cmd', args: ['--version'] }, { limitMs: 60_000 });
      const end = await run.ended;
      expect(end, run.output()).toEqual({ code: 0, how: 'exit', error: null });
      expect(run.output().trim()).toMatch(/^\d+\.\d+\.\d+$/);
    }, 90_000);
  },
);
