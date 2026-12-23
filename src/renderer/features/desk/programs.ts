import type { TerminalViewHandle } from '../terminal/TerminalView';

/** What stands outside a terminal can do with it. */
export interface Program {
  readonly view: TerminalViewHandle;
  /** Opens the find row over it. */
  readonly find: () => void;
}

/**
 * The terminals drawn now, by terminal id: how dictation, a file sent from the side panel or a
 * key reaches the one with the keys.
 */
const drawn = new Map<string, Program>();

export function registerProgram(id: string, program: Program): () => void {
  drawn.set(id, program);
  return () => {
    if (drawn.get(id) === program) drawn.delete(id);
  };
}

export const programOf = (id: string): Program | null => drawn.get(id) ?? null;

/** Several paths one after the other, each whole whatever is in its names, with room to go on writing. */
export const pathsAsText = (paths: readonly string[]): string =>
  paths.length === 0 ? '' : `${paths.map((path) => `"${path}"`).join(' ')} `;
