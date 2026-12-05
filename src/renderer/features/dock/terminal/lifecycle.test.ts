import { describe, expect, it } from 'vitest';
import type { TerminalInfo } from '../../../../shared/terminal';
import {
  commandLabel,
  failed,
  fenced,
  focusedSession,
  folderLabel,
  isBusy,
  isStarted,
  paneClosed,
  paneFocused,
  paneSize,
  placeSession,
  readState,
  resized,
  restarted,
  runningCommands,
  sameState,
  sessionsGone,
  splitAdded,
  started,
  startProblem,
  tabMark,
  toPatch,
  toState,
  withShell,
} from './lifecycle';
import { lostWords, terminalTabStrings } from './strings';

function session(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id,
    title: 'PowerShell',
    shellId: 'pwsh',
    kind: 'shell',
    task: null,
    owner: 't1',
    cwd: 'C:\\repo',
    currentCwd: 'C:\\repo',
    pid: 4000,
    cols: 80,
    rows: 24,
    status: 'running',
    exitCode: null,
    integration: true,
    command: null,
    lastCommand: null,
    urls: [],
    createdAt: 1,
    ...over,
  };
}

const running = (text: string | null) => ({ text, startedAt: 10 });
const finished = (exitCode: number | null) => ({
  text: 'pnpm test',
  exitCode,
  startedAt: 10,
  endedAt: 20,
});
const empty = readState({});

describe('terminal tab lifecycle', () => {
  it('a tab that only came back from storage holds no shell and starts none', () => {
    expect(empty).toEqual({ sessions: [], split: null, focused: 0, shellId: null, ratio: 0.5 });
    expect(isStarted(empty)).toBe(false);
    expect(focusedSession(empty)).toBeNull();
    // Nothing worth keeping is written back.
    expect(toState(empty)).toEqual({ sessions: [] });
  });

  it('starts, splits once, moves the caret, and closes one pane at a time', () => {
    const one = started(withShell(empty, 'cmd'), 's1');
    expect(one).toMatchObject({ sessions: ['s1'], split: null, focused: 0, shellId: 'cmd' });

    const two = splitAdded(one, 's2', 'column');
    expect(two).toMatchObject({ sessions: ['s1', 's2'], split: 'column', focused: 1 });
    expect(focusedSession(two)).toBe('s2');
    // One level only: a third pane is refused, and so is the same session twice.
    expect(splitAdded(two, 's3', 'row')).toBe(two);
    expect(splitAdded(one, 's1', 'row')).toBe(one);
    // Splitting a tab that has no shell just starts it.
    expect(splitAdded(empty, 's1', 'row')).toMatchObject({ sessions: ['s1'], split: null });

    const back = paneFocused(two, 0);
    expect(focusedSession(back)).toBe('s1');
    expect(paneFocused(back, 0)).toBe(back);
    expect(paneFocused(one, 1)).toBe(one);

    expect(paneClosed(two, 0)).toMatchObject({ sessions: ['s2'], split: null, focused: 0 });
    expect(paneClosed(two, 1)).toMatchObject({ sessions: ['s1'], split: null, focused: 0 });
    expect(paneClosed(two, 2)).toBe(two);
    const none = paneClosed(one, 0);
    expect(isStarted(none)).toBe(false);
    // The shell it was started with is still the tab's shell.
    expect(none.shellId).toBe('cmd');
  });

  it('survives the trip through storage, and reads anything else as not started', () => {
    const two = resized(splitAdded(started(withShell(empty, 'gitbash'), 's1'), 's2', 'row'), 0.3);
    const stored = JSON.parse(JSON.stringify(toPatch(two))) as Record<string, unknown>;
    expect(sameState(readState(stored), two)).toBe(true);
    expect(stored).toEqual({
      sessions: ['s1', 's2'],
      split: 'row',
      focused: 1,
      shellId: 'gitbash',
      ratio: 0.3,
    });
    // What says nothing is removed from what the tab system keeps.
    expect(toPatch(started(empty, 's1'))).toEqual({
      sessions: ['s1'],
      split: undefined,
      focused: undefined,
      shellId: undefined,
      ratio: undefined,
    });

    expect(readState({ sessions: 'x', split: 'row', focused: 1, ratio: 'wide' })).toEqual(empty);
    expect(readState({ sessions: ['a', 'a', '', 7, 'b', 'c'] }).sessions).toEqual(['a', 'b']);
    // Two sessions always have a direction; one never does.
    expect(readState({ sessions: ['a', 'b'] }).split).toBe('row');
    expect(readState({ sessions: ['a'], split: 'column', focused: 1 })).toMatchObject({
      split: null,
      focused: 0,
    });
    expect(readState({ ratio: 4 }).ratio).toBe(0.85);
    expect(resized(empty, 0.01).ratio).toBe(0.15);
    expect(resized(two, 0.3)).toBe(two);
  });

  it('lets go of sessions the host no longer has, and starts nothing in their place', () => {
    const two = splitAdded(started(empty, 's1'), 's2', 'row');
    const alive = (ids: string[]) => (id: string) => ids.includes(id);
    expect(sessionsGone(two, alive(['s1', 's2']))).toBe(two);
    expect(sessionsGone(two, alive(['s2']))).toMatchObject({
      sessions: ['s2'],
      split: null,
      focused: 0,
    });
    // The host restarted: every shell went with it.
    const none = sessionsGone(two, alive([]));
    expect(isStarted(none)).toBe(false);
    expect(focusedSession(none)).toBeNull();
  });

  it('puts a restarted shell in the pane of the one that exited', () => {
    const two = splitAdded(started(empty, 's1'), 's2', 'column');
    expect(restarted(two, 's1', 's9')).toMatchObject({
      sessions: ['s9', 's2'],
      split: 'column',
      focused: 1,
    });
    expect(restarted(two, 'gone', 's9')).toBe(two);
    expect(restarted(two, 's1', 's2')).toBe(two);
  });

  it('sends a session someone asked to see to the tab that shows it', () => {
    const tabs = [
      { id: 'terminal', state: toState(splitAdded(started(empty, 's1'), 's2', 'row')) },
      { id: 'terminal:2', state: {} },
    ];
    expect(placeSession('s1', tabs)).toMatchObject({
      tabId: 'terminal',
      remember: { sessions: ['s1', 's2'], focused: undefined },
    });
    expect(placeSession('s2', tabs)).toMatchObject({ tabId: 'terminal', remember: { focused: 1 } });
    // Not shown anywhere: a tab that is not started takes it, else a new tab does.
    expect(placeSession('s7', tabs)).toMatchObject({
      tabId: 'terminal:2',
      remember: { sessions: ['s7'] },
    });
    expect(placeSession('s7', tabs.slice(0, 1))).toEqual({ state: { sessions: ['s7'] } });
  });

  it('sizes two panes by share, inside what the handle allows', () => {
    expect(paneSize(0.5, 600, 120)).toEqual({ value: 300, min: 120, max: 480 });
    expect(paneSize(0.1, 600, 120).value).toBe(120);
    expect(paneSize(0.9, 600, 120).value).toBe(480);
    // A panel too small for two smallest panes still splits in halves.
    expect(paneSize(0.5, 200, 120)).toEqual({ value: 100, min: 100, max: 100 });
    expect(paneSize(0.5, 0, 120)).toEqual({ value: 0, min: 0, max: 0 });
  });
});

