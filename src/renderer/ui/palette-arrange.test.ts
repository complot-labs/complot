import { describe, expect, it } from 'vitest';
import { arrangePalette } from './palette-arrange';
import type { PaletteCommand, PaletteSource } from './palette-store';

const command = (id: string, title: string, group = 'View'): PaletteCommand => ({
  id,
  title,
  group,
  run: () => undefined,
});

const commands = [
  command('shell.toggleSidebar', 'Toggle the sidebar'),
  command('shell.showCode', 'Show Code'),
  command('settings.open', 'Open Settings', 'App'),
];

const threads: readonly PaletteCommand[] = [
  command('thread:t1', 'Fix the login form', 'Threads'),
  command('thread:t2', 'Settings page polish', 'Threads'),
];

const sources: readonly PaletteSource[] = [
  {
    id: 'settings',
    find: (query) =>
      query.toLowerCase().includes('set') ? [command('setting:theme', 'Theme', 'Settings')] : [],
  },
  {
    id: 'threads',
    placement: 'before',
    find: (query) => threads.filter((entry) => String(entry.title).toLowerCase().includes(query)),
    recall: (id) => threads.find((entry) => entry.id === id) ?? null,
  },
];

const arrange = (query: string, recent: readonly string[] = []) =>
  arrangePalette({ commands, sources, recent, query, language: 'en', recentLabel: 'Recent' }).map(
    (entry) => `${entry.group}: ${entry.title}`,
  );

describe('the palette order', () => {
  it('lists the recent commands first while nothing is typed, each once', () => {
    expect(arrange('', ['settings.open', 'thread:t1', 'gone'])).toEqual([
      'Recent: Open Settings',
      'Recent: Fix the login form',
      'View: Toggle the sidebar',
      'View: Show Code',
    ]);
  });

  it('starts with what the sources put first, then a few recent ones, then the actions', () => {
    const now: PaletteSource = {
      id: 'now',
      find: () => [],
      start: () => [
        command('thread:t2', 'Settings page polish', 'Needs you'),
        command('thread:t3', 'Faster pictures', 'Latest'),
      ],
    };
    const many = { ...command('code.newThreadIn.p1', 'New thread in shop', 'Code'), typed: true };
    const list = (query: string, recent: readonly string[] = []) =>
      arrangePalette({
        commands: [...commands, many],
        sources: [...sources, now],
        recent,
        query,
        language: 'en',
        recentLabel: 'Recent',
      }).map((entry) => `${entry.group}: ${entry.title}`);
    // A thread that waits is said once, there; one of many of its kind waits to be typed.
    expect(list('', ['thread:t2', 'settings.open'])).toEqual([
      'Needs you: Settings page polish',
      'Latest: Faster pictures',
      'Recent: Open Settings',
      'View: Toggle the sidebar',
      'View: Show Code',
    ]);
    expect(list('shop')).toEqual(['Code: New thread in shop']);
  });

  it('puts things to open before the commands, and settings after', () => {
    expect(arrange('set')).toEqual([
      'Threads: Settings page polish',
      'App: Open Settings',
      'Settings: Theme',
    ]);
  });

  it('lists once what two sources find', () => {
    const pulls: PaletteSource = {
      id: 'pulls',
      placement: 'before',
      find: () => [command('thread:t1', 'Fix the login form', 'Pull requests')],
    };
    const found = arrangePalette({
      commands: [],
      sources: [...sources, pulls],
      recent: [],
      query: 'login',
      language: 'en',
      recentLabel: 'Recent',
    });
    expect(found.map((entry) => entry.group)).toEqual(['Threads']);
  });

  it('keeps a recent match on top when typing', () => {
    expect(arrange('set', ['settings.open'])).toEqual([
      'Recent: Open Settings',
      'Threads: Settings page polish',
      'Settings: Theme',
    ]);
  });

  it('lists the groups of the feature in front first', () => {
    const mixed = [
      command('agents.new', 'New agent', 'Agents'),
      command('code.newThread', 'New thread', 'Code'),
      command('shell.showCode', 'Show Code'),
      command('code.fork', 'Fork thread', 'This thread'),
    ];
    const order = (front?: string) =>
      arrangePalette({
        commands: mixed,
        sources: [],
        recent: [],
        query: '',
        language: 'en',
        recentLabel: 'Recent',
        ...(front === undefined ? {} : { front }),
      }).map((entry) => entry.title);
    expect(order()).toEqual(['New agent', 'New thread', 'Show Code', 'Fork thread']);
    expect(order('code')).toEqual(['New thread', 'Fork thread', 'New agent', 'Show Code']);
    expect(order('agents')).toEqual(['New agent', 'New thread', 'Show Code', 'Fork thread']);
  });

  it('hides a command whose rule says no', () => {
    const hidden = { ...command('shell.togglePanel', 'Toggle the panel'), when: () => false };
    const result = arrangePalette({
      commands: [...commands, hidden],
      sources: [],
      recent: ['shell.togglePanel'],
      query: '',
      language: 'en',
      recentLabel: 'Recent',
    });
    expect(result.map((entry) => entry.command.id)).not.toContain('shell.togglePanel');
  });
});
