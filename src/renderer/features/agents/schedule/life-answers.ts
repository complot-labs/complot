/**
 * The person's answer to "Keep it?" in the room reaches the engine: Keep and End on the card
 * drawn from a `stillWanted` notice call `agents.answerLife`, which rewrites the card with the
 * answer (and ends the routine on End). Registered once, when the Agents section loads; the
 * development page registers a stand-in of its own. Watches answer through their own lane.
 */
import { host } from '../../../lib/host';
import { answerLifeWith } from '../reading/Lines';

let wired = false;

export function wireLifeAnswers(): void {
  if (wired) return;
  wired = true;
  answerLifeWith(async (subject, answer) => {
    if (subject.kind !== 'routine') throw new Error('Only a routine can be answered here');
    await host.call('agents.answerLife', {
      kind: 'routine',
      id: subject.id,
      noticeId: subject.noticeId,
      answer,
    });
  });
}
