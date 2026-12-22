import { describe, expect, it } from 'vitest';
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import {
  openOn,
  pressed,
  type RingHold,
  ringOf,
  ringOpenChange,
  rowPlace,
  toolRow,
  toolUsage,
  underName,
} from './switch';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const tool = (id: string, patch: Partial<ProviderStatus> = {}): ProviderStatus => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  state: 'ready',
  reason: null,
  version: '1.0.0',
  path: null,
  account: null,
  capabilities: ['limits'],
  missing: {},
  ...patch,
});

const figure = (providerId: string, used: readonly number[]): ProviderLimits => ({
  providerId,
  account: null,
  state: 'ok',
  windows: used.map((usedPercent, at) => ({
    id: `w${at}`,
    label: `w${at}`,
    usedPercent,
    resetsAt: NOW + HOUR,
    durationMs: 5 * HOUR,
  })),
  updatedAt: NOW,
  unavailable: null,
});

const nothing = (providerId: string, line: string): ProviderLimits => ({
  providerId,
  account: null,
  state: 'unknown',
  windows: [],
  updatedAt: null,
  unavailable: line,
});

const unread = (providerId: string, error: string | null = null): ProviderLimits => ({
  providerId,
  account: null,
  state: 'unknown',
  windows: [],
  updatedAt: null,
  unavailable: null,
  error,
});

const TOOLS = [
  tool('claude'),
  tool('codex'),
  tool('grok', { state: 'signedOut', reason: 'Grok is signed out', capabilities: [] }),
  tool('cursor', { capabilities: [] }),
  tool('antigravity'),
];
const LIMITS = [
  figure('claude', [30, 12]),
  figure('codex', [70]),
  nothing('grok', 'Grok does not report its usage'),
  nothing('cursor', 'Cursor shows its usage only inside Cursor'),
  unread('antigravity'),
];

describe('the tool the popover opens on', () => {
  it('is the tool of the chat it is in, whatever the others hold', () => {
    expect(openOn('claude', TOOLS, LIMITS)).toBe('claude');
    // Even a tool with no figure, or one that is not ready: the ring is the door to the others.
    expect(openOn('cursor', TOOLS, LIMITS)).toBe('cursor');
    expect(openOn('grok', TOOLS, LIMITS)).toBe('grok');
  });

  it('is the most constrained tool when the place has none, or names one the app does not know', () => {
    expect(openOn(null, TOOLS, LIMITS)).toBe('codex');
    expect(openOn(undefined, TOOLS, LIMITS)).toBe('codex');
    expect(openOn('gone', TOOLS, LIMITS)).toBe('codex');
  });

  it('is nothing when no tool reports a figure and the place names none', () => {
    expect(openOn(null, TOOLS, [nothing('cursor', 'x')])).toBeNull();
    expect(openOn(null, TOOLS, undefined)).toBeNull();
  });
});

describe('the row of tools', () => {
  it('is the tools with something to show, in the order the selector lists them', () => {
    // Grok is signed out and Cursor reports nothing: neither is in the row.
    expect(toolRow(TOOLS, LIMITS).map((entry) => entry.id)).toEqual([
      'claude',
      'codex',
      'antigravity',
    ]);
  });

  it('is not drawn for one tool with something, or none: there is nothing to choose', () => {
    expect(toolRow([tool('claude')], [figure('claude', [1])])).toEqual([]);
    expect(
      toolRow(TOOLS, [figure('claude', [1]), nothing('codex', 'x'), nothing('antigravity', 'x')]),
    ).toEqual([]);
    expect(toolRow([], [])).toEqual([]);
  });
});

describe('where the row of marks stands', () => {
  it('is the foot of a box that hangs above its ring: the edge that stays when the height changes', () => {
    // The box grows and shrinks at its top; a row there would leave the pointer outside it.
    expect(rowPlace('top')).toEqual({ edge: 'bottom', tip: 'bottom' });
  });

  it('is the top of a box that hangs below its ring', () => {
    expect(rowPlace('bottom')).toEqual({ edge: 'top', tip: 'top' });
  });

  it('opens a mark’s name away from the box, never over the usage being read', () => {
    for (const side of ['top', 'bottom']) {
      const place = rowPlace(side);
      expect(place.tip).toBe(place.edge);
    }
  });
});

