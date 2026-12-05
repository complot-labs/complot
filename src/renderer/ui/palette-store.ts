import type { Language } from '../../shared/i18n';
import { createStore } from '../lib/store';
import type { ShortcutId } from '../registries/shortcuts';
import type { IconName } from './Icon';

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
  /** The shortcut that does the same, shown as a keycap on the right. */
  readonly shortcut?: ShortcutId;
  readonly keys?: string;
  /** Other words a person might type for it. */
  readonly keywords?: readonly string[];
  readonly run: () => void;
  /** Listed only while this returns true. */
  readonly when?: () => boolean;
}

export interface PaletteState {
  readonly open: boolean;
  readonly commands: readonly PaletteCommand[];
}

const state = createStore<PaletteState>({ open: false, commands: [] });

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
