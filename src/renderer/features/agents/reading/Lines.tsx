/**
 * The lines of an agent's conversation that are not its words: what started a
 * turn the person did not type, what it told the person, and the end of a
 * routine or a watch. Each is one line in the existing language of the room;
 * what stands behind it opens on a press.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Item, TurnSummary } from '../../../../shared/sessions';
import { withoutFinalPeriod } from '../../../../shared/wording';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon, type IconName } from '../../../ui/Icon';
import { StateMark } from '../../../ui/StateMark';
import { useThread } from '../../thread/context';
import { threadStrings } from '../../thread/strings';
import { AgentAside } from '../aside';
import { clock } from '../format';
import type { RowPlace } from '../model';
import { agentsStrings } from '../strings';
import { useArrival } from './arrival';
import type { QuietFold } from './fold';
import { readingStrings } from './strings';

// -------------------------------------------------------------- what started it

export interface TriggerLineProps {
  /** The kind's glyph, or a face (another agent's): what started the turn, at a glance. */
  readonly glyph: IconName | ReactNode;
  /** Its name: the routine's, the watch's ("Mail · 3 new"), the sender's caption. */
  readonly name: string;
  /** What came, when it says more than the name ("3 new"); a block says its count instead. */
  readonly what?: string | null;
  /** When it started the turn. Left out when a fold says its span instead. */
  readonly at?: number;
  /** Runs folded behind this one that had nothing to tell. */
  readonly fold?: QuietFold | null;
  /** What changed, in one line ("1 – 0 → 2 – 0"): first behind the line. */
  readonly change?: string | null;
  /** What the turn was told: behind the line, never open by default. */
  readonly said?: string | null;
  /** The way to what started it ("Open the routine"). */
  readonly open?: { readonly label: string; readonly run: () => void } | null;
  /** Remembers whether the person opened it, across unmounts. */
  readonly openKey?: string;
  readonly marker?: string;
  /** It arrived while the room was open: its words rise into place. */
  readonly enter?: boolean;
  /** `data-*` attributes on the row, for a caller that names what it stands for. */
  readonly data?: Readonly<Record<`data-${string}`, string>>;
}

const SHOWN_AT_FIRST = 5;
const SHOWN_MORE = 20;

/** The time of a line, as the room writes it. */
function Clock({ at }: { readonly at: number }) {
  const language = useLanguage();
  return (
    <time className="ab-time" dateTime={new Date(at).toISOString()}>
      {clock(at, language)}
    </time>
  );
}

/** Text that is a few lines at most, with a way to see the whole of it. */
function Clamped({ text }: { readonly text: string }) {
  const r = useStrings(readingStrings);
  const box = useRef<HTMLParagraphElement>(null);
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || whole) return;
    setCut(element.scrollHeight > element.clientHeight + 1);
  }, [whole]);
  return (
    <div className="ab-said">
      <p ref={box} className="ab-said-text" data-whole={whole ? '' : undefined}>
        {text}
      </p>
      {(cut || whole) && (
        <button type="button" className="ab-said-more" onClick={() => setWhole(!whole)}>
          {whole ? r.showLess : r.showAll}
        </button>
      )}
    </div>
  );
}

