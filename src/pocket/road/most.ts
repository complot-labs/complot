/** The screen itself, then what asks something on the first screen, then what works there. */
export type Rank = 0 | 1 | 2;

export interface Open {
  readonly kind: 'thread' | 'terminal';
  readonly id: string;
  readonly rank: Rank;
}

/** The ids to follow of one kind, each once, the ones that matter most first. */
export function pick(all: Iterable<Open>, kind: Open['kind'], most: number): string[] {
  const mine = [...all].filter((one) => one.kind === kind).sort((a, b) => a.rank - b.rank);
  return [...new Set(mine.map((one) => one.id))].slice(0, most);
}
