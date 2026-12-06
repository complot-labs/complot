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

  it('puts things to open before the commands, and settings after', () => {
    expect(arrange('set')).toEqual([
      'Threads: Settings page polish',
      'App: Open Settings',
      'Settings: Theme',
    ]);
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
