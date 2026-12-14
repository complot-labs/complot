/**
 * The exchange that floats over the foot of the page after a send from the
 * field under it: the message just sent and the agent's answer as it arrives,
 * one exchange at a time. The page never moves for it: main stops drawing the
 * page's foot where it floats (`foot` of the place message), and the page
 * keeps its size. A while after the answer ended it steps back to one quiet
 * line, which brings it back under the pointer or on a click. The step the
 * agent is on is the pill's, right under it: it is not said here again.
 *
 * The page's lower edge moves twice an exchange: at the send, to the whole
 * height the card will have (the lines the room gives, `answerLines`), and
 * when it steps back. The answer streams inside that height; a second send's
 * words take the first one's place in it, the old ones gone before the new
 * ones come.
 */
import { type FocusEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { QueuedMessage } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { threadStrings } from '../../thread/strings';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { useConversation } from '../conversation';
import {
  type Answer,
  answerLines,
  answerOf,
  HOVER_GRACE_MS,
  plainAnswer,
  type Sent,
  STEP_BACK_MS,
} from './exchange';
import { computerStrings } from './strings';

/** One send from the field under the page. */
export interface ExchangeEntry extends Sent {
  /** Grows by one with every send: a new exchange takes the place of the one before. */
  readonly key: number;
}

/** Between the page's cut edge and the exchange: the page is not drawn right up to it. */
const FOOT_GAP = 8;

type Phase = 'full' | 'fading' | 'quiet';

/** A duration token's value now, in milliseconds. */
function tokenMs(style: CSSStyleDeclaration, name: string): number {
  const raw = style.getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  return raw.endsWith('ms') ? value : value * 1000;
}

/**
 * How long its words take to fade out, as the stylesheet times it: the swap's time, and never
 * less than a closing surface's, so the words that go are seen going after a key too (the
 * keyboard takes the swap's time to nothing and keeps a short exit). Timed, not read from the
 * animation's end, which a fade of no length does not always say.
 */
function fadeMs(element: Element | null): number {
  if (element === null) return 180;
  const style = getComputedStyle(element);
  return Math.max(tokenMs(style, '--dur-swap'), tokenMs(style, '--dur-exit'));
}

function queuedOf(queued: readonly QueuedMessage[], sent: Sent): QueuedMessage | null {
  return queued.find((message) => message.text.trim() === sent.text.trim()) ?? null;
}

export function StageExchange({
  agent,
  threadId,
  queued,
  entry,
  leaving,
  holding,
  onLeft,
  onReadAll,
  onFoot,
}: {
  readonly agent: Agent;
  /** The conversation the field writes to; `null` before its first message. */
  readonly threadId: string | null;
  /** Messages waiting for the running turn to end. */
  readonly queued: readonly QueuedMessage[];
  readonly entry: ExchangeEntry;
  /** The exchange it replaces, fading out over it. */
  readonly leaving: ExchangeEntry | null;
  /** The person holds the page: stepped back, nothing of it covers the page's foot. */
  readonly holding: boolean;
  readonly onLeft: () => void;
  /**
   * The conversation beside the page, at this answer (`sentId`, its message in the
   * conversation): a long answer, or what it made.
   */
  readonly onReadAll: (sentId: string | null) => void;
  /** The height at the page's foot it floats over, page edge to page edge. */
  readonly onFoot: (height: number) => void;
}) {
  const c = useStrings(computerStrings);
  const { items } = useConversation(threadId);
  const answer = answerOf(items, entry);
  const windowShown = useWindowVisibility() !== 'hidden';

  const [seen, setSeen] = useState(entry.key);
  const [phase, setPhase] = useState<Phase>('full');
  const [byHover, setByHover] = useState(false);
  const [round, setRound] = useState(0);
  const [pointer, setPointer] = useState(false);
  const [focused, setFocused] = useState(false);
  // The one before had already stepped back to its quiet line: no words of it are left to fade.
  const [gone, setGone] = useState<number | null>(null);
  // A new send: its exchange starts whole, whatever the one before had become.
  if (seen !== entry.key) {
    setSeen(entry.key);
    if (phase === 'quiet' && leaving !== null) setGone(leaving.key);
    setPhase('full');
    setByHover(false);
  }
  const fadingOut = leaving !== null && leaving.key !== gone ? leaving : null;
  const inside = pointer || focused;
  const ended = answer.ended !== null;
  // A while after the answer ended it steps back; never while the pointer or the keyboard is in
  // it, and the time runs only while the window is shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` starts the time again
  useEffect(() => {
    if (!ended || phase !== 'full' || inside || !windowShown) return;
    const timer = window.setTimeout(
      () => setPhase('fading'),
      byHover ? HOVER_GRACE_MS : STEP_BACK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [ended, phase, inside, windowShown, byHover, round]);

  // Fading, the words go, then the one quiet line comes.
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (phase !== 'fading') return;
    const timer = window.setTimeout(() => setPhase('quiet'), fadeMs(root));
    return () => window.clearTimeout(timer);
  }, [phase, root]);
  // The exchange it replaced goes once its words have faded (at once, stepped back already).
  const left = useRef(onLeft);
  left.current = onLeft;
  const leavingKey = leaving?.key ?? null;
  useEffect(() => {
    if (leavingKey === null) return;
    const timer = window.setTimeout(() => left.current(), leavingKey === gone ? 0 : fadeMs(root));
    return () => window.clearTimeout(timer);
  }, [leavingKey, gone, root]);

  const bringBack = (hover: boolean): void => {
    setPhase('full');
    setByHover(hover);
    if (!hover) setRound((before) => before + 1);
  };

  // The height it floats over at the page's foot: main stops drawing the page there. Whole, the
  // card's height is set by the room alone, not by the answer: the band with no line of answer,
  // then as many lines as leave the page two thirds of its height.
  useLayoutEffect(() => {
    const box = root?.parentElement;
    if (root == null || box == null) return;
    let last = -1;
    const measure = (): void => {
      const room = box.clientHeight;
      if (root.dataset.phase !== 'quiet') {
        root.style.setProperty('--ag-cs-lines', '0');
        const chrome = room - root.offsetTop + FOOT_GAP;
        const line = Number.parseFloat(getComputedStyle(root).lineHeight);
        root.style.setProperty('--ag-cs-lines', String(answerLines(room, chrome, line)));
      }
      const height = Math.max(0, Math.ceil(room - root.offsetTop) + FOOT_GAP);
      if (height === last) return;
      last = height;
      onFoot(height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(box);
    return () => {
      observer.disconnect();
      onFoot(0);
    };
  }, [root, onFoot]);

  // Stepped back while the person holds the page: nothing of it covers the page they work on.
  if (phase === 'quiet' && holding && fadingOut === null) return null;
  const quiet = phase === 'quiet';
  return (
    <section
      ref={setRoot}
      className="ag-cs-exchange ui-glass"
      data-phase={quiet ? 'quiet' : 'full'}
      aria-label={c.exchange}
      onPointerEnter={() => {
        setPointer(true);
        if (phase === 'quiet') bringBack(true);
      }}
      onPointerLeave={() => setPointer(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      {fadingOut !== null ? (
        // The words it replaces leave first; the new ones come once they are gone, so two
        // lines are never drawn on one baseline (after a key as after a click).
        <div
          key={`left-${fadingOut.key}`}
          className="ag-cs-x"
          data-leaving=""
          aria-hidden="true"
          inert
        >
          <Lines
            agent={agent}
            sent={fadingOut}
            answer={answerOf(items, fadingOut)}
            waiting={null}
            threadId={threadId}
            onReadAll={onReadAll}
          />
        </div>
      ) : (
        <div
          key={`${entry.key}-${quiet ? 'quiet' : 'full'}`}
          className="ag-cs-x"
          data-fading={phase === 'fading' ? '' : undefined}
        >
          {quiet ? (
            <button
              type="button"
              className="ag-cs-x-recall"
              data-action="show-answer"
              title={c.showAnswer}
              onClick={() => bringBack(false)}
            >
              <AgentFace agent={agent} size={16} still />
              <span className="ag-cs-x-one">
                {plainAnswer(answer.words).text.split('\n')[0] || entry.text}
              </span>
              {/* It opens again: the glyph the app gives what opens upward. */}
              <Icon name="chevron-up" size={12} />
            </button>
          ) : (
            <Lines
              agent={agent}
              sent={entry}
              answer={answer}
              waiting={answer.started ? null : queuedOf(queued, entry)}
              threadId={threadId}
              onReadAll={onReadAll}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** What the answer made besides words, and the one action to read it whole. */
function More({
  pictures,
  files,
  onRead,
}: {
  readonly pictures: number;
  readonly files: number;
  readonly onRead?: () => void;
}) {
  const c = useStrings(computerStrings);
  return (
    <>
      {pictures > 0 && (
        <span className="ag-cs-x-made">
          <Icon name="image" size={14} />
          {c.pictures(pictures)}
        </span>
      )}
      {files > 0 && (
        <span className="ag-cs-x-made">
          <Icon name="file" size={14} />
          {c.files(files)}
        </span>
      )}
      <Button
        size={24}
        variant="quiet"
        icon="messages-square"
        data-action={onRead === undefined ? undefined : 'whole-answer'}
        onClick={onRead}
      >
        {c.wholeAnswer}
      </Button>
    </>
  );
}

/**
 * The exchange whole: what was sent, and the answer in the lines the room gives. Cut, the
 * action that opens the conversation at this answer ends the last line.
 */
function Lines({
  agent,
  sent,
  answer,
  waiting,
  threadId,
  onReadAll,
}: {
  readonly agent: Agent;
  readonly sent: Sent;
  readonly answer: Answer;
  /** Its message waits in the queue behind the running turn. */
  readonly waiting: QueuedMessage | null;
  readonly threadId: string | null;
  readonly onReadAll: (sentId: string | null) => void;
}) {
  const c = useStrings(computerStrings);
  const t = useStrings(threadStrings);
  const plain = plainAnswer(answer.words);
  const words = plain.text;
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [paragraph, setParagraph] = useState<HTMLParagraphElement | null>(null);
  const [clamped, setClamped] = useState(false);
  // Cut: the words run past the lines the room gives. Read from the words' own height, which
  // the room for the action only makes taller, so it never comes and goes.
  useLayoutEffect(() => {
    if (area === null || paragraph === null) return;
    const measure = (): void =>
      setClamped(paragraph.getBoundingClientRect().height > area.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [area, paragraph]);
  const { pictures, files } = answer.media;
  const made = pictures + files > 0;
  // Cut by the room, code left out, or something made: the whole of it is in the conversation.
  const more = made || clamped || plain.cut;
  const endWords =
    words === '' && answer.ended === 'interrupted'
      ? t.turnInterrupted
      : words === '' && answer.ended === 'failed'
        ? t.failed
        : null;
  const sendNow = (): void => {
    if (waiting === null || threadId === null) return;
    void host.call('sessions.sendQueued', { threadId, queuedId: waiting.id }).catch(fail);
  };
  return (
    <>
      <p className="ag-cs-x-line" data-who="person">
        <Icon name="arrow-up" size={14} />
        <span className="sr-only">{c.sent}</span>
        <span className="ag-cs-x-sent" title={sent.text}>
          {sent.text}
        </span>
      </p>
      {waiting !== null ? (
        <p className="ag-cs-x-line" data-who="queue">
          <Icon name="corner-down-left" size={14} />
          <span className="ag-cs-x-note">{c.queued}</span>
          <Button size={24} variant="quiet" data-action="send-now" onClick={sendNow}>
            {t.sendQueuedNow}
          </Button>
        </p>
      ) : (
        (words !== '' || endWords !== null || made) && (
          <div className="ag-cs-x-line" data-who="agent">
            <AgentFace agent={agent} size={16} still />
            <div ref={setArea} className="ag-cs-x-answer">
              {more && (
                <>
                  <span className="ag-cs-x-lift" aria-hidden="true" />
                  <span className="ag-cs-x-more ag-cs-x-room" aria-hidden="true" inert>
                    <More pictures={pictures} files={files} />
                  </span>
                </>
              )}
              {words !== '' && (
                <p ref={setParagraph} className="ag-cs-x-words">
                  {words}
                </p>
              )}
              {endWords !== null && <p className="ag-cs-x-note">{endWords}</p>}
              {more && (
                <span className="ag-cs-x-more">
                  <More pictures={pictures} files={files} onRead={() => onReadAll(answer.sentId)} />
                </span>
              )}
            </div>
          </div>
        )
      )}
    </>
  );
}
