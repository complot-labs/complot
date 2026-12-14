/**
 * The person's answer to "Keep it?" in the room reaches the engine: Keep and End on the card
 * drawn from a `stillWanted` notice call `agents.answerLife`, which rewrites the card with the
 * answer (and ends the routine or the watch on End). Registered once, when the Agents section
 * loads; the development page registers a stand-in of its own.
 */
import { host } from '../../../lib/host';
import { answerLifeWith } from '../reading/Lines';

let wired = false;

export function wireLifeAnswers(): void {
  if (wired) return;
  wired = true;
  answerLifeWith(async (subject, answer) => {
    await host.call('agents.answerLife', {
      kind: subject.kind,
      id: subject.id,
      noticeId: subject.noticeId,
      answer,
    });
  });
}
