import { describe, expect, it } from 'vitest';
import type { FileChange } from '../../../../shared/git';
import type { SessionControl } from '../../../../shared/sessions';
import type { TerminalInfo } from '../../../../shared/terminal';
import {
  addressLabel,
  fileLines,
  liveAddresses,
  modelLabel,
  terminalLabel,
  threadTerminals,
} from './model';

function file(change: Partial<FileChange>): FileChange {
  return {
    path: 'src/a.ts',
    oldPath: null,
    staged: null,
    unstaged: 'modified',
    stagedLines: null,
    unstagedLines: null,
    binary: false,
    ...change,
  } as FileChange;
}

function terminal(info: Partial<TerminalInfo>): TerminalInfo {
  return {
    id: 't1',
    title: 'PowerShell',
    shellId: 'pwsh',
    kind: 'shell',
    task: null,
    owner: 'thread-1',
    cwd: 'C:/p',
    currentCwd: null,
    pid: 1,
    cols: 80,
    rows: 24,
    status: 'running',
    exitCode: null,
    integration: true,
    command: null,
    lastCommand: null,
    urls: [],
    createdAt: 1,
    ...info,
  } as TerminalInfo;
}

describe('fileLines', () => {
  it('adds the staged and the unstaged lines', () => {
    expect(
      fileLines(
        file({
          stagedLines: { added: 3, removed: 1 },
          unstagedLines: { added: 2, removed: null },
        }),
      ),
    ).toEqual({ added: 5, removed: 1 });
  });

  it('counts nothing for a file without counts', () => {
    expect(fileLines(file({ binary: true }))).toEqual({ added: 0, removed: 0 });
  });
});

describe('modelLabel', () => {
  const control = (value: string): SessionControl =>
    ({
      id: 'model',
      role: 'model',
      label: 'Model',
      options: [
        {
          id: 'opus',
          label: 'Opus 4.5',
          hint: null,
          risk: 'none',
          group: null,
          unavailable: null,
        },
      ],
      value,
      defaultValue: 'opus',
      applies: 'nextTurn',
    }) as SessionControl;

  it('names the chosen model the way the tool does', () => {
    expect(modelLabel([control('opus')])).toBe('Opus 4.5');
  });

  it('says nothing for a value the tool does not list, or without a model control', () => {
    expect(modelLabel([control('gone')])).toBeNull();
    expect(modelLabel([])).toBeNull();
  });
});

describe('threadTerminals', () => {
  it('keeps the live shells the thread opened, oldest first', () => {
    const sessions = new Map(
      [
        terminal({ id: 'b', createdAt: 5 }),
        terminal({ id: 'a', createdAt: 2 }),
        terminal({ id: 'other', owner: 'thread-2' }),
        terminal({ id: 'gone', status: 'exited' }),
      ].map((info) => [info.id, info]),
    );
    expect(threadTerminals(sessions, 'thread-1').map((info) => info.id)).toEqual(['a', 'b']);
  });
});

describe('addressLabel', () => {
  it('drops the scheme and a bare slash, keeps a path', () => {
    expect(addressLabel('http://localhost:5173/')).toBe('localhost:5173');
    expect(addressLabel('http://127.0.0.1:3000/app/')).toBe('127.0.0.1:3000/app');
    expect(addressLabel('not an address')).toBeNull();
  });
});

describe('liveAddresses', () => {
  const command = { text: 'npm run dev', startedAt: 1 };

  it('lists the latest address of a shell while its command runs', () => {
    expect(
      liveAddresses([
        terminal({ id: 'a', command, urls: ['http://localhost:3000/', 'http://localhost:5173/'] }),
      ]),
    ).toEqual([{ sessionId: 'a', url: 'http://localhost:5173/', label: 'localhost:5173' }]);
  });

  it('drops an address once the command that printed it ended', () => {
    expect(liveAddresses([terminal({ urls: ['http://localhost:5173/'] })])).toEqual([]);
  });

  it('keeps it while a shell that does not report its commands lives', () => {
    expect(
      liveAddresses([terminal({ integration: false, urls: ['http://localhost:5173/'] })]),
    ).toHaveLength(1);
  });

  it('names one address once', () => {
    const urls = ['http://localhost:5173/'];
    expect(
      liveAddresses([terminal({ id: 'a', command, urls }), terminal({ id: 'b', command, urls })]),
    ).toHaveLength(1);
  });
});

describe('terminalLabel', () => {
  it('reads the command it runs, else its name', () => {
    expect(terminalLabel(terminal({ command: { text: ' npm test ', startedAt: 1 } }))).toBe(
      'npm test',
    );
    expect(terminalLabel(terminal({ command: { text: null, startedAt: 1 } }))).toBe('PowerShell');
    expect(terminalLabel(terminal({}))).toBe('PowerShell');
  });
});
