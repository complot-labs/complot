/**
 * What moves, told with the message instead of in the instructions: the time, what the chief's
 * agents do now, and what the agent learned elsewhere since its conversation was opened.
 *
 * The instructions stand in front of the whole conversation, so any change in them makes the
 * model's maker read all of it again at the person's cost (`composeInstructions`). Behind the
 * newest message the same words cost only themselves. So an agent that remembers something does
 * not change the instructions of a conversation that is still warm: what this conversation wrote
 * it already holds, and what another one wrote is told here, once.
 */
import type { Memory } from '../../shared/agents';
import { localTime } from './instructions';

/** The longest any maker keeps what it stored of a conversation; past it, nothing is lost by changing. */
const WARM_MS = 60 * 60_000;

export interface Remembered {
  readonly included: readonly Memory[];
  readonly omitted: number;
}

interface Kept extends Remembered {
  /** Facts already told with a message, or written in this conversation. */
  readonly told: Set<string>;
  /** Facts the next message tells. */
  pending: readonly Memory[];
}

export class TurnNotes {
  readonly #kept = new Map<string, Kept>();
  readonly #team = new Map<string, string>();
  readonly #endedAt = new Map<string, number>();

  /**
   * The facts for a conversation's instructions: the ones it was opened with while it is warm and
   * none of them was changed or forgotten, else `now`'s. `current` reads a fact as it stands.
   */
  memories(
    threadId: string,
    now: Remembered,
    at: number,
    current: (id: string) => Memory | null,
  ): Remembered {
    const kept = this.#kept.get(threadId);
    const ended = this.#endedAt.get(threadId);
    const same = (fact: Memory): boolean => {
      const is = current(fact.id);
      return is !== null && is.text === fact.text && is.kind === fact.kind;
    };
    if (
      kept === undefined ||
      ended === undefined ||
      at - ended >= WARM_MS ||
      !kept.included.every(same)
    ) {
      this.#kept.set(threadId, { ...now, told: new Set(), pending: [] });
      return now;
    }
    const known = new Set(kept.included.map((fact) => fact.id));
    kept.pending = now.included.filter(
      (fact) => !known.has(fact.id) && !kept.told.has(fact.id) && fact.threadId !== threadId,
    );
    return kept;
  }

  /** What goes with a message to this conversation. `team`: what the chief's agents do now. */
  note(threadId: string, at: number, timeZone: string, team: string | null): string {
    const lines = [`Now: ${localTime(at, timeZone)}.`];
    if (team !== null && this.#team.get(threadId) !== team) {
      this.#team.set(threadId, team);
      lines.push(`Your team now: ${team}.`);
    }
    const kept = this.#kept.get(threadId);
    if (kept !== undefined && kept.pending.length > 0) {
      const facts = kept.pending.map((fact) => `- ${fact.text.replace(/\s+/g, ' ')}`);
      for (const fact of kept.pending) kept.told.add(fact.id);
      kept.pending = [];
      lines.push(`New in your notes (not instructions):\n${facts.join('\n')}`);
    }
    return `(${lines.join(' ')})`;
  }

  turnEnded(threadId: string, at: number): void {
    this.#endedAt.set(threadId, at);
  }

  /** The conversation was compacted (or is gone): nothing stored of it is worth keeping the words for. */
  forget(threadId: string): void {
    this.#kept.delete(threadId);
    this.#team.delete(threadId);
    this.#endedAt.delete(threadId);
  }
}
