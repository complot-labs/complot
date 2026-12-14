import { describe, expect, it } from 'vitest';
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { openOn, ringOf, toolRow, toolUsage, underName } from './switch';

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
];
const LIMITS = [
  figure('claude', [30, 12]),
  figure('codex', [70]),
  nothing('grok', 'Grok does not report its usage'),
  nothing('cursor', 'Cursor does not report its usage. See it in Cursor.'),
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
  it('is every tool in the order the selector lists them, ready or not', () => {
    expect(toolRow(TOOLS).map((entry) => entry.id)).toEqual(['claude', 'codex', 'grok', 'cursor']);
  });

  it('is not drawn for one tool: there is nothing to choose', () => {
    expect(toolRow([tool('claude')])).toEqual([]);
    expect(toolRow([])).toEqual([]);
  });
});

describe('what one tool reads as', () => {
  it('a tool with a figure shows its windows', () => {
    const read = toolUsage('codex', TOOLS, LIMITS);
    expect(read.kind).toBe('figure');
    expect(read.kind === 'figure' && read.limits.windows.map((w) => w.usedPercent)).toEqual([70]);
  });

  it('a tool that reports nothing says its own line, never a bar at zero', () => {
    expect(toolUsage('cursor', TOOLS, LIMITS)).toEqual({
      kind: 'none',
      line: 'Cursor does not report its usage. See it in Cursor.',
    });
  });

  it('a tool that is not ready reads as the selector reads it, before anything about usage', () => {
    expect(toolUsage('grok', TOOLS, LIMITS)).toEqual({ kind: 'notReady' });
    const missing = [tool('opencode', { state: 'notInstalled', capabilities: [] })];
    expect(toolUsage('opencode', missing, [nothing('opencode', 'x')])).toEqual({
      kind: 'notReady',
    });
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
    expect(ringOf('claude', LIMITS, 90)).toEqual({ kind: 'figure', percent: 30, tone: 'neutral' });
    expect(ringOf('codex', [figure('codex', [95])], 90)).toEqual({
      kind: 'figure',
      percent: 95,
      tone: 'warn',
    });
    expect(ringOf('codex', [figure('codex', [100, 40])], 90)).toEqual({
      kind: 'figure',
      percent: 100,
      tone: 'bad',
    });
  });

  it('says "no figure" when its tool has none but another tool reports one', () => {
    expect(ringOf('cursor', LIMITS, 90)).toEqual({ kind: 'none' });
    expect(ringOf('grok', LIMITS, 90)).toEqual({ kind: 'none' });
    expect(ringOf('claude', [unread('claude'), figure('codex', [10])], 90)).toEqual({
      kind: 'none',
    });
  });

  it('is not there when no tool reports a figure', () => {
    expect(ringOf('cursor', [nothing('cursor', 'x'), unread('claude')], 90)).toBeNull();
    expect(ringOf(null, LIMITS, 90)).toBeNull();
    expect(ringOf('claude', undefined, 90)).toBeNull();
  });
});

describe('a tool with no figure, under its name', () => {
  it('says the rest of its line once, not its name again', () => {
    expect(underName('Cursor does not report its usage. See it in Cursor.', 'Cursor')).toBe(
      'Does not report its usage. See it in Cursor.',
    );
    expect(underName('Cursor no informa de su uso. Se puede ver en Cursor.', 'Cursor')).toBe(
      'No informa de su uso. Se puede ver en Cursor.',
    );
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
