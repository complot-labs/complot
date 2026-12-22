/**
 * What the tool was asking when the app closed, still waiting for the person.
 *
 * It looks like the card it was, and is not one: the tool that asked is gone, so none of its
 * choices is drawn. A question takes its answer, which goes on as the next message; an approval
 * or a plan can only be asked again, and the new request brings its own card. It takes no key of
 * the page (Enter never starts a turn by itself): only its buttons, and Enter in its own field.
 */
import { memo, useEffect, useState } from 'react';
import { pathsFromFolder } from '../../../shared/paths';
import { type PersonRequest, type RequestAnswer, takesLateAnswer } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { useThread } from './context';
import { GLYPH, QuestionField, RequestDetail } from './RequestCard';
import { answerOf, canSubmit, EMPTY_DRAFT, type RequestDraft } from './request-keys';
import { threadStrings } from './strings';

export type LapsedAct = 'answer' | 'askAgain' | 'dismiss';

/** A press that was sent and not yet confirmed locks the card for this long at most. */
const SENT_HOLD_MS = 6000;

export interface LapsedCardProps {
  readonly request: PersonRequest;
  /** Without it the card can be read only. */
  readonly onAct?: (act: LapsedAct, answer: RequestAnswer | null, via: 'press' | 'key') => void;
}

export const LapsedCard = memo(function LapsedCard({ request, onAct }: LapsedCardProps) {
  const s = useStrings(threadStrings);
  const cwd = useThread().cwd ?? null;
  const [draft, setDraft] = useState<RequestDraft>(EMPTY_DRAFT);
  const [sent, setSent] = useState<LapsedAct | null>(null);
  const answers = takesLateAnswer(request);
  const ready = answers && canSubmit(request, draft);

  // The host settles the request; a refusal (a paused agent) gives the card back.
  useEffect(() => {
    if (sent === null) return;
    const timer = setTimeout(() => setSent(null), SENT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  const act = (what: LapsedAct, via: 'press' | 'key' = 'press'): void => {
    if (onAct === undefined || sent !== null) return;
    setSent(what);
    onAct(what, what === 'answer' ? answerOf(request, draft) : null, via);
  };

  const locked = sent !== null || onAct === undefined;
  const [only] = request.questions;
  const sole = answers && request.questions.length === 1 && only?.prompt.trim() !== '';
  const title = sole && only !== undefined ? only.prompt : pathsFromFolder(request.title, cwd);
  return (
    <section
      className="th-request"
      tabIndex={-1}
      aria-label={title}
      data-type={request.type}
      data-lapsed=""
    >
      <header className="th-request-head">
        <span className="th-request-mark">
          <Icon name={GLYPH[request.type]} size={14} />
        </span>
        <span title={request.address ?? undefined}>{title}</span>
      </header>
      <RequestDetail request={request} />
      {answers && (
        <form
          className="th-request-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) act('answer', 'key');
          }}
        >
          {request.questions.map((question) => (
            <QuestionField
              key={question.id}
              question={question}
              draft={draft}
              disabled={locked}
              numbered={false}
              headed={sole}
              onDraft={setDraft}
              onFocus={() => undefined}
            />
          ))}
        </form>
      )}
      <div className="th-request-actions">
        {answers ? (
          ready && (
            <Button variant="primary" size={28} disabled={locked} onClick={() => act('answer')}>
              {s.sendAnswer}
            </Button>
          )
        ) : (
          <Button
            variant="primary"
            size={28}
            loading={sent === 'askAgain'}
            disabled={locked}
            data-action="ask-again"
            onClick={() => act('askAgain')}
          >
            {s.askAgain}
          </Button>
        )}
        <Button
          size={28}
          disabled={locked}
          data-action="dismiss-ask"
          onClick={() => act('dismiss')}
        >
          {s.dismissAsk}
        </Button>
        <p className="th-request-closed">{s.closedMeanwhile}</p>
      </div>
    </section>
  );
});
