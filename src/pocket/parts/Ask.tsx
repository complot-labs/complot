/**
 * What a tool, or an agent, asks the person, answered where it is read. The words are the tool's:
 * its title, its detail and each of its choices, in its order. A question's option is an answer by
 * itself; one that takes several, or words, is sent.
 */
import { type ReactNode, useEffect, useState } from 'react';
import { DiffView, FieldsDetail, GenericDetail } from '../../renderer/features/thread/Detail';
import { Prose } from '../../renderer/features/thread/Prose';
import { scopeOf } from '../../renderer/features/thread/RequestCard';
import {
  answerOf,
  canSubmit,
  choiceAnswer,
  EMPTY_DRAFT,
  primaryChoice,
  type RequestDraft,
  setText,
  togglePick,
} from '../../renderer/features/thread/request-keys';
import { threadStrings } from '../../renderer/features/thread/strings';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { pathsFromFolder } from '../../shared/paths';
import {
  type PersonRequest,
  type Question,
  type RequestAnswer,
  type RequestChoice,
  takesLateAnswer,
} from '../../shared/sessions';
import { Wide } from './bits';

export type LapsedAct = 'answer' | 'askAgain' | 'dismiss';

interface AskProps {
  readonly request: PersonRequest;
  readonly cwd?: string | null;
  readonly onAnswer: (answer: RequestAnswer) => void;
  /** What the app closed on: it is asked again, answered as a message, or let go of. */
  readonly onSettle?: (act: LapsedAct, answer: RequestAnswer | null) => void;
}

/** A press that was sent and not yet confirmed holds the card for this long at most. */
const SENT_HOLD_MS = 6000;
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

function Detail({
  request,
  cwd,
}: {
  readonly request: PersonRequest;
  readonly cwd: string | null;
}) {
  const { detail } = request;
  if (detail === null) return null;
  switch (detail.type) {
    case 'command':
      return <code className="pk-command">{detail.command.trim()}</code>;
    case 'edit':
      return detail.patch !== null && detail.patch.trim() !== '' ? (
        <div className="pk-ask-diff th-scope">
          <DiffView patch={detail.patch} />
        </div>
      ) : (
        <code className="pk-command">{pathsFromFolder(detail.path, cwd)}</code>
      );
    case 'read':
      return <code className="pk-command">{pathsFromFolder(detail.path, cwd)}</code>;
    case 'fetch':
      return <code className="pk-command">{detail.url}</code>;
    case 'search':
      return <code className="pk-command">{detail.query}</code>;
    case 'fields':
      return (
        <div className="pk-letter th-scope">
          <FieldsDetail detail={detail} />
        </div>
      );
    case 'generic':
      return (
        <div className="pk-letter th-scope">
          {request.type === 'plan' ? (
            <Prose text={detail.input} />
          ) : (
            <GenericDetail detail={detail} />
          )}
        </div>
      );
  }
}

/** A title that only says again what the well holds is not written: "Run git status?". */
function titleOf(request: PersonRequest, cwd: string | null): string | null {
  const title = pathsFromFolder(request.title, cwd).trim();
  if (title === '') return null;
  const { detail } = request;
  if (detail?.type === 'command' && title.includes(detail.command.trim())) return null;
  return title;
}

