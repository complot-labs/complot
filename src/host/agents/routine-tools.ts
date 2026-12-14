/**
 * The routine tools' part about a routine's reason and life: the flat inputs
 * `create_routine` and `update_routine` take, and the two tools that act on a
 * routine's life (`end_routine`, `set_routine_life`). The words in the
 * descriptions are what teaches a model to tell temporary work from permanent
 * work: keep them short and concrete.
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

export const LASTS = ['always', 'until_date', 'until_condition'] as const;

/** The flat inputs for a routine's reason and life. */
export const lifeProperties = {
  reason: {
    type: 'string',
    description:
      'Why the person wants this: the need it serves, not the instruction or its times ("Keep up with tech news", "Know how the four bets went"). One short line in the person\'s language, without "my" or "the person".',
    maxLength: 300,
  },
  lasts: {
    type: 'string',
    enum: [...LASTS],
    description:
      'until_date: it is about something that ends on a known day (an event, a match, a bet that settles, a delivery date, a deadline, a trip, a sale): give end_date. until_condition: it ends when something happens on a day not known ("until my package arrives"): give end_condition. always: only work with no end in sight ("every morning, summarise my mail"). A one-time reminder is schedule kind once with until_date on its day. If the request does not say and you cannot tell, ask the person one short question first.',
  },
  end_date: {
    type: 'string',
    description: 'until_date: the last local day, YYYY-MM-DD, or YYYY-MM-DDTHH:mm.',
    maxLength: 16,
  },
  end_condition: {
    type: 'string',
    description:
      'until_condition: what must be true, in the person’s language, as it would follow “until” (“the four bets are settled”).',
    maxLength: 200,
  },
} as const;

type Input = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The life the flat inputs describe; `null` when `lasts` is left out. A wrong
 * combination is an error the model can act on.
 */
export function lifeOfInput(input: Input): Life | null {
  if (input.lasts === undefined || input.lasts === null) return null;
  const lasts = text(input.lasts);
  if (!(LASTS as readonly string[]).includes(lasts)) {
    throw new ToolError('lasts is always, until_date or until_condition');
  }
  if (lasts === 'always') return { kind: 'always' };
  if (lasts === 'until_date') {
    const at = endMoment(text(input.end_date));
    if (at === null) throw new ToolError('until_date needs end_date as YYYY-MM-DD');
    return { kind: 'until', at };
  }
  const condition = text(input.end_condition);
  if (condition === '') {
    throw new ToolError('until_condition needs end_condition: what must be true for it to end');
  }
  return { kind: 'when', condition };
}

export const endRoutineSchema: ObjectSchema = {
  type: 'object',
  properties: {
    id: {
      type: 'string',
      description: 'Its id or name; leave out for the routine this run belongs to.',
      maxLength: 80,
    },
    reason: {
      type: 'string',
      description:
        'Why it ends, as a fact you checked, one short line in the person’s language from a capital (“The package arrived”, “Every bet is settled”), never “my …” or “the person”.',
      maxLength: 300,
    },
  },
  required: ['reason'],
  additionalProperties: false,
};

export const setLifeSchema: ObjectSchema = {
  type: 'object',
  properties: {
    id: {
      type: 'string',
      description: 'Its id or name; leave out for the routine this run belongs to.',
      maxLength: 80,
    },
    ...lifeProperties,
  },
  required: ['reason', 'lasts'],
  additionalProperties: false,
};

export const END_ROUTINE_DESCRIPTION =
  'End one of your routines because the need is gone (it finished, was cancelled, or no longer makes sense). First tell the person once, briefly, in your reply. It is kept as ended; the person can start it again.';

export const SET_LIFE_DESCRIPTION =
  'Record why one of your routines exists and how long it runs, when it has none yet. Needs no approval.';

/** Reads the two tools' inputs. */
export function endInput(input: Input): { id: string | null; reason: string } {
  return { id: text(input.id) || null, reason: text(input.reason) };
}

export function lifeInput(input: Input): { id: string | null; reason: string; life: Life } {
  const life = lifeOfInput(input);
  if (life === null) throw new ToolError('Give lasts: always, until_date or until_condition');
  return { id: text(input.id) || null, reason: text(input.reason), life };
}
