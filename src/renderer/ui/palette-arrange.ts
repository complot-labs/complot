/**
 * The order of the palette's results. Pure, so it is tested on its own.
 *
 *   - Nothing typed: what the sources start with (what waits, the latest
 *     threads), then the recent commands (newest first), then every
 *     registered command that is not one of many of its kind, by its group, in the order the groups came, the
 *     groups of the feature in front (the section on screen) ahead of the rest.
 *   - Something typed: what matches among the recent commands first, then
 *     the sources placed before the commands (threads, projects, agents),
 *     then the commands by group, then the sources placed after (settings).
 *     Inside a section the best match comes first; a source gives its own
 *     answers best first.
 *
 * A command is listed once: in "Recent" when it is there, else where it is found first.
 */
import type { Language } from '../../shared/i18n';
import { rank } from './palette-match';
import { type PaletteCommand, type PaletteSource, wordsOf } from './palette-store';

export interface PaletteEntry {
  readonly command: PaletteCommand;
  readonly title: string;
  /** The heading it is listed under; empty for none. */
  readonly group: string;
  readonly keywords?: readonly string[];
  readonly recent: boolean;
}

export interface ArrangeInput {
  readonly commands: readonly PaletteCommand[];
  readonly sources: readonly PaletteSource[];
  /** Ids of the commands run last, newest first. */
  readonly recent: readonly string[];
  readonly query: string;
  readonly language: Language;
  /** The heading of the recent commands. */
  readonly recentLabel: string;
  /** How many recent commands show while nothing is typed; fewer under what the sources start with. */
  readonly recentShown?: number;
  /** The feature in front, as the first part of its commands' ids: its groups are listed first. */
  readonly front?: string;
}

const RECENT_SHOWN = 5;
const RECENT_UNDER = 3;

function entryOf(command: PaletteCommand, language: Language, recent = false): PaletteEntry {
  return {
    command,
    title: wordsOf(command.title, language),
    group: command.group === undefined ? '' : wordsOf(command.group, language),
    ...(command.keywords === undefined ? {} : { keywords: command.keywords }),
    recent,
  };
}

export function arrangePalette(input: ArrangeInput): PaletteEntry[] {
  const { language, query } = input;
  const typed = query.trim() !== '';
  const listed = input.commands.filter((command) => command.when === undefined || command.when());
  const byId = new Map(listed.map((command) => [command.id, command]));

  // The recent ones still exist: a registered command, or one a source can bring back.
  const recent: PaletteCommand[] = [];
  for (const id of input.recent) {
    const command =
      byId.get(id) ??
      input.sources.reduce<PaletteCommand | null>(
        (found, source) => found ?? source.recall?.(id, language) ?? null,
        null,
      );
    if (command !== null && command !== undefined) recent.push(command);
  }
  const recentIds = new Set(recent.map((command) => command.id));

  const asRecent = (entries: readonly PaletteEntry[]): PaletteEntry[] =>
    entries.map((entry) => ({ ...entry, group: input.recentLabel, recent: true }));

  const commandEntries = listed
    .filter((command) => !recentIds.has(command.id))
    .map((command) => entryOf(command, language));
  const prefix = input.front === undefined ? null : `${input.front}.`;
  const ahead = new Set(
    commandEntries
      .filter((entry) => prefix !== null && entry.command.id.startsWith(prefix))
      .map((entry) => entry.group),
  );
  const came = [...new Set(commandEntries.map((entry) => entry.group))];
  const groups = [
    ...came.filter((group) => ahead.has(group)),
    ...came.filter((group) => !ahead.has(group)),
  ];
  const rankedCommands = rank(commandEntries, query);
  const byGroup = groups.flatMap((group) =>
    rankedCommands.filter((entry) => entry.group === group),
  );

  if (!typed) {
    const start = new Map(
      input.sources
        .flatMap((source) => source.start?.(language) ?? [])
        .map((command) => [command.id, command]),
    );
    const shown = input.recentShown ?? (start.size > 0 ? RECENT_UNDER : RECENT_SHOWN);
    return [
      ...[...start.values()].map((command) => entryOf(command, language)),
      ...asRecent(
        recent
          .filter((command) => !start.has(command.id))
          .slice(0, shown)
          .map((c) => entryOf(c, language)),
      ),
      ...byGroup.filter((entry) => entry.command.typed !== true),
    ];
  }

  const found = (placement: 'before' | 'after'): PaletteEntry[] =>
    input.sources
      .filter((source) => (source.placement ?? 'after') === placement)
      .flatMap((source) => source.find(query, language))
      .filter((command) => !recentIds.has(command.id))
      .map((command) => entryOf(command, language));

  const once = new Set<string>();
  return [
    ...asRecent(
      rank(
        recent.map((command) => entryOf(command, language)),
        query,
      ),
    ),
    ...found('before'),
    ...byGroup,
    ...found('after'),
  ].filter(({ command }) => !once.has(command.id) && once.add(command.id) !== undefined);
}