describe('what one tool reads as', () => {
  it('a tool with a figure shows its windows', () => {
    const read = toolUsage('codex', TOOLS, LIMITS);
    expect(read.kind).toBe('figure');
    expect(read.kind === 'figure' && read.limits.windows.map((w) => w.usedPercent)).toEqual([70]);
  });

  it('a tool that reports nothing has nothing to show, never a bar at zero', () => {
    expect(toolUsage('cursor', TOOLS, LIMITS)).toEqual({ kind: 'nothing' });
    // Known not to report before the host has said anything about usage: nothing, not "reading".
    expect(toolUsage('cursor', TOOLS, undefined)).toEqual({ kind: 'nothing' });
  });

  it('a tool that is not ready has nothing to show either: the composer says why', () => {
    expect(toolUsage('grok', TOOLS, LIMITS)).toEqual({ kind: 'nothing' });
    const missing = [tool('opencode', { state: 'notInstalled', capabilities: [] })];
    expect(toolUsage('opencode', missing, [nothing('opencode', 'x')])).toEqual({
      kind: 'nothing',
    });
    // Signed out, with its last figure still held: not shown either.
    const out = [tool('codex', { state: 'signedOut', reason: 'Codex is signed out' })];
    expect(toolUsage('codex', out, LIMITS)).toEqual({ kind: 'nothing' });
  });

  it('a tool that reports but has no figure yet is being read, or says why it was not', () => {
    expect(toolUsage('claude', TOOLS, [unread('claude')])).toEqual({
      kind: 'reading',
      failed: null,
    });
    expect(
      toolUsage('claude', TOOLS, [unread('claude', 'The tool did not answer in time')]),
    ).toEqual({ kind: 'reading', failed: 'The tool did not answer in time' });
    // Nothing received from the host yet.
    expect(toolUsage('claude', TOOLS, undefined)).toEqual({ kind: 'reading', failed: null });
  });
});

describe('the ring', () => {
  it('is filled to the fullest window of its own tool, not of every tool', () => {
    expect(ringOf('claude', TOOLS, LIMITS, 90)).toEqual({
      kind: 'figure',
      percent: 30,
      tone: 'neutral',
    });
    expect(ringOf('codex', TOOLS, [figure('codex', [95])], 90)).toEqual({
      kind: 'figure',
      percent: 95,
      tone: 'warn',
    });
    expect(ringOf('codex', TOOLS, [figure('codex', [100, 40])], 90)).toEqual({
      kind: 'figure',
      percent: 100,
      tone: 'bad',
    });
  });

  it('says its tool is being read when it reports but has no figure yet, and another has one', () => {
    expect(ringOf('antigravity', TOOLS, LIMITS, 90)).toEqual({ kind: 'reading' });
    expect(ringOf('claude', TOOLS, [unread('claude'), figure('codex', [10])], 90)).toEqual({
      kind: 'reading',
    });
  });

  it('is not there in a conversation of a tool with nothing to show, whatever the others hold', () => {
    expect(ringOf('cursor', TOOLS, LIMITS, 90)).toBeNull();
    expect(ringOf('grok', TOOLS, LIMITS, 90)).toBeNull();
  });

  it('is not there when no tool reports a figure', () => {
    expect(ringOf('claude', TOOLS, [nothing('cursor', 'x'), unread('claude')], 90)).toBeNull();
    expect(ringOf(null, TOOLS, LIMITS, 90)).toBeNull();
    expect(ringOf('claude', TOOLS, undefined, 90)).toBeNull();
  });

  it('of a tool with several accounts speaks for the one in use, also while its figure is not known', () => {
    // The account in use is an added one, not read yet: no tool has a figure, the ring is there.
    const added = [unread('codex')];
    expect(ringOf('codex', TOOLS, added, 90)).toBeNull();
    expect(ringOf('codex', TOOLS, added, 90, true)).toEqual({ kind: 'reading' });
    // An added account the tool cannot read either: its popover says so, its ring is there.
    expect(ringOf('codex', TOOLS, [nothing('codex', 'x')], 90, true)).toEqual({ kind: 'reading' });
    expect(ringOf('codex', TOOLS, [figure('codex', [2])], 90, true)).toEqual({
      kind: 'figure',
      percent: 2,
      tone: 'neutral',
    });
    // A tool that reports no usage, or is not ready, still has no ring.
    expect(ringOf('cursor', TOOLS, added, 90, true)).toBeNull();
    expect(ringOf('grok', TOOLS, added, 90, true)).toBeNull();
  });
});

