/**
 * The thread needs the person: an approval, a question, a plan to review.
 *
 * Everything the tool said stays in its own words: the title, the detail, and
 * above all its choices, in its order. The card adds only the keyboard
 * (Enter takes the plain "allow", Esc the tool's way out, digits pick options)
 * and never invents a choice the tool did not offer. Keys typed for somewhere
 * else are never an answer, and a question takes keys only on its own card.
 */
import { memo, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pathsFromFolder } from '../../../shared/paths';
import type {
  PersonRequest,
  Question,
  RequestAnswer,
  RequestChoice,
} from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { isModalOpen } from '../../ui/modal-state';
import { useThread } from './context';
import { DiffView, FieldsDetail, FileLink, GenericDetail, ToolDetailView } from './Detail';
import type { RequestItem } from './model';
import { Prose } from './Prose';
import {
  activeQuestion,
  answerOf,
  canSubmit,
  choiceAnswer,
  EMPTY_DRAFT,
  type KeyPlace,
  keyAction,
  mayTakeFocus,
  primaryChoice,
  type RequestDraft,
  setText,
  togglePick,
} from './request-keys';
import { threadStrings } from './strings';
import { WorkRow } from './Work';

/** The three cards are one set: each in a badge, and only the one that asks to allow is warm. */
const GLYPH: Readonly<Record<PersonRequest['type'], IconName>> = {
  approval: 'ask-waits',
  question: 'circle-help',
  plan: 'list-checks',
};

/** A press that was sent and not yet confirmed locks the card for this long at most. */
const SENT_HOLD_MS = 6000;

/** How long after a key in a field off the cards the person still counts as typing there. */
const TYPING_MS = 1500;
let typedAt = Number.NEGATIVE_INFINITY;

/** When the person last pressed a key in a text field that is not a request card's. */
if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && isEditable(target) && target.closest('.th-request') === null) {
        typedAt = performance.now();
      }
    },
    true,
  );
}

function typedRecently(): boolean {
  return performance.now() - typedAt < TYPING_MS;
}

/** How the person gave an answer: a press, or a key on the card. */
export type AnswerWay = 'press' | 'key';

/**
 * What an "always" choice will cover, when the tool's label does not already
 * say it: the command, the file, the address the request is about.
 */
export function scopeOf(request: PersonRequest, choice: RequestChoice): string | null {
  if (choice.role !== 'allowAlways') return null;
  const { detail } = request;
  const subject =
    detail === null
      ? null
      : detail.type === 'command'
        ? detail.command
        : detail.type === 'edit' || detail.type === 'read'
          ? detail.path
          : detail.type === 'fetch'
            ? detail.url
            : detail.type === 'search'
              ? detail.query
              : null;
  if (subject === null || subject.trim() === '') return null;
  const first = subject.trim().split('\n')[0] ?? '';
  if (choice.label.toLowerCase().includes(first.toLowerCase())) return null;
  return first;
}

/**
 * Whether the choices stand one under the other. They share one row while they all fit on it;
 * when they do not, a choice that wrapped alone under the others read as a line of text rather
 * than a choice, so then they all stand one per row, as they do in a narrow thread. The row is
 * measured with every choice on one line (`data-measure`, the note left out) whenever its width
 * or its words change, and once more when the fonts are in; nothing is measured in between.
 */
function useStacked(row: RefObject<HTMLElement | null>, words: string): boolean {
  const [stacked, setStacked] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words ask for another reading
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) return;
    let live = true;
    const measure = (): void => {
      if (!live) return;
      element.dataset.measure = '';
      const overflows = element.scrollWidth > element.clientWidth + 1;
      delete element.dataset.measure;
      setStacked(overflows);
    };
    measure();
    // Read in a fallback face, the words are another width once the interface's face arrives.
    if (document.fonts.status !== 'loaded') void document.fonts.ready.then(measure);
    let width = element.clientWidth;
    // Stacking changes the row's height, never its width: only a new width is read again.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      measure();
    });
    observer.observe(element);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [row, words]);
  return stacked;
}

function isEditable(element: Element): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

