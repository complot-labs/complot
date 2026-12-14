import { describe, expect, it } from 'vitest';
import { asksSomething, lastLine, percentIn, plainText, startLine } from './runner';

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
      ),
    ).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '""npm.cmd" install -g --prefix "D:\\my tools" x@latest"'],
      verbatim: true,
    });
  });

  it('refuses what cmd.exe cannot be handed safely', () => {
    expect(() => startLine({ file: 'a.cmd', args: ['100%'] }, 'cmd.exe')).toThrow();
    expect(() => startLine({ file: 'a.cmd', args: ['say "hi"'] }, 'cmd.exe')).toThrow();
  });
});
