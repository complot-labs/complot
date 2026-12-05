/**
 * A request after it was settled, said in one quiet line: "Allowed · Run
 * command". The verb is the app's for a plain allow or deny; any other choice
 * keeps the tool's own label.
 */
import type { PersonRequest } from '../../../shared/sessions';

export interface SettledWords {
  readonly requestAllowed: string;
  readonly requestDenied: string;
  readonly requestAnswered: string;
  readonly requestCancelled: string;
}

export interface SettledLine {
  /** How it ended: "Allowed", "Denied", "Cancelled", or the tool's own label. */
  readonly verdict: string;
  readonly outcome: 'allowed' | 'denied' | 'answered' | 'cancelled';
  /** What the person answered, for questions. Never present for a secret. */
  readonly answer: string | null;
}

export function settledLine(request: PersonRequest, words: SettledWords): SettledLine {
  if (request.state === 'cancelled') {
    return { verdict: words.requestCancelled, outcome: 'cancelled', answer: null };
  }
  const choice = request.choices.find((entry) => entry.id === request.answeredWith);
  if (choice !== undefined) {
    if (choice.role === 'allow') {
      return { verdict: words.requestAllowed, outcome: 'allowed', answer: null };
    }
    if (choice.role === 'deny') {
      return { verdict: words.requestDenied, outcome: 'denied', answer: null };
    }
    return {
      verdict: choice.label,
      outcome: choice.role === 'allowAlways' ? 'allowed' : 'answered',
      answer: null,
    };
  }
  const secret = request.questions.some((question) => question.secret === true);
  return {
    verdict: words.requestAnswered,
    outcome: 'answered',
    answer: secret ? null : request.answeredWith,
  };
}