export function Ask({ request, cwd = null, onAnswer, onSettle }: AskProps) {
  const t = useStrings(threadStrings);
  const [draft, setDraft] = useState<RequestDraft>(EMPTY_DRAFT);
  const [sent, setSent] = useState<string | null>(null);
  const lapsed = request.state === 'lapsed';
  useEffect(() => {
    if (sent === null) return;
    const timer = setTimeout(() => setSent(null), SENT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  const give = (id: string, answer: RequestAnswer): void => {
    if (sent !== null) return;
    setSent(id);
    if (lapsed) onSettle?.('answer', answer);
    else onAnswer(answer);
  };
  const choose = (choice: RequestChoice): void => give(choice.id, choiceAnswer(choice, null));
  const settle = (act: LapsedAct): void => {
    if (sent !== null) return;
    setSent(act);
    onSettle?.(act, null);
  };
  const button = (choice: RequestChoice, main: boolean): ReactNode => {
    const scope = scopeOf(request, choice);
    return (
      <Wide
        key={choice.id}
        main={main}
        busy={sent === choice.id}
        disabled={sent !== null}
        onPress={() => choose(choice)}
      >
        <span>
          {choice.label}
          {scope !== null && <small>{pathsFromFolder(scope, cwd)}</small>}
        </span>
      </Wide>
    );
  };

  const asks = request.questions.length > 0 && (!lapsed || takesLateAnswer(request));
  const atOnce = asks && answersAtOnce(request);
  const primary = primaryChoice(request);
  const pair = pairOf(request.choices);
  const sole = asks && request.questions.length === 1 ? request.questions[0]?.prompt.trim() : '';
  const title = sole !== undefined && sole !== '' ? sole : titleOf(request, cwd);
  const command = request.detail?.type === 'command' && !asks;
  return (
    <div className="pk-ask" data-type={request.type}>
      {title !== null && !command && <p className="pk-ask-title">{title}</p>}
      <Detail request={request} cwd={cwd} />
      {title !== null && command && <p className="pk-why">{title}</p>}

      {asks &&
        request.questions.map((question) => (
          <QuestionPart
            key={question.id}
            question={question}
            headed={title === question.prompt.trim()}
            draft={draft}
            sent={sent}
            onDraft={setDraft}
            onPick={
              atOnce
                ? (optionId) =>
                    give(optionId, answerOf(request, togglePick(EMPTY_DRAFT, question, optionId)))
                : null
            }
          />
        ))}
      {asks && (!atOnce || Object.values(draft.texts).some((text) => text.trim() !== '')) && (
        <div className="pk-options">
          <Wide
            main
            busy={sent === 'send'}
            disabled={sent !== null || !canSubmit(request, draft)}
            onPress={() => give('send', answerOf(request, draft))}
          >
            {t.sendAnswer}
          </Wide>
        </div>
      )}

      {!lapsed && request.choices.length > 0 && (
        <div className={pair === null ? 'pk-options' : 'pk-two'}>
          {(pair ?? request.choices).map((choice) =>
            button(choice, !asks && choice.id === primary?.id),
          )}
        </div>
      )}
      {lapsed && (
        <>
          <p className="pk-why">{t.closedMeanwhile}</p>
          <div className="pk-two">
            <Wide
              busy={sent === 'dismiss'}
              disabled={sent !== null}
              onPress={() => settle('dismiss')}
            >
              {t.dismissAsk}
            </Wide>
            {!asks && (
              <Wide
                main
                busy={sent === 'askAgain'}
                disabled={sent !== null}
                onPress={() => settle('askAgain')}
              >
                {t.askAgain}
              </Wide>
            )}
          </div>
        </>
      )}
    </div>
  );
}

interface QuestionPartProps {
  readonly question: Question;
  /** The card's title already asks it. */
  readonly headed: boolean;
  readonly draft: RequestDraft;
  readonly sent: string | null;
  readonly onDraft: (draft: RequestDraft) => void;
  /** An option is the answer by itself; null: it is one of what is sent. */
  readonly onPick: ((optionId: string) => void) | null;
}

function QuestionPart({ question, headed, draft, sent, onDraft, onPick }: QuestionPartProps) {
  const t = useStrings(threadStrings);
  const picks = draft.picks[question.id] ?? [];
  const secret = question.secret === true;
  return (
    <fieldset className="pk-question" disabled={sent !== null}>
      <legend className={headed ? 'sr-only' : undefined}>{question.prompt}</legend>
      {question.options.length > 0 && (
        <div className="pk-options">
          {question.options.map((option) => {
            const on = picks.includes(option.id);
            return (
              <button
                type="button"
                key={option.id}
                className="pk-button"
                data-on={on ? '' : undefined}
                aria-pressed={onPick === null ? on : undefined}
                aria-busy={sent === option.id || undefined}
                onClick={() =>
                  onPick === null
                    ? onDraft(togglePick(draft, question, option.id))
                    : onPick(option.id)
                }
              >
                {onPick === null && on && <Icon name="check" size={16} />}
                <span>
                  {option.label}
                  {option.hint !== null && option.hint !== '' && <small>{option.hint}</small>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {question.allowText && (
        <input
          className="pk-field"
          type={secret ? 'password' : 'text'}
          value={draft.texts[question.id] ?? ''}
          placeholder={
            secret ? t.secretAnswer : question.options.length > 0 ? t.ownAnswer : t.typeAnswer
          }
          aria-label={question.prompt}
          onChange={(event) => onDraft(setText(draft, question, event.currentTarget.value))}
        />
      )}
    </fieldset>
  );
}
