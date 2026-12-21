/**
 * The routine tools' part about a routine's reason and life: the flat inputs
 * `create_routine` and `update_routine` take, and the two tools that act on a
 * routine's life (`end_routine`, `set_routine_life`). The words in the
 * descriptions are what teaches a model to tell temporary work from permanent
 * work: keep them short and concrete. They are said once, on `create_routine`:
 * every session pays for every word here.
 */
import { endMoment, type Life } from '../../shared/routine-life';
import type { ObjectSchema } from '../tools/types';
import { ToolError } from '../tools/types';

/** What the routine tools ask of the agents domain about a routine's life. */
export interface RoutineLifeHost {
  /** Ends a routine (`id` its id or name; `null`: the one running in this conversation). */
  endRoutine(
    agentId: string,
    threadId: string | null,
    id: string | null,
    reason: string,
  ): { readonly name: string };
  /** Records why a routine exists and how long it runs (no approval: it widens nothing). */
  setRoutineLife(
    agentId: string,
    threadId: string | null,
    id: string | null,
    reason: string,
    life: Life,
  ): { readonly name: string };
}

/** A routine's reason and life, as `create_routine` explains them. */
export const lifeProperties = {
  reason: {
    type: 'string',
    description:
      'The need it serves, not its times (“Keep up with tech news”): one short line in the person’s language, without “my” or “the person”.',
    maxLength: 300,
  },
  lasts: {
    type: 'string',
    description:
      'Its last day (YYYY-MM-DD or YYYY-MM-DDTHH:mm) when it is about something that ends on a known day: an event, a match, a deadline, a trip. What must be true for it to end when the day is not known (“the four bets are settled”). always: only for work with no end in sight. If you cannot tell, ask the person first.',
    maxLength: 200,
  },
} as const;

/** The same two on the tools that come after it: their names say enough. */
export const lifeAgain = {
  reason: { type: 'string', maxLength: 300 },
  lasts: { type: 'string', maxLength: 200 },
} as const;

/** Where the end went when `lasts` was a choice of three (always, until_date, until_condition). */
export const lifeBefore = {
  end_date: { type: 'string', maxLength: 16 },
  end_condition: { type: 'string', maxLength: 200 },
} as const;

type Input = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * An end said in `lasts` itself: a day, or what must be true. `null` for one of the choices it
 * was before, whose end is in a field of its own, and for a word that says no end.
 */
export function endInWords(lasts: string): Life | null {
  if (lasts === '' || /^(?:until|when|once)$|^until_/i.test(lasts)) return null;
  if (/^(?:always|forever|permanent(?:ly)?|indefinitely|no end)$/i.test(lasts)) {
    return { kind: 'always' };
  }
  const said = lasts.replace(/^until\s+/i, '');
  // A day and an hour as people write them ("2027-05-30 18:00") are the same moment.
  const at = endMoment(said.replace(/^(\d{4}-\d{2}-\d{2}) +(?=\d)/, '$1T'));
  if (at !== null) return { kind: 'until', at };
  if (/^\d{4}-\d/.test(said)) {
    throw new ToolError('A day in lasts is YYYY-MM-DD or YYYY-MM-DDTHH:mm');
  }
  return { kind: 'when', condition: said.slice(0, 200) };
}

/**
 * The life the flat inputs describe; `null` when `lasts` is left out. A wrong
 * combination is an error the model can act on.
 */
export function lifeOfInput(input: Input): Life | null {
  if (input.lasts === undefined || input.lasts === null) return null;
  const lasts = text(input.lasts);
  const said = endInWords(lasts);
  if (said !== null) return said;
  if (lasts === 'until_date') {
    const at = endMoment(text(input.end_date));
    if (at === null) throw new ToolError('Give the last day in lasts, YYYY-MM-DD');
    return { kind: 'until', at };
  }
  const condition = text(input.end_condition);
  if (lasts !== 'until_condition' || condition === '') {
    throw new ToolError('lasts is always, a last day, or what must be true for it to end');
  }
  return { kind: 'when', condition };
}

export const endRoutineSchema: ObjectSchema = {
  type: 'object',
  properties: {
    id: {
      type: 'string',
      description: 'Its id or name; leave out for the one this run belongs to.',
      maxLength: 80,
    },
    reason: {
      type: 'string',
      description:
        'The fact you checked, one short line in the person’s language (“The package arrived”), never “my …” or “the person”.',
      maxLength: 300,
    },
  },
  required: ['reason'],
  additionalProperties: false,
};

export const setLifeSchema: ObjectSchema = {
  type: 'object',
  properties: { id: { type: 'string', maxLength: 80 }, ...lifeAgain },
  unlisted: lifeBefore,
  required: ['reason', 'lasts'],
  additionalProperties: false,
};

export const END_ROUTINE_DESCRIPTION =
  'End a routine whose need is gone (it finished, was cancelled, makes no sense any more). First tell the person once, briefly, in your reply. It is kept as ended.';

export const SET_LIFE_DESCRIPTION =
  'Record why a routine exists and how long it lasts when it has none yet. No approval. id as in end_routine, the rest as in create_routine.';

/** Reads the two tools' inputs. */
export function endInput(input: Input): { id: string | null; reason: string } {
  return { id: text(input.id) || null, reason: text(input.reason) };
}

export function lifeInput(input: Input): { id: string | null; reason: string; life: Life } {
  const life = lifeOfInput(input);
  if (life === null)
    throw new ToolError('Give lasts: always, a last day, or what must be true for it to end');
  return { id: text(input.id) || null, reason: text(input.reason), life };
}
