/**
 * What the keyboard does to a request card. Pure, so the rules are tested:
 * Enter takes the primary choice, Esc takes the choice the tool marked as the
 * way out, digits pick a question's options. A tool's list is never assumed
 * to have a decline, and no choice is ever invented. A key pressed while the
 * person types somewhere else is never an answer, and a question takes keys
 * only from inside its own card: an answer is given there, on purpose.
 */
import type {
  PersonRequest,
  Question,
  RequestAnswer,
  RequestChoice,
} from '../../../shared/sessions';

/** A card that asks something (its choices may be the answers), not one that asks leave. */
export function isQuestion(request: PersonRequest): boolean {
  return request.type === 'question' || request.questions.length > 0;
}

/**
 * The choice Enter takes: the tool's plain "allow". Never the one that widens access for good,
 * and none on a card that moves money: paying needs a deliberate press.
 */
export function primaryChoice(request: PersonRequest): RequestChoice | null {
  if (request.money === true) return null;
  return request.choices.find((choice) => choice.role === 'allow') ?? null;
}

/**
 * The choice Esc takes: the one flagged `dismisses`, else the tool's `deny`, else none. On a
 * question only the flagged way out: there a "No" can be one of the answers, and Esc never
 * answers; it leaves the question open.
 */
export function dismissChoice(request: PersonRequest): RequestChoice | null {
  const out = request.choices.find((choice) => choice.dismisses === true);
  if (request.type === 'question') return out ?? null;
  return out ?? request.choices.find((choice) => choice.role === 'deny') ?? null;
}

/** What the person has filled in so far. */
export interface RequestDraft {
  readonly picks: Readonly<Record<string, readonly string[]>>;
  readonly texts: Readonly<Record<string, string>>;
}

export const EMPTY_DRAFT: RequestDraft = { picks: {}, texts: {} };

export function isAnswered(question: Question, draft: RequestDraft): boolean {
  if ((draft.picks[question.id]?.length ?? 0) > 0) return true;
  return question.allowText && (draft.texts[question.id] ?? '').trim() !== '';
}

/** Every question has an answer, so the card can be sent. */
export function canSubmit(request: PersonRequest, draft: RequestDraft): boolean {
  return (
    request.questions.length > 0 &&
    request.questions.every((question) => isAnswered(question, draft))
  );
}

/** The question a digit applies to: the one in focus, else the first without an answer. */
export function activeQuestion(
  request: PersonRequest,
  draft: RequestDraft,
  focused: string | null,
): Question | null {
  const inFocus = request.questions.find((question) => question.id === focused);
  if (inFocus !== undefined) return inFocus;
  return (
    request.questions.find((question) => !isAnswered(question, draft)) ??
    request.questions[0] ??
    null
  );
}

/** Picking an option: a single-choice question replaces its pick, a multiple one toggles it. */
export function togglePick(
  draft: RequestDraft,
  question: Question,
  optionId: string,
): RequestDraft {
  const current = draft.picks[question.id] ?? [];
  const next = question.multiple
    ? current.includes(optionId)
      ? current.filter((id) => id !== optionId)
      : [...current, optionId]
    : [optionId];
  // A single-choice question holds one answer: picking an option drops what was typed.
  const texts = question.multiple ? draft.texts : { ...draft.texts, [question.id]: '' };
  return { picks: { ...draft.picks, [question.id]: next }, texts };
}

export function setText(draft: RequestDraft, question: Question, text: string): RequestDraft {
  // Typing an answer of one's own replaces the pick of a single-choice question.
  const picks =
    question.multiple || text.trim() === '' ? draft.picks : { ...draft.picks, [question.id]: [] };
  return { picks, texts: { ...draft.texts, [question.id]: text } };
}

export type KeyAction =
  | { readonly type: 'choose'; readonly choiceId: string }
  | { readonly type: 'pick'; readonly questionId: string; readonly optionId: string }
  | { readonly type: 'submit' }
  | { readonly type: 'none' };

/** Where a key was pressed: in one of the card's text fields, elsewhere on the card, or off it. */
export type KeyPlace = 'cardText' | 'card' | 'outside';

export interface KeyContext {
  readonly place: KeyPlace;
  /**
   * The person types in a field off the card, or did a moment ago (a field that lost the focus
   * as they typed leaves their keys on the page, not on the card).
   */
  readonly typingElsewhere: boolean;
  /** The question that has the focus, if any. */
  readonly focusedQuestion: string | null;
  readonly draft: RequestDraft;
  /** A modifier other than Shift was held. */
  readonly modified: boolean;
}

const NONE: KeyAction = { type: 'none' };

export function keyAction(request: PersonRequest, key: string, context: KeyContext): KeyAction {
  if (request.state !== 'pending' || context.modified) return NONE;
  if (context.typingElsewhere && context.place === 'outside') return NONE;
  // A question is answered on its card: a key pressed off it answers nothing.
  if (isQuestion(request) && context.place === 'outside') return NONE;
  if (key === 'Escape') {
    const out = dismissChoice(request);
    return out === null ? NONE : { type: 'choose', choiceId: out.id };
  }
  if (key === 'Enter') {
    if (request.questions.length > 0) {
      return canSubmit(request, context.draft) ? { type: 'submit' } : NONE;
    }
    const primary = primaryChoice(request);
    return primary === null ? NONE : { type: 'choose', choiceId: primary.id };
  }
  if (/^[1-9]$/.test(key) && context.place !== 'cardText') {
    const question = activeQuestion(request, context.draft, context.focusedQuestion);
    const option = question?.options[Number(key) - 1];
    if (question === null || question === undefined || option === undefined) return NONE;
    return { type: 'pick', questionId: question.id, optionId: option.id };
  }
  return NONE;
}

/**
 * Whether a card that appears may take the focus: never from a field the person types in, nor
 * while they typed a moment ago.
 */
export function mayTakeFocus(context: {
  readonly typingInField: boolean;
  readonly typedRecently: boolean;
}): boolean {
  return !context.typingInField && !context.typedRecently;
}

/** The answer a filled-in question card sends. */
export function answerOf(request: PersonRequest, draft: RequestDraft): RequestAnswer {
  const picks: Record<string, readonly string[]> = {};
  const texts: Record<string, string> = {};
  for (const question of request.questions) {
    const picked = draft.picks[question.id] ?? [];
    if (picked.length > 0) picks[question.id] = picked;
    const typed = (draft.texts[question.id] ?? '').trim();
    if (question.allowText && typed !== '') texts[question.id] = typed;
  }
  const only = request.questions.length === 1 ? request.questions[0] : undefined;
  const text = only !== undefined ? (texts[only.id] ?? null) : null;
  return { choiceId: null, text, picks, texts };
}

/** The answer a choice sends, with the person's reason when they declined and gave one. */
export function choiceAnswer(choice: RequestChoice, note: string | null): RequestAnswer {
  const reason = note !== null && note.trim() !== '' ? note.trim() : null;
  return {
    choiceId: choice.id,
    text: choice.role === 'deny' ? reason : null,
    picks: {},
    note: choice.role === 'deny' ? reason : null,
  };
}