/** The earlier quiet runs of a block: when each ran and what the agent said, a few at a time. */
function Earlier({ fold }: { readonly fold: QuietFold }) {
  const r = useStrings(readingStrings);
  const [shown, setShown] = useState(SHOWN_AT_FIRST);
  // In the conversation's direction: oldest first, the one right before the answer below last;
  // older ones come in above.
  const total = fold.earlier.length;
  const runs = fold.earlier.slice(Math.max(0, total - shown));
  const left = total - runs.length;
  return (
    <ol className="ab-earlier">
      {left > 0 && (
        <li>
          <button
            type="button"
            className="ab-said-more"
            onClick={() => setShown(shown + SHOWN_MORE)}
          >
            {r.showEarlier(Math.min(left, SHOWN_MORE))}
          </button>
        </li>
      )}
      {runs.map((run) => (
        <li key={run.id} className="ab-earlier-run">
          <Clock at={run.at} />
          <span className="ab-earlier-said">{run.answer ?? ''}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * One line for whatever started a turn the person did not type: a glyph for its kind, its
 * name, the time. A block of quiet runs says how many and since when. The rest (what the
 * turn was told, the earlier answers, the way to the routine) is behind it.
 */
export function TriggerLine({
  glyph,
  name,
  what = null,
  at,
  fold = null,
  change = null,
  said = null,
  open = null,
  openKey,
  marker,
  enter = false,
  data,
}: TriggerLineProps) {
  const r = useStrings(readingStrings);
  const language = useLanguage();
  const [opened, setOpened] = useState(() =>
    openKey === undefined ? false : remembered.has(openKey),
  );
  const toggle = (next: boolean): void => {
    if (openKey !== undefined) {
      if (next) remembered.add(openKey);
      else remembered.delete(openKey);
    }
    setOpened(next);
  };
  const hasMore =
    (change !== null && change !== '') ||
    (said !== null && said.trim() !== '') ||
    fold !== null ||
    open !== null;
  // One shape for every kind: its name, then what (how many), then when, a dot apart.
  const counted = fold !== null && fold.count > 1;
  const head = (
    <>
      {typeof glyph === 'string' ? <Icon name={glyph as IconName} size={12} /> : glyph}
      <span className="ab-marker-name">{name}</span>
      {(counted || what !== null) && (
        <span className="ab-marker-what">
          <i aria-hidden="true">·</i>
          <span className="ab-marker-count">
            {counted && fold !== null
              ? marker === 'watch'
                ? r.quietWakes(fold.count)
                : r.checks(fold.count)
              : what}
          </span>
        </span>
      )}
      {counted && fold !== null ? (
        <span className="ab-marker-since">
          <i aria-hidden="true">·</i>
          <span className="ab-marker-when">{r.since(clock(fold.since, language))}</span>
        </span>
      ) : (
        at !== undefined && (
          <>
            <i aria-hidden="true">·</i>
            <Clock at={at} />
          </>
        )
      )}
    </>
  );
  if (!hasMore) {
    return (
      <div
        {...data}
        className="ab-row ab-marker"
        data-marker={marker}
        data-enter={enter ? '' : undefined}
      >
        <span className="ab-marker-chip">{head}</span>
      </div>
    );
  }
  return (
    <Collapsible.Root
      {...data}
      open={opened}
      onOpenChange={toggle}
      className="ab-row ab-marker"
      data-marker={marker}
      data-fold={fold !== null ? '' : undefined}
      data-enter={enter ? '' : undefined}
    >
      <Collapsible.Trigger className="ab-marker-chip">
        {head}
        <Icon name="chevron-down" size={12} className="ab-marker-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Panel className="th-panel ab-marker-panel">
        <div className="ab-behind">
          {change !== null && change !== '' && <p className="ab-behind-change">{change}</p>}
          {said !== null && said.trim() !== '' && <Clamped text={said} />}
          {fold !== null && fold.earlier.length > 0 && <Earlier fold={fold} />}
          {open !== null && (
            <button type="button" className="ab-said-more" onClick={open.run}>
              {open.label}
            </button>
          )}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** Lines the person opened, by key, for as long as the window lives. */
const remembered = new Set<string>();

// ------------------------------------------------------------- what it told you

/** A notification the agent sent: a bell and the same words the system notification carried. */
export function NotifyLine({
  item,
  place,
}: {
  readonly item: Extract<Item, { kind: 'notice' }>;
  readonly place: RowPlace;
}) {
  const r = useStrings(readingStrings);
  const enter = useArrival(item);
  const { notice } = item;
  const unseen = notice.code === 'off' ? r.notShownOff : notice.code === 'none' ? r.notShown : null;
  return (
    <AgentAside place={place} enter={enter}>
      <div className="ab-told" data-unseen={unseen === null ? undefined : ''}>
        <Icon name={unseen === null ? 'bell' : 'bell-off'} size={14} className="ab-told-glyph" />
        <span className="ab-told-text">
          <span className="sr-only">{r.notification}: </span>
          {notice.text}
        </span>
        {unseen !== null && <span className="ab-told-unseen">{unseen}</span>}
      </div>
    </AgentAside>
  );
}

/**
 * A reminder that came due: news for the person, so a bell and its words in the first ink,
 * beside the agent that keeps it, with its time in the time column.
 */
export function ReminderLine({
  item,
  text,
  place,
}: {
  readonly item: Extract<Item, { kind: 'user' }>;
  readonly text: string;
  readonly place: RowPlace;
}) {
  const r = useStrings(readingStrings);
  const enter = useArrival(item);
  return (
    <AgentAside place={place} enter={enter}>
      <div className="ab-told ab-reminder" data-reminder="">
        <Icon name="bell" size={14} className="ab-told-glyph" />
        <span className="ab-told-text">
          <span className="sr-only">{r.reminder}: </span>
          {text.trim()}
        </span>
        <Clock at={item.at} />
      </div>
    </AgentAside>
  );
}

/** A password the agent was stopped from typing: said at once, in the app's words. */
export function RefusedLine({
  item,
  place,
}: {
  readonly item: Extract<Item, { kind: 'notice' }>;
  readonly place: RowPlace;
}) {
  const s = useStrings(agentsStrings);
  const enter = useArrival(item);
  return (
    <AgentAside place={place} enter={enter}>
      <div className="ab-told" data-refused="">
        <Icon name="lock" size={14} className="ab-told-glyph" />
        <span className="ab-told-text">{s.didRefuseCredential}</span>
      </div>
    </AgentAside>
  );
}

// ------------------------------------------------------------------ its end

export interface EndedLineProps {
  /** The notice it stands for: its arrival rises into place. */
  readonly item: { readonly id: string; readonly seq: number };
  readonly kind: 'routine' | 'watch';
  /** Its kind's glyph: a routine's clock, or what the watch follows. */
  readonly glyph: IconName;
  readonly name: string;
  readonly reason: string;
  readonly at: number;
  readonly place: RowPlace;
  /** Its Start again, wide or as its glyph; left out where it cannot be (it was deleted, or it runs again). */
  readonly start?: ((narrow: boolean) => ReactNode) | null;
  /** Its time is said: not when the mark that started its turn says the same minute. */
  readonly timed?: boolean;
}

/**
 * A routine or a watch that ended, the one shape of an end whoever ended it: its glyph,
 * "Ended · Bet check", why (once, from a capital), Start again and the time. Start
 * again and the time keep the first line's end; the reason follows the name on that line, or
 * wraps whole under it (no dot left at a line's end). Under 420 px Start again is its glyph.
 */
export function EndedLine({
  item,
  kind,
  glyph,
  name,
  reason,
  at,
  place,
  start = null,
  timed = true,
}: EndedLineProps) {
  const r = useStrings(readingStrings);
  const enter = useArrival(item);
  // After a middle dot a reason ends with no period of its own (an older end may carry one).
  const said = reason.trim().replace(/(?<!\.)\.$/u, '');
  return (
    <AgentAside place={place} enter={enter}>
      <div className="ab-ended" data-kind={kind}>
        <Icon name={glyph} size={14} className="ab-told-glyph" />
        <span className="ab-ended-main">
          <span className="ab-ended-text">
            <span className="ab-ended-name">
              {kind === 'watch' ? r.stoppedWatching(name) : r.ended(name)}
            </span>
            {said !== '' && (
              <span className="ab-ended-reason">
                <i aria-hidden="true">·</i>
                <span>{fromCapital(said)}</span>
              </span>
            )}
          </span>
          {(start !== null || timed) && (
            <span className="ab-ended-side">
              {start !== null && (
                <>
                  <span className="ab-ended-wide">{start(false)}</span>
                  <span className="ab-ended-narrow">{start(true)}</span>
                </>
              )}
              {timed && <Clock at={at} />}
            </span>
          )}
        </span>
      </div>
    </AgentAside>
  );
}

/** A reason said as a sentence starts with a capital ("The package arrived"). */
const fromCapital = (text: string): string =>
  text.length === 0 ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1);

// --------------------------------------------------------- is it still wanted

export type LifeAnswer = 'keep' | 'end';

/**
 * How the person's answer to "Keep it?" reaches the engine. The schedule's engine registers
 * it; until something does, the card offers no choice it could not carry out.
 */
export type LifeAnswerer = (
  subject: { readonly kind: 'routine' | 'watch'; readonly id: string; readonly noticeId: string },
  answer: LifeAnswer,
) => Promise<void>;

let answerer: LifeAnswerer | null = null;

export function answerLifeWith(next: LifeAnswerer | null): void {
  answerer = next;
}

export interface KeepOrEndCardProps {
  readonly item: { readonly id: string; readonly seq: number; readonly at: number };
  readonly kind: 'routine' | 'watch';
  readonly id: string;
  readonly name: string;
  /** Its kind's glyph: a routine's clock, or what the watch follows. */
  readonly glyph?: IconName;
  /** Why the agent asks, in the person's terms. */
  readonly reason: string;
  /** How it was answered; `null` while it stands. */
  readonly answer: LifeAnswer | null;
  /** The agent's words right above it say why: the card only asks. */
  readonly explained?: boolean;
  readonly place: RowPlace;
  /** Answered End, it is an end like any other: with its Start again. */
  readonly start?: ((narrow: boolean) => ReactNode) | null;
}

/**
 * The agent asks whether a temporary routine (or watch) that outlived its reason is still
 * wanted: a request card with two choices, Keep and End. Answered, it is one settled line.
 */
export function KeepOrEndCard({
  item,
  kind,
  id,
  name,
  glyph = kind === 'watch' ? 'inbox' : 'alarm-clock',
  reason,
  answer,
  explained = false,
  place,
  start = null,
}: KeepOrEndCardProps) {
  const r = useStrings(readingStrings);
  const enter = useArrival(item);
  const noticeId = item.id;
  const [sent, setSent] = useState<LifeAnswer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const settled = answer ?? sent;
  const asks = kind === 'watch' ? r.stillWatching(name) : r.stillWanted(name);
  if (settled === 'end') {
    return (
      <EndedLine
        item={item}
        kind={kind}
        glyph={glyph}
        name={name}
        reason={r.endedByYou}
        at={item.at}
        place={place}
        start={start}
      />
    );
  }
  if (settled !== null) {
    return (
      <AgentAside place={place} enter={enter}>
        <div className="th-row" data-settled="">
          <span className="th-row-lead">
            <Icon name="check" size={14} className="th-glyph" />
          </span>
          <span className="th-row-name">{r.kept}</span>
          <i aria-hidden="true">·</i>
          <span className="th-row-target">{name}</span>
        </div>
      </AgentAside>
    );
  }
  const choose = (choice: LifeAnswer): void => {
    if (answerer === null) return;
    setSent(choice);
    setFailed(null);
    answerer({ kind, id, noticeId }, choice).catch((error: unknown) => {
      setSent(null);
      setFailed(error instanceof Error ? error.message : String(error));
    });
  };
  return (
    <AgentAside place={place} enter={enter}>
      <section className="th-request ab-keep" aria-label={asks} data-life="" data-kind={kind}>
        <header className="th-request-head">
          <span className="th-request-mark">
            <Icon name={glyph} size={14} />
          </span>
          <span>{asks}</span>
        </header>
        {!explained && reason.trim() !== '' && <p className="ab-keep-why">{reason}</p>}
        {failed !== null && <p className="ab-keep-failed">{failed}</p>}
        {answerer !== null && (
          <div className="th-request-actions">
            <Button size={28} variant="primary" data-choice="keep" onClick={() => choose('keep')}>
              {r.keep}
            </Button>
            <Button size={28} variant="outline" data-choice="end" onClick={() => choose('end')}>
              {r.end}
            </Button>
          </div>
        )}
      </section>
    </AgentAside>
  );
}

// ------------------------------------------------------------------ failure

export interface FailureLineProps {
  readonly summary: TurnSummary;
  readonly turnId: string | null;
  /** Why it stopped, when something said so. */
  readonly reason?: string | null;
  /** The last turn's line: only it offers Retry. */
  readonly latest: boolean;
  /** The step that failed is the row right above, and says "Failed" itself. */
  readonly stepSaid: boolean;
}

/**
 * How a turn that failed or was stopped ended, in one line: what (the status, unless the
 * failed step right above already says it), why, and the one action. No time and no model:
 * the line is about what went wrong, and a time beside a reason that names another one reads
 * as a contradiction.
 */
export function FailureLine({
  summary,
  turnId,
  reason = null,
  latest,
  stepSaid,
}: FailureLineProps) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const failed = summary.status === 'failed';
  const status = failed ? s.turnFailed : s.turnInterrupted;
  const said = withoutFinalPeriod((reason ?? summary.error ?? '').trim());
  const why = said.toLowerCase() === status.toLowerCase() ? '' : said;
  // What the last step already says at its end ("Failed", "Stopped") is not said again under it.
  const names = !stepSaid || (failed && why === '');
  const retry = latest && turnId !== null ? actions.onRetry : undefined;
  if (!names && why === '' && retry === undefined) return null;
  return (
    <p className="th-footer-error ab-failure" data-tone={failed ? 'bad' : undefined}>
      <span className="th-row-lead th-ended">
        <StateMark state={failed ? 'failed' : 'stopped'} size={14} />
      </span>
      <span className="th-footer-error-text">
        {names && <span data-status="">{status}</span>}
        {why !== '' && <span data-reason="">{why}</span>}
        {retry !== undefined && turnId !== null && (
          <button type="button" className="th-footer-retry" onClick={() => retry(turnId)}>
            <Icon name="rotate-ccw" size={12} />
            {s.retry}
          </button>
        )}
      </span>
    </p>
  );
}
