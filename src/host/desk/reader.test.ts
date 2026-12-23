import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskToolId } from '../../shared/desk';
import { parseStatus } from '../terminal/reports';
import { Reader, type ReadState } from './reader';
import { cleanName, cursorScreen, TOOL_SPECS } from './tools';

/**
 * Each tool's own words, recorded in a terminal on 2026-12-22 with a stand-in for its model: a plain
 * message, a command that needs approval, a question where it asks one, a new conversation, the way
 * out. Codex's titles and reports come from two runs of the same steps.
 */
interface Recording {
  readonly folder: string;
  readonly steps: readonly (readonly [number, 'title' | 'status' | 'mark' | 'exit', string])[];
}

const recording = (tool: string): Recording =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', `${tool}.json`), 'utf8')) as Recording;

interface Heard {
  readonly states: ReadState[];
  readonly names: (string | null)[];
  readonly calls: string[];
}

beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());

function listen(tool: DeskToolId | null, folder: string, name: string | null = null) {
  const heard: Heard = { states: [], names: [], calls: [] };
  const spec = tool === null ? null : TOOL_SPECS[tool];
  const reader = new Reader(spec, `C:\\work\\${folder}`, name, {
    changed: (reading) => {
      if (heard.states.at(-1) !== reading.state) heard.states.push(reading.state);
      if (heard.names.at(-1) !== reading.name) heard.names.push(reading.name);
    },
    began: () => heard.calls.push('began'),
    ended: (how) => heard.calls.push(how),
    asks: (words) => heard.calls.push(`asks${words === null ? '' : `: ${words}`}`),
    nameless: () => heard.calls.push('nameless'),
    renamed: (next) => heard.calls.push(`renamed: ${next}`),
    part: () => undefined,
  });
  return { reader, heard };
}

/** Plays a recording as it went, the person's Enter included; `without` leaves a source out. */
function play(tool: DeskToolId, without: 'status' | 'title' | null = null): Heard {
  const { folder, steps } = recording(tool);
  const { reader, heard } = listen(tool, folder);
  let now = 0;
  for (const [at, kind, text] of steps) {
    vi.advanceTimersByTime(Math.max(0, at - now));
    now = Math.max(now, at);
    if (kind === without) continue;
    if (kind === 'title') reader.title(text);
    else if (kind === 'status') {
      const status = parseStatus(text);
      if (status !== null && status !== 'query') reader.status(status);
    } else if (kind === 'mark' && !/ctrl|exit/.test(text)) reader.entered();
    else if (kind === 'exit') reader.stop();
  }
  return heard;
}

describe('what a tool says it is doing', () => {
  it('Claude Code: works, asks, and ends each turn once', () => {
    const { states, names, calls } = play('claude');
    expect(states).toEqual(
      ['idle', 'working', 'idle', 'working', 'needs', 'working', 'idle'].concat([
        'working',
        'needs',
        'working',
        'idle',
      ]),
    );
    expect(calls).toEqual([
      'began',
      'done',
      'began',
      'asks: approve Bash: echo hi > made.txt',
      'done',
      'began',
      'asks: answer: Which color? (Red · Blue)',
      'done',
    ]);
    expect(names).toEqual([null, 'Stub session name']);
  });

  it('Codex: the same, and a conversation left has no name any more', () => {
    const { states, names, calls } = play('codex');
    expect(states).toEqual([
      'idle',
      'working',
      'idle',
      'working',
      'needs',
      'working',
      'idle',
      'working',
      'idle',
    ]);
    expect(calls).toEqual(['began', 'done', 'began', 'asks', 'done', 'nameless', 'began', 'done']);
    expect(names).toEqual([
      null,
      'what is two plus two',
      'Stub thread name',
      null,
      'second one here',
      'Stub thread name',
    ]);
  });

  it('Codex by its title alone, where its reports did not come through', () => {
    const { states, calls } = play('codex', 'status');
    expect(states).toEqual([
      'idle',
      'working',
      'idle',
      'working',
      'needs',
      'working',
      'idle',
      'working',
      'idle',
    ]);
    // The sign of its start is no turn: the person had sent nothing.
    expect(calls).toEqual(['began', 'done', 'began', 'asks', 'done', 'nameless', 'began', 'done']);
  });

  it('OpenCode: it never says a turn is done, only that it stopped', () => {
    const { states, names, calls } = play('opencode');
    expect(states.filter((state) => state === 'needs')).toHaveLength(2);
    expect(calls).toEqual([
      'began',
      'done',
      'began',
      'asks: Permission needs input',
      'done',
      'began',
      'asks: Input needs response',
      'done',
      'nameless',
      'began',
      'done',
    ]);
    expect(names).toEqual([null, 'Stub session name', null, 'Stub session name']);
  });

  it('Grok: all of it from its title', () => {
    const { states, names, calls } = play('grok');
    expect(states.filter((state) => state === 'needs')).toHaveLength(2);
    expect(calls).toEqual([
      'began',
      'done',
      'began',
      'asks',
      'done',
      'began',
      'asks',
      'done',
      'nameless',
      'began',
      'done',
    ]);
    expect(names).toEqual([
      null,
      'what is two plus two',
      'Stub session name',
      null,
      'second one here',
    ]);
  });

  it('Antigravity: its questions at the start call nobody', () => {
    const { states, names, calls } = play('antigravity');
    expect(states.slice(0, 2)).toEqual(['needs', 'idle']);
    expect(calls).toEqual([
      'began',
      'done',
      'began',
      'done',
      'began',
      'done',
      'nameless',
      'began',
      'done',
    ]);
    expect(names).toEqual([null, 'Stub session name', null, 'Stub session name']);
  });
});

