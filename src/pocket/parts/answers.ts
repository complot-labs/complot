import type { PersonRequest, RequestChoice } from '../../shared/sessions';

/** Two choices share a row while both names are this short. */
const SHORT = 16;

/** Two choices side by side read as the phone's own question: the way out first, the main one last. */
export function pairOf(
  choices: readonly RequestChoice[],
): readonly [RequestChoice, RequestChoice] | null {
  if (choices.length !== 2 || choices.some((choice) => choice.label.length > SHORT)) return null;
  const [first, second] = choices as readonly [RequestChoice, RequestChoice];
  return first.role === 'deny' || second.role === 'allow' ? [first, second] : [second, first];
}

/** A question whose options are the answer: one press gives it. */
export const answersAtOnce = (request: PersonRequest): boolean => {
  const [only] = request.questions;
  return (
    request.questions.length === 1 &&
    only !== undefined &&
    !only.multiple &&
    only.options.length > 0
  );
};