function RequestDetail({ request }: { readonly request: PersonRequest }) {
  const { detail } = request;
  if (detail === null) return null;
  if (detail.type === 'command') {
    // A title that already holds the whole command says it: the well would only say it again.
    const command = detail.command.trim();
    if (!command.includes('\n') && request.title.includes(command)) return null;
    return (
      <div className="th-well">
        <div className="th-well-command">
          <div className="th-command">{detail.command}</div>
        </div>
      </div>
    );
  }
  // A path the title already says is said once: the line under it would only repeat it.
  const said = (path: string): boolean => path.trim() !== '' && request.title.includes(path.trim());
  if (detail.type === 'edit') {
    return (
      <>
        {detail.patch !== null && detail.patch.trim() !== '' && <DiffView patch={detail.patch} />}
        {!said(detail.path) && (
          <div className="th-detail-line">
            <FileLink path={detail.path} />
          </div>
        )}
      </>
    );
  }
  if (detail.type === 'read' && said(detail.path)) return null;
  if (detail.type === 'fields') return <FieldsDetail detail={detail} />;
  if (detail.type === 'generic') {
    if (request.type !== 'plan') return <GenericDetail detail={detail} />;
    return (
      <div className="th-request-plan">
        <Prose text={detail.input} />
      </div>
    );
  }
  return <ToolDetailView detail={detail} />;
}

interface QuestionFieldProps {
  readonly question: Question;
  readonly draft: RequestDraft;
  readonly disabled: boolean;
  /** Digits go to this question: its options show their numbers. */
  readonly numbered: boolean;
  /** The card's head already asks it: the prompt only names the group. */
  readonly headed: boolean;
  readonly onDraft: (draft: RequestDraft) => void;
  readonly onFocus: (questionId: string) => void;
}

function QuestionField({
  question,
  draft,
  disabled,
  numbered,
  headed,
  onDraft,
  onFocus,
}: QuestionFieldProps) {
  const s = useStrings(threadStrings);
  const [shown, setShown] = useState(false);
  const picks = draft.picks[question.id] ?? [];
  const secret = question.secret === true;
  return (
    <fieldset className="th-question" disabled={disabled} onFocus={() => onFocus(question.id)}>
      <legend className={headed ? 'sr-only' : undefined}>{question.prompt}</legend>
      {question.options.map((option, index) => (
        <button
          key={option.id}
          type="button"
          // A row with a hint and a key, which a native radio or checkbox cannot be.
          {...{
            role: question.multiple ? 'checkbox' : 'radio',
            'aria-checked': picks.includes(option.id),
          }}
          className="th-option"
          onClick={() => onDraft(togglePick(draft, question, option.id))}
        >
          <span className="th-option-key" data-quiet={numbered ? undefined : ''} aria-hidden="true">
            {index + 1}
          </span>
          <span className="th-option-text">
            <span>{option.label}</span>
            {option.hint !== null && option.hint !== '' && <span>{option.hint}</span>}
          </span>
        </button>
      ))}
      {question.allowText && (
        <div className="th-request-field">
          <Input
            size={32}
            type={secret && !shown ? 'password' : 'text'}
            value={draft.texts[question.id] ?? ''}
            placeholder={
              secret ? s.secretAnswer : question.options.length > 0 ? s.ownAnswer : s.typeAnswer
            }
            aria-label={question.prompt}
            data-question={question.id}
            onChange={(event) => onDraft(setText(draft, question, event.currentTarget.value))}
            trailing={
              secret ? (
                <IconButton
                  label={shown ? s.hideSecret : s.showSecret}
                  icon={shown ? 'eye-off' : 'eye'}
                  size={24}
                  tooltipSide="top"
                  onClick={() => setShown((value) => !value)}
                />
              ) : undefined
            }
          />
        </div>
      )}
    </fieldset>
  );
}

export interface RequestCardProps {
  readonly request: PersonRequest;
  /** Sends the person's decision, and how they gave it. Without it the card can be read only. */
  readonly onAnswer?: (answer: RequestAnswer, via: AnswerWay) => void;
  /**
   * This card owns Enter, Esc and the digits (unless the person is typing
   * somewhere else). Give it to one card at a time: the latest one waiting.
   */
  readonly keyboard?: boolean;
  /** Takes the focus when it appears, so the keys work at once. */
  readonly autoFocus?: boolean;
}