describe('closing a terminal', () => {
  it('asks only when a command would be stopped, and names it', () => {
    const idle = session('s1', { lastCommand: finished(0) });
    const dev = session('s2', { command: running('npm run dev') });
    expect(runningCommands([idle])).toEqual([]);
    expect(runningCommands([idle, dev])).toEqual([
      { sessionId: 's2', label: 'npm run dev', named: true },
    ]);
    // The shell could not tell what runs: the label is the terminal's name, and the words say so.
    const unknown = session('s4', { title: 'PowerShell', command: { text: null, startedAt: 1 } });
    expect(runningCommands([unknown])).toEqual([
      { sessionId: 's4', label: 'PowerShell', named: false },
    ]);
    // A session the host does not know holds nothing; an exited shell runs nothing.
    expect(runningCommands([undefined])).toEqual([]);
    expect(
      runningCommands([session('s3', { status: 'exited', command: running('x'), exitCode: 1 })]),
    ).toEqual([]);

    const s = terminalTabStrings.en;
    expect(lostWords(s, ['npm run dev'])).toBe(
      '“npm run dev” is still running and will be stopped.',
    );
    expect(lostWords(s, ['npm run dev', 'pnpm test'])).toBe(
      '“npm run dev” and “pnpm test” are still running and will be stopped.',
    );
    expect(lostWords(terminalTabStrings.es, ['npm run dev'])).toContain('«npm run dev»');
    expect(lostWords(s, [])).toBe('');
    expect(lostWords(s, ['PowerShell'], false)).toBe(
      'A command is still running in “PowerShell” and will be stopped.',
    );
    expect(lostWords(s, ['PowerShell', 'npm run dev'], false)).toBe(
      'Two commands are still running and will be stopped.',
    );
  });

  it('counts a script from the moment it is started until it finishes', () => {
    const task = session('s1', { kind: 'task', task: 'dev', title: 'dev' });
    // Its command is typed at the first prompt: it already counts.
    expect(isBusy(task)).toBe(true);
    expect(commandLabel(task)).toBe('dev');
    expect(isBusy({ ...task, command: running('pnpm run dev') })).toBe(true);
    expect(commandLabel({ ...task, command: running('pnpm run dev') })).toBe('pnpm run dev');
    expect(isBusy({ ...task, lastCommand: finished(0) })).toBe(false);
    expect(isBusy({ ...task, status: 'exited', exitCode: 0 })).toBe(false);
    // A shell that does not say what it runs is named by its title.
    expect(commandLabel(session('s2', { command: running(null), title: 'Command Prompt' }))).toBe(
      'Command Prompt',
    );
    const long = commandLabel(
      session('s3', { command: running(`node  build.js ${'x'.repeat(200)}`) }),
    );
    expect(long).toHaveLength(80);
    expect(long.startsWith('node build.js x')).toBe(true);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('the tab in the strip', () => {
  it('shows what runs, then how the last command ended', () => {
    expect(tabMark([])).toBeNull();
    expect(tabMark([session('s1')])).toBeNull();
    expect(tabMark([session('s1', { command: running('pnpm test') })])).toBe('busy');
    expect(tabMark([session('s1', { lastCommand: finished(0) })])).toBeNull();
    expect(tabMark([session('s1', { lastCommand: finished(1) })])).toBe('bad');
    // Running wins over an earlier failure, in either pane.
    expect(
      tabMark([
        session('s1', { lastCommand: finished(2) }),
        session('s2', { command: running('npm run dev') }),
      ]),
    ).toBe('busy');
    // A shell without exit codes never reads as failed.
    expect(tabMark([session('s1', { lastCommand: finished(null) })])).toBeNull();
  });

  it('reads an exit with an error as bad, unless the person ended it', () => {
    const dead = session('s1', { status: 'exited', exitCode: 1, lastCommand: finished(0) });
    expect(tabMark([dead])).toBe('bad');
    expect(tabMark([dead], (id) => id === 's1')).toBeNull();
    expect(tabMark([session('s1', { status: 'exited', exitCode: 0 })])).toBeNull();
    expect(tabMark([session('s1', { status: 'exited', exitCode: null })])).toBeNull();
    // The last command of an exited shell no longer speaks: its exit does.
    expect(
      tabMark([session('s1', { status: 'exited', exitCode: 0, lastCommand: finished(1) })]),
    ).toBeNull();
  });

  it('does not call an interrupted program a failure', () => {
    expect(failed(1)).toBe(true);
    expect(failed(0)).toBe(false);
    expect(failed(null)).toBe(false);
    expect(failed(130)).toBe(false);
    expect(failed(3221225786)).toBe(false);
    expect(failed(-1073741510)).toBe(false);
    expect(tabMark([session('s1', { lastCommand: finished(-1073741510) })])).toBeNull();
  });

  it('names a folder relative to the thread folder', () => {
    expect(folderLabel('C:\\repo', 'C:\\repo')).toBe('repo');
    expect(folderLabel('c:/Repo/', 'C:\\repo')).toBe('repo');
    expect(folderLabel('C:\\repo\\src\\lib', 'C:\\repo')).toBe('src\\lib');
    expect(folderLabel('C:\\repo\\src\\', 'C:\\repo\\')).toBe('src');
    expect(folderLabel('C:/repo/packages/app', 'C:\\repo')).toBe('packages/app');
    // A sibling whose name only starts the same is not inside.
    expect(folderLabel('C:\\repo-old\\src', 'C:\\repo')).toBe('C:\\repo-old\\src');
    expect(folderLabel('D:\\elsewhere', 'C:\\repo')).toBe('D:\\elsewhere');
    expect(folderLabel(null, 'C:\\work\\repo')).toBe('repo');
    expect(folderLabel('/home/me/repo/src', '/home/me/repo')).toBe('src');
    expect(folderLabel(null, null)).toBe('');
  });
});

describe('to the message', () => {
  it('fences selected output and drops what a terminal pads it with', () => {
    expect(fenced('PS C:\\repo> pnpm test   \r\n  ok 12 tests\r\n\r\n')).toBe(
      '```\nPS C:\\repo> pnpm test\n  ok 12 tests\n```\n',
    );
    expect(fenced('   \r\n  \n')).toBe('');
    expect(fenced('')).toBe('');
    // A fence inside the selection gets a longer one around it.
    expect(fenced('```js\nx\n```')).toBe('````\n```js\nx\n```\n````\n');
  });
});

describe('a shell that does not start', () => {
  it('reads why from the host', () => {
    expect(startProblem('terminal.invalid_cwd')).toBe('folder');
    expect(startProblem('terminal.unknown_shell')).toBe('shell');
    expect(startProblem('terminal.no_shell')).toBe('noShell');
    expect(startProblem('terminal.too_many')).toBe('tooMany');
    expect(startProblem('terminal.spawn_failed')).toBe('spawn');
    expect(startProblem('timeout')).toBe('other');
    expect(startProblem(null)).toBe('other');
    for (const kind of ['folder', 'shell', 'noShell', 'tooMany', 'spawn', 'other'] as const) {
      expect(terminalTabStrings.en.problem(kind)).toMatch(/^The terminal could not start/);
      expect(terminalTabStrings.es.problem(kind)).toMatch(/^La terminal no pudo iniciarse/);
    }
  });
});
