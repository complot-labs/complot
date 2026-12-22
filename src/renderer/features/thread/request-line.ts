/**
 * A request after it was settled, said in one quiet line that starts with a
 * verb in the past tense: "Allowed · Run command", "Allowed for this
 * session · Run command". A choice written with the app's verbs is turned to
 * the past as it stands; a tool's own sentence is never reworded: the app's
 * verb says how the request ended and the sentence follows it.
 */
import type { PersonRequest, RequestChoice } from '../../../shared/sessions';
import { settledChoice } from '../../../shared/wording';

export interface SettledWords {
  readonly requestAllowed: string;
  readonly requestDenied: string;
  readonly requestAnswered: string;
  readonly requestCancelled: string;
  readonly requestUnanswered: string;
  readonly requestLapsed: string;
}

export interface SettledLine {
  /** How it ended, in the past tense: "Allowed", "Always allowed npm test", "Denied and stopped", "Cancelled". */
  readonly verdict: string;
  readonly outcome: 'allowed' | 'denied' | 'answered' | 'cancelled';
  /**
   * What was answered: the person's answer to a question (never a secret), or
   * the tool's own words for the choice when the verdict could not say them.
   */
  readonly answer: string | null;
  /**
   * The verdict names what was asked ("Always allowed shop.test" after "Open shop.test?"):
   * it is the whole record, and nothing repeats the site after it.
   */
  readonly whole: boolean;
}

/** An "always" that names a site the title names too: the verdict says it all. */
function namesSite(request: PersonRequest, choice: RequestChoice): boolean {
  if (choice.role !== 'allowAlways') return false;
  const last = choice.label.trim().split(/\s+/).at(-1) ?? '';
  return /[.:]/.test(last) && last.length > 2 && request.title.includes(last);
}

function outcomeOf(choice: RequestChoice): SettledLine['outcome'] {
  if (choice.role === 'allow' || choice.role === 'allowAlways') return 'allowed';
  // The way out of a list without a plain deny ("Deny and stop") is a denial too.
  if (choice.role === 'deny' || choice.dismisses === true) return 'denied';
  return 'answered';
}

export function settledLine(request: PersonRequest, words: SettledWords): SettledLine {
  if (request.state === 'cancelled' || request.state === 'lapsed') {
    // Closed by the tool that asked, or with the app: the person never answered it, and the line
    // says so.
    const verdict =
      request.leftBy === 'tool'
        ? words.requestUnanswered
        : request.leftBy === 'app' || request.state === 'lapsed'
          ? words.requestLapsed
          : words.requestCancelled;
    return { verdict, outcome: 'cancelled', answer: null, whole: false };
  }
  const choice = request.choices.find((entry) => entry.id === request.answeredWith);
  if (choice !== undefined) {
    const outcome = outcomeOf(choice);
    // A decline carries what the person said to do instead: "Denied · Use the other shop".
    const said = outcome === 'denied' ? (request.note?.trim() ?? '') : '';
    const past = settledChoice(choice.label);
    const whole = namesSite(request, choice);
    if (past !== null) return { verdict: past, outcome, answer: said === '' ? null : said, whole };
    const verb =
      outcome === 'allowed'
        ? words.requestAllowed
        : outcome === 'denied'
          ? words.requestDenied
          : words.requestAnswered;
    // A plain allow or deny says nothing the verb does not; any other choice keeps its words.
    const plain = choice.role === 'allow' || choice.role === 'deny';
    if (said !== '') return { verdict: verb, outcome, answer: said, whole: false };
    return { verdict: verb, outcome, answer: plain ? null : choice.label, whole: false };
  }
  const secret = request.questions.some((question) => question.secret === true);
  return {
    verdict: words.requestAnswered,
    outcome: 'answered',
    answer: secret ? null : request.answeredWith,
    whole: false,
  };
}

/**
 * What a settled question was: the question itself, so the row reads "Answered · Which
 * color? · Blue". The tool's name for the request ("A question") is not the question and is
 * not drawn in its place. A secret keeps its name ("Access token"), and so does a request
 * that asked several things at once.
 */
export function askedOf(request: PersonRequest): string | null {
  if (request.type !== 'question' || request.questions.length !== 1) return null;
  const question = request.questions[0];
  if (question === undefined || question.secret === true) return null;
  const prompt = question.prompt.trim();
  return prompt === '' ? null : prompt;
}