describe('the ring’s popover', () => {
  const change = (reason: string) => {
    let canceled = false;
    return {
      reason,
      cancel: () => {
        canceled = true;
      },
      get canceled() {
        return canceled;
      },
    };
  };

  it('refuses a press outright, so a click on the ring never leaves its hover dead', () => {
    const seen: string[] = [];
    let hold: RingHold = 'free';
    let open = false;
    const answer = (next: boolean, asked: ReturnType<typeof change>): void =>
      ringOpenChange(
        open,
        () => {
          open = true;
          seen.push('show');
        },
        () => {
          open = false;
          seen.push('hide');
        },
        () => hold,
      )(next, asked);
    // The press is the ring's own: the popover must not count it as the way it opened, or the
    // next hover is taken for a click and never opens it.
    for (const next of [true, false]) {
      const press = change('trigger-press');
      answer(next, press);
      expect(press.canceled).toBe(true);
    }
    expect(seen).toEqual([]);

    const hover = change('trigger-hover');
    answer(true, hover);
    expect(hover.canceled).toBe(false);
    answer(false, change('trigger-hover'));
    expect(seen).toEqual(['show', 'hide']);

    // A pointer that changes nothing is not let through either: the next opening is not its own.
    for (const now of [true, false]) {
      open = now;
      const same = change('trigger-hover');
      answer(now, same);
      expect(same.canceled).toBe(true);
    }
    expect(seen).toEqual(['show', 'hide']);

    // Pressed, it stays while the pointer goes elsewhere; Escape and a press outside close it.
    open = true;
    hold = pressed(true, 'free');
    expect(hold).toBe('open');
    const away = change('trigger-hover');
    answer(false, away);
    expect(away.canceled).toBe(true);
    answer(false, change('escape-key'));
    expect(seen).toEqual(['show', 'hide', 'hide']);

    // Pressed again, it closes, and the pointer that is still on the ring does not open it back.
    hold = pressed(true, 'open');
    expect(hold).toBe('shut');
    const still = change('trigger-hover');
    answer(true, still);
    expect(still.canceled).toBe(true);
    // Closed, a press opens it to stay.
    expect(pressed(false, 'free')).toBe('open');
    expect(pressed(false, 'shut')).toBe('open');
  });
});

describe('a tool being read, under its name', () => {
  it('says the rest of its line once, not its name again', () => {
    expect(underName('Claude did not answer in time', 'Claude')).toBe('Did not answer in time');
    expect(underName('Claude no respondió a tiempo', 'Claude')).toBe('No respondió a tiempo');
    // "Grok is signed out" under Grok: Signed out.
    expect(underName('Grok is signed out', 'Grok')).toBe('Signed out');
    expect(underName('Grok is not signed in. Run grok login.', 'Grok')).toBe(
      'Not signed in. Run grok login.',
    );
  });

  it('keeps a line that does not start with the name as it is', () => {
    expect(underName('Not installed', 'Grok')).toBe('Not installed');
    // A name that only begins another word is not the name.
    expect(underName('Grokker is a word', 'Grok')).toBe('Grokker is a word');
    expect(underName('Grok', 'Grok')).toBe('Grok');
  });
});
