/**
 * What a tool was asking when the app closed.
 *
 * The request ended with the process that made it, so nothing the person does to its card can
 * reach it: there is nobody left to allow. It is kept as `lapsed`, never as `pending`, and the
 * engine offers three ways on and no other (`SessionEngine.settleLapsed`):
 *
 * - a question is answered: the answer is the next message of the conversation, and the tool is
 *   told which question it answers;
 * - anything is asked again: the tool goes on and asks anew. The message says that nothing was
 *   allowed, and carries no choice of the old card;
 * - it is let go: nothing runs.
 *
 * The notes are written for the model, in English, and stand before the person's words
 * (`#deliver`); the person never reads them.
 */
import type {
  Item,
  LapsedAsk,
  PersonRequest,
  Question,
  RequestAnswer,
} from '../../../shared/sessions';

export type RequestItem = Extract<Item, { kind: 'request' }>;

/** A request that waits now and that nobody else brings back: it lapses when the app closes. */
export function lapses(request: PersonRequest): boolean {
  return request.state === 'pending' && request.kept !== true;
}

export function asLapsed(item: RequestItem): RequestItem {
  return { ...item, request: { ...item.request, state: 'lapsed' } };
}

/** It was never answered: asked again, let go, or passed over by the person's next message. */
export function asPassed(item: RequestItem): RequestItem {
  return { ...item, request: { ...item.request, state: 'cancelled', leftBy: 'app' } };
}

/** What was asked, in one line: the question itself when there is one, else the title. */
export function askedOf(request: PersonRequest): string {
  const [only] = request.questions;
  const prompt = request.questions.length === 1 ? only?.prompt.trim() : undefined;
  return prompt === undefined || prompt === '' ? request.title : prompt;
}

export function lapsedAsk(item: RequestItem): LapsedAsk {
  return {
    requestId: item.request.id,
    itemId: item.id,
    turnId: item.turnId ?? '',
    type: item.request.type,
    title: askedOf(item.request),
    at: item.at,
  };
}

/**
 * Whether the person can still answer it, as a message. Only a plain question: a request with
 * choices permits something (or sets something up) and only the tool that asks may act on it,
 * and a secret is never written into a conversation.
 */
export function canAnswer(request: PersonRequest): boolean {
  return (
    request.type === 'question' &&
    request.questions.length > 0 &&
    request.choices.length === 0 &&
    request.questions.every((question) => question.secret !== true)
  );
}

function answerTo(question: Question, answer: RequestAnswer, sole: boolean): string {
  const picked = (answer.picks[question.id] ?? []).flatMap((id) => {
    const option = question.options.find((entry) => entry.id === id);
    return option === undefined ? [] : [option.label];
  });
  const typed = (answer.texts?.[question.id] ?? (sole ? answer.text : null))?.trim() ?? '';
  return [...picked, ...(typed === '' ? [] : [typed])].join(', ');
}

/**
 * The person's answer as the words of their message: the answer alone to one question, a line
 * each to several. Empty when nothing was picked or typed.
 */
export function answerWords(request: PersonRequest, answer: RequestAnswer): string {
  const sole = request.questions.length === 1;
  return request.questions
    .flatMap((question) => {
      const said = answerTo(question, answer, sole);
      if (said === '') return [];
      return [sole ? said : `${question.prompt.trim()} ${said}`];
    })
    .join('\n');
}

/** What an approval was about, when its title does not say it: the command, the file, the address. */
function subjectOf({ detail }: PersonRequest): string {
  switch (detail?.type) {
    case 'command':
      return detail.command;
    case 'edit':
    case 'read':
      return detail.path;
    case 'fetch':
      return detail.url;
    default:
      return '';
  }
}

function quoted(request: PersonRequest): string {
  const line = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 300);
  const asked = line(askedOf(request));
  const subject = line(subjectOf(request));
  return subject === '' || asked.includes(subject) ? `«${asked}»` : `«${asked}» (${subject})`;
}

const list = (requests: readonly PersonRequest[]): string => requests.map(quoted).join(', ');

const CLOSED = '(From the app: it was closed while you waited for the person';

/** Before the answer to a question that lapsed; `others` lapsed with it and got none. */
export function answeredNote(request: PersonRequest, others: readonly PersonRequest[]): string {
  const rest =
    others.length === 0
      ? ''
      : ` You had also asked ${list(others)}: that got no answer, it was not allowed and it was not done. Ask for it again if you still need it.`;
  return `${CLOSED}, so ${quoted(request)} ended without an answer. They answer it now: the message below is their answer.${rest})`;
}

/** Before "Ask again": nothing is allowed by it. */
export function againNote(requests: readonly PersonRequest[]): string {
  return `${CLOSED}. You had asked ${list(requests)}: it got no answer, it was not allowed and it was not done. The message below is not a permission and not an answer. Go on with the work, and if you still need it, ask for it again the way you did, and wait for their answer.)`;
}

/** Before a message the person wrote instead. */
export function passedNote(requests: readonly PersonRequest[]): string {
  return `${CLOSED}. You had asked ${list(requests)}: it got no answer, it was not allowed and it was not done. The person writes to you instead; if you still need it, ask for it again.)`;
}