/**
 * A request while it waits: title, detail in a well, the tool's choices as
 * buttons. Once settled it is one quiet line.
 */
export const RequestCard = memo(function RequestCard({
  request,
  onAnswer,
  keyboard = true,
  autoFocus = false,
}: RequestCardProps) {
  const s = useStrings(threadStrings);
  const thread = useThread();
  const cwd = thread.cwd ?? null;
  const openLevel = request.type === 'approval' ? thread.actions.onOpenLevel : undefined;
  const root = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<RequestDraft>(EMPTY_DRAFT);
  const [note, setNote] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const pending = request.state === 'pending';
  const primary = primaryChoice(request);
  const canDecline = request.choices.some((choice) => choice.role === 'deny');
  const asks = request.questions.length > 0;
  const ready = canSubmit(request, draft);
  const digits = activeQuestion(request, draft, focused);

  // The host answers a press by changing the request; until then the card is locked, briefly.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed request unlocks the card
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(false), SENT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [sent, request]);

  const send = (answer: RequestAnswer, via: AnswerWay): void => {
    if (onAnswer === undefined || sent || !pending) return;
    setSent(true);
    onAnswer(answer, via);
    // A secret leaves the page the moment it is sent.
    if (request.questions.some((question) => question.secret === true)) setDraft(EMPTY_DRAFT);
  };
  const choose = (choice: RequestChoice, via: AnswerWay): void =>
    send(choiceAnswer(choice, note), via);
  const submit = (via: AnswerWay): void => {
    if (ready) send(answerOf(request, draft), via);
  };

  const latest = useRef({ request, draft, focused, note, choose, submit });
  latest.current = { request, draft, focused, note, choose, submit };

  useEffect(() => {
    if (!pending || !keyboard || onAnswer === undefined) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || isModalOpen()) return;
      const card = root.current;
      const target = event.target instanceof Element ? event.target : null;
      if (card === null) return;
      const inside = target !== null && card.contains(target);
      const typing = target !== null && isEditable(target);
      // Someone typing elsewhere (the composer) keeps their keys.
      if (!inside && typing) return;
      if (!inside && target?.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      const now = latest.current;
      const inNote = inside && target instanceof HTMLInputElement && 'note' in target.dataset;
      if (event.key === 'Enter') {
        // A focused button or link takes its own Enter.
        if (target?.closest('button, a[href]') != null) return;
        if (inNote) {
          const decline = now.request.choices.find((choice) => choice.role === 'deny');
          if (decline === undefined || now.note.trim() === '') return;
          event.preventDefault();
          now.choose(decline, 'key');
          return;
        }
      }
      const place: KeyPlace = inside ? (typing ? 'cardText' : 'card') : 'outside';
      const action = keyAction(now.request, event.key, {
        place,
        typingElsewhere: !inside && (typing || typedRecently()),
        focusedQuestion: now.focused,
        draft: now.draft,
        modified: event.ctrlKey || event.metaKey || event.altKey,
      });
      if (action.type === 'none') return;
      event.preventDefault();
      if (action.type === 'submit') now.submit('key');
      else if (action.type === 'choose') {
        const choice = now.request.choices.find((entry) => entry.id === action.choiceId);
        if (choice !== undefined) now.choose(choice, 'key');
      } else {
        const question = now.request.questions.find((entry) => entry.id === action.questionId);
        if (question !== undefined) setDraft(togglePick(now.draft, question, action.optionId));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pending, keyboard, onAnswer]);

  const stacked = useStacked(
    actions,
    [
      s.sendAnswer,
      ...request.choices.map((choice) => `${choice.label} ${scopeOf(request, choice) ?? ''}`),
    ].join('\n'),
  );

  const typed = asksOnlyText(request);
  useEffect(() => {
    if (!autoFocus || !pending) return;
    const card = root.current;
    if (card === null) return;
    // Never from where the person types.
    const active = document.activeElement;
    const typingInField = active !== null && !card.contains(active) && isEditable(active);
    if (!mayTakeFocus({ typingInField, typedRecently: typedRecently() })) return;
    const field = card.querySelector<HTMLElement>('input[data-question]');
    (typed && field !== null ? field : card).focus({ preventScroll: true });
  }, [autoFocus, pending, typed]);

  if (!pending) {
    const item: RequestItem = {
      kind: 'request',
      id: request.id,
      seq: 0,
      turnId: null,
      at: 0,
      request,
    };
    return <SettledRequest item={item} />;
  }

  const locked = sent || onAnswer === undefined;
  // One question is the card's own title: a title above it would only announce it.
  const [only] = request.questions;
  const sole =
    request.type === 'question' && request.questions.length === 1 && only?.prompt.trim() !== ''
      ? only
      : undefined;
  return (
    <section
      ref={root}
      className="th-request"
      tabIndex={-1}
      aria-label={request.title}
      data-type={request.type}
    >
      <header className="th-request-head">
        <span className="th-request-mark">
          <Icon name={GLYPH[request.type]} size={14} />
        </span>
        {sole !== undefined ? (
          <span>{sole.prompt}</span>
        ) : (
          // Paths under the thread's folder are written from it; the whole title is on hover,
          // and a site named by its host keeps its full address there.
          <span
            title={
              request.address ??
              (pathsFromFolder(request.title, cwd) === request.title ? undefined : request.title)
            }
          >
            {pathsFromFolder(request.title, cwd)}
          </span>
        )}
      </header>
      <RequestDetail request={request} />
      {request.questions.map((question) => (
        <QuestionField
          key={question.id}
          question={question}
          draft={draft}
          disabled={locked}
          numbered={digits?.id === question.id}
          headed={sole !== undefined}
          onDraft={setDraft}
          onFocus={setFocused}
        />
      ))}
      {(asks || request.choices.length > 0) && (
        <div ref={actions} className="th-request-actions" data-stack={stacked ? '' : undefined}>
          {asks && (
            <Button
              variant="primary"
              size={28}
              disabled={locked || !ready}
              onClick={() => submit('press')}
            >
              {s.sendAnswer}
            </Button>
          )}
          {request.choices.map((choice) => {
            const scope = scopeOf(request, choice);
            return (
              <Button
                key={choice.id}
                size={28}
                // The way out stays quiet when the choices stack, so it never looks like the
                // outlined choice above it; a card that moves money has no filled choice at all.
                variant={
                  !asks && choice.id === primary?.id
                    ? 'primary'
                    : choice.role === 'deny' || choice.dismisses === true
                      ? 'quiet'
                      : 'outline'
                }
                disabled={locked}
                onClick={() => choose(choice, 'press')}
              >
                {choice.label}
                {scope !== null && (
                  <span className="th-scope-text">{pathsFromFolder(scope, cwd)}</span>
                )}
              </Button>
            );
          })}
          {canDecline && (
            <Input
              size={28}
              fieldClassName="th-request-note"
              value={note}
              disabled={locked}
              placeholder={s.insteadPlaceholder}
              aria-label={s.insteadPlaceholder}
              data-note=""
              onChange={(event) => setNote(event.currentTarget.value)}
              // Where the card takes no keys of its own, Enter in the words still declines with them.
              onKeyDown={(event) => {
                if (keyboard || event.key !== 'Enter' || note.trim() === '') return;
                const decline = request.choices.find((choice) => choice.role === 'deny');
                if (decline === undefined) return;
                event.preventDefault();
                choose(decline, 'key');
              }}
            />
          )}
        </div>
      )}
      {openLevel !== undefined && (
        // One quiet way out to where the level is set: not a third choice. Drawn in the head's
        // row, written last: the focus reaches the answers first, and nothing that puts the
        // focus on a card lands here.
        <Button
          size={24}
          variant="quiet"
          icon="sliders"
          className="th-request-level"
          data-action="open-level"
          onClick={openLevel}
        >
          {s.openLevel}
        </Button>
      )}
    </section>
  );
});

function asksOnlyText(request: PersonRequest): boolean {
  const [only] = request.questions;
  return request.questions.length === 1 && only !== undefined && only.options.length === 0;
}

/** A settled request: "Allowed · Run git status?". Opens to what was asked, when there was a detail. */
export function SettledRequest({ item }: { readonly item: RequestItem }) {
  return <WorkRow node={{ item, children: [] }} />;
}
