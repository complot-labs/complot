import { createStore } from '../../lib/store';

/** The one name being written: whose, and where it was asked for (its head, or its row). */
export interface Renaming {
  readonly id: string;
  readonly at: 'head' | 'row' | 'project';
}

export const renaming = createStore<Renaming | null>(null);

export const stopRenaming = (): void => renaming.set(null);
