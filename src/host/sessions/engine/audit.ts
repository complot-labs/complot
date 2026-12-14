import type { AnswerVia, PersonRequest, RequestAnswer } from '../../../shared/sessions';

/**
 * The line every answered request leaves in the host log, kept for good: which thread and
 * request, what kind, what was chosen (choice or option ids) or that words were typed, how
 * the answer arrived and who or what gave it. Never the answer's words: they can be private,
 * so only their length is written.
 */
export interface AnswerAudit {
  readonly thread: string;
  readonly request: string;
  readonly kind: PersonRequest['type'];
  /** The choice taken, the options picked (`question:option`), or `typed`; null with nothing. */
  readonly choice: string | null;
  /** How many characters were typed (an answer, or a decline's reason); null when none. */
  readonly typed: number | null;
  readonly via: AnswerVia;
  /** `person`, `test`, `tool`, or the id of the agent that answered for the person. */
  readonly by: string;
}

export const ANSWER_AUDIT = 'request answered';

/** Who gave an answer that arrived this way, when no agent gave it. */
export function answeredByOf(via: AnswerVia): 'person' | 'tool' | 'test' {
  return via === 'test' ? 'test' : via === 'tool' ? 'tool' : 'person';
}

/** What a request's answer chose and typed, without its words. */
export function answerShape(answer: RequestAnswer): Pick<AnswerAudit, 'choice' | 'typed'> {
  const picks = Object.entries(answer.picks).flatMap(([question, ids]) =>
    ids.map((id) => `${question}:${id}`),
  );
  const words = [...Object.values(answer.texts ?? {}), answer.text ?? '', answer.note ?? '']
    .map((text) => text.trim())
    .filter((text) => text !== '');
  // The older single \`text\` repeats a typed answer or a reason: count each once.
  const typed = new Set(words);
  const length = [...typed].reduce((sum, text) => sum + text.length, 0);
  const choice =
    answer.choiceId ?? (picks.length > 0 ? picks.join(' ') : length > 0 ? 'typed' : null);
  return { choice, typed: length > 0 ? length : null };
}
