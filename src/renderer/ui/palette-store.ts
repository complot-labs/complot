import type { Language } from '../../shared/i18n';
import { createStore } from '../lib/store';
import type { ShortcutId } from '../registries/shortcuts';
import type { IconName } from './Icon';
import type { MarkedState } from './StateMark';

type Words = string | ((language: Language) => string);

/** One thing the palette can do. */
export interface PaletteCommand {
  /** `feature.action`, unique. */
  readonly id: string;
  /** What it does, as a short imperative: "Toggle the sidebar". */
  readonly title: Words;
  /** The heading it is listed under. */
  readonly group?: Words;
  readonly icon?: IconName;
  /** How what it opens stands, as the color of its icon. */
  readonly tone?: 'ok' | 'warn' | 'bad';
  /** The state of what it opens, drawn in the icon's place. */
  readonly mark?: MarkedState;
  /** One quiet word or two at the row's end that tell it from its likes: a thread's project. */
  readonly note?: string;
  /** The shortcut that does the same, shown as a keycap on the right. */
  readonly shortcut?: ShortcutId;
  readonly keys?: string;
  /** Other words a person might type for it. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
  /** Listed only while this returns true. */
  readonly when?: () => boolean;
  /** One of many of its kind (one per project, one per model): listed once something is typed. */
  readonly typed?: boolean;
}

/**
 * Something that answers what was typed with commands of its own, found in a
 * list too long to register one by one (every setting, every thread). Its
 * answers come best first, are listed after the registered commands, and only
 * while something is typed.
 */
export interface PaletteSource {
  readonly id: string;
  readonly find: (query: string, language: Language) => readonly PaletteCommand[];
  /** What it lists while nothing is typed, ahead of every command: what a person came to do. */
  readonly start?: (language: Language) => readonly PaletteCommand[];
  /**
   * `before` lists its answers ahead of the registered commands (things to
   * open: threads, projects, agents); `after`, the default, behind them.
   */
  readonly placement?: 'before' | 'after';
  /** One of its commands by id, for the recent list; `null` when it is gone. */
  readonly recall?: (id: string, language: Language) => PaletteCommand | null;
}

export interface PaletteState {
  readonly open: boolean;
  readonly commands: readonly PaletteCommand[];
  readonly sources: readonly PaletteSource[];
  /** Grows when a source has new answers for the same words. */
  readonly version: number;
}

const state = createStore<PaletteState>({ open: false, commands: [], sources: [], version: 0 });

/**
 * The command palette's registry and switch. A feature registers its commands
 * once (at module load, or in an effect and keeps the returned function to
 * take them back):
 *
 *   commandPalette.register({ id: 'git.fetch', title: lang => …, run });
 */
export const commandPalette = {
  /** Adds commands; a command with an id already present replaces it. Returns the undo. */
  register(...commands: readonly PaletteCommand[]): () => void {
    const ids = new Set(commands.map((command) => command.id));
    state.set((previous) => ({
      ...previous,
      commands: [...previous.commands.filter((command) => !ids.has(command.id)), ...commands],
    }));
    return () => {
      state.set((previous) => ({
        ...previous,
        commands: previous.commands.filter((command) => !commands.includes(command)),
      }));
    };
  },
  /** Adds a source; one with an id already present replaces it. Returns the undo. */
  addSource(source: PaletteSource): () => void {
    state.set((previous) => ({
      ...previous,
      sources: [...previous.sources.filter((other) => other.id !== source.id), source],
    }));
    return () => {
      state.set((previous) => ({
        ...previous,
        sources: previous.sources.filter((other) => other !== source),
      }));
    };
  },
  /** A source's answers changed (its list arrived): the open palette asks again. */
  changed(): void {
    state.set((previous) => ({ ...previous, version: previous.version + 1 }));
  },
  open(): void {
    state.set((previous) => (previous.open ? previous : { ...previous, open: true }));
  },
  close(): void {
    state.set((previous) => (previous.open ? { ...previous, open: false } : previous));
  },
  toggle(): void {
    state.set((previous) => ({ ...previous, open: !previous.open }));
  },
  isOpen: (): boolean => state.get().open,
  commands: (): readonly PaletteCommand[] => state.get().commands,
  /** For the surface. */
  store: state,
};

export function wordsOf(words: Words, language: Language): string {
  return typeof words === 'function' ? words(language) : words;
}