describe('what is not said', () => {
  it('a question answered within a moment never shows', () => {
    const { reader, heard } = listen('claude', 'a');
    reader.entered();
    const say = (text: string) => reader.status(parseStatus(text) as never);
    say('state=working');
    say('state=blocked:kind=permission');
    vi.advanceTimersByTime(300);
    say('state=working');
    vi.advanceTimersByTime(5000);
    expect(heard.states).toEqual(['working']);
    expect(heard.calls).toEqual(['began']);
  });

  it('a turn the person stopped is no end, for a tool that says its ends', () => {
    const { reader, heard } = listen('codex', 'a');
    reader.entered();
    reader.status(parseStatus('state=working') as never);
    vi.advanceTimersByTime(4000);
    reader.status(parseStatus('state=idle') as never);
    vi.advanceTimersByTime(4000);
    expect(heard.states).toEqual(['working', 'idle']);
    expect(heard.calls).toEqual(['began']);
  });

  it('a tool that says nothing is idle after its start, and calls nobody', () => {
    const { reader, heard } = listen('pi', 'a');
    vi.advanceTimersByTime(10_000);
    expect(reader.reading.state).toBe('starting');
    reader.up();
    vi.advanceTimersByTime(4000);
    expect(reader.reading.state).toBe('idle');
    expect(heard.calls).toEqual([]);
  });

  it('a name kept from before is not left when the title has none', () => {
    const { reader, heard } = listen('codex', 'codex-a', 'Fix the sidebar');
    reader.title('codex-a');
    vi.advanceTimersByTime(60_000);
    reader.title('⠋ codex-a');
    reader.title('codex-a');
    vi.advanceTimersByTime(60_000);
    expect(heard.calls).not.toContain('nameless');
    expect(reader.reading.name).toBe('Fix the sidebar');
  });

  it('a shell works while a command runs, and a tool in it speaks for itself', () => {
    const { reader, heard } = listen(null, 'a');
    // One that is over at once never shows, and the sign of one that was stopped goes at once.
    reader.command(true);
    vi.advanceTimersByTime(200);
    reader.command(false);
    vi.advanceTimersByTime(2000);
    expect(heard.states).toEqual([]);
    reader.command(true);
    vi.advanceTimersByTime(300);
    reader.status(parseStatus('state=idle') as never);
    reader.status(parseStatus('state=working') as never);
    reader.status(parseStatus('state=clear') as never);
    reader.command(true);
    vi.advanceTimersByTime(300);
    reader.command(false);
    expect(heard.states).toEqual(['working', 'idle', 'working', 'idle', 'working', 'idle']);
    expect(heard.calls).toEqual([]);
  });
});

describe('titles', () => {
  const read = (tool: DeskToolId, raw: string, folder = 'C:\\work\\shop') =>
    TOOL_SPECS[tool].title(raw, folder);

  it('are the name of the conversation, without glyphs, states or folders', () => {
    expect(read('claude', '◐ Fix the sidebar')).toEqual({
      name: 'Fix the sidebar',
      state: 'working',
    });
    expect(read('claude', '✳ Claude Code')).toEqual({ name: null, state: 'idle' });
    expect(read('codex', '⠏ a | b | shop')).toEqual({ name: 'a | b', state: 'working' });
    expect(read('codex', 'shop')).toEqual({ name: null, state: 'idle' });
    expect(read('opencode', 'OC | Fix it')).toEqual({ name: 'Fix it', state: null });
    expect(read('opencode', 'OC | New session - 2026-12-22T21:00:49.757Z').name).toBeNull();
    expect(read('grok', '| - Waiting for response… - Tidy - up - grok')).toEqual({
      name: 'Tidy - up',
      state: 'working',
    });
    expect(read('grok', '/ - Writes a - b… - Tidy up - grok').name).toBe('Tidy up');
    expect(read('grok', '⠴ - Thinking - Tidy up - grok')).toEqual({
      name: 'Tidy up',
      state: 'working',
    });
    expect(read('grok', '! Action required - - - Writes a file… - Tidy up - grok')).toEqual({
      name: 'Tidy up',
      state: 'needs',
    });
    expect(read('cursor', 'Tidy up - ⏳ Working ..·')).toEqual({
      name: 'Tidy up',
      state: 'working',
    });
    expect(read('cursor', 'Cursor Agent - 🔐 Waiting for confirmation')).toEqual({
      name: null,
      state: 'needs',
    });
    expect(read('cursor', 'Tidy up')).toEqual({ name: 'Tidy up', state: null });
    expect(read('pi', 'π - Tidy - up - shop').name).toBe('Tidy - up');
    expect(read('pi', 'π - shop').name).toBeNull();
  });

  it('keep what the person wrote, and are never endless', () => {
    expect(cleanName('/init the (new) app', [])).toBe('/init the (new) app');
    expect(cleanName('x'.repeat(500), [])).toHaveLength(160);
  });

  it("Cursor's screen says a state only by its own words", () => {
    const box = ['> Add a follow-up        ctrl+c to stop'];
    expect(cursorScreen(['Ran ls', ...box])).toBe('working');
    expect(cursorScreen(['Run this command?', '→ Run (once) (y)', '  Skip (esc or n)'])).toBe(
      'needs',
    );
    expect(cursorScreen(['the word Skip (esc or n) in an answer', '→ Plan, search, build'])).toBe(
      'idle',
    );
    expect(cursorScreen(['', ''])).toBeNull();
  });
});
