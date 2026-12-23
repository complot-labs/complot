/**
 * A conversation, as a phone reads it: the window's own rows (text, steps, files, pictures) in one
 * column. It opens at its end and stays there while it grows, until the person goes up to read;
 * what is older comes as they do.
 *
 * Every loaded row is on the page. The window's timeline draws only the ones near the view and
 * leaves the browser to keep what is read in its place, which not every phone's browser does; here
 * a conversation is read a small page at a time, so there is no need.
 */
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type ThreadActions,
  ThreadContext,
  type ThreadContextValue,
  useStableActions,
} from '../../renderer/features/thread/context';
import { liveTextsOf, loadOlder } from '../../renderer/features/thread/items';
import { LiveTextContext, useItemText } from '../../renderer/features/thread/live';
import { unshownMedia } from '../../renderer/features/thread/media/derive';
import { TurnMedia } from '../../renderer/features/thread/media/Parts';
import { MediaViewerProvider } from '../../renderer/features/thread/media/viewer-context';
import {
  buildRows,
  gapBefore,
  shareRows,
  type TextItem,
  type TimelineRow,
} from '../../renderer/features/thread/model';
import { NoticeGroup, NoticeLine } from '../../renderer/features/thread/Notice';
import { Prose } from '../../renderer/features/thread/Prose';
import { SettledRequest } from '../../renderer/features/thread/RequestCard';
import { threadStrings } from '../../renderer/features/thread/strings';
import { UserMessage } from '../../renderer/features/thread/UserMessage';
import { WorkGroup, WorkingRow } from '../../renderer/features/thread/Work';
import { useStrings } from '../../renderer/lib/i18n';
import { useSetting } from '../../renderer/lib/settings';
import { Icon } from '../../renderer/ui/Icon';
import { Spinner } from '../../renderer/ui/Spinner';
import { type Item, type RequestAnswer, requestStands } from '../../shared/sessions';
import { withoutFinalPeriod } from '../../shared/wording';
import { host } from '../host';
import { road } from '../road/road';
import { pocketStrings } from '../strings';
import { Ask, type LapsedAct } from './Ask';
import { say, sayWhy } from './toast';

export type DrawRow = (row: TimelineRow, plain: ReactNode) => ReactNode;

interface RoomProps {
  readonly threadId: string;
  readonly items: readonly Item[];
  readonly running: boolean;
  readonly cwd: string | null;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  /** How many messages were sent here: each takes the view to its end. */
  readonly sends: number;
  readonly onAnswer: (requestId: string, answer: RequestAnswer) => void;
  readonly onSettle: (requestId: string, act: LapsedAct, answer: RequestAnswer | null) => void;
  /** Stops the turn; on the line that says it runs. */
  readonly onStop: () => void;
  /** The plain words of a step of the app's own tools. */
  readonly toolWords?: ThreadActions['toolWords'];
  /** Another drawing of a row (an agent's); keep its identity. */
  readonly draw?: DrawRow;
  /** Under the last row. */
  readonly children?: ReactNode;
}

const NO_ROWS: readonly TimelineRow[] = [];
/** This close to its end, the view follows what comes. */
const NEAR_END = 48;
/** This close to its beginning, what is older is read. */
const NEAR_START = 900;
/** Further than this from its end, the way back to it shows. */
const AWAY = 500;

export function Room({
  threadId,
  items,
  running,
  cwd,
  hasOlder,
  loadingOlder,
  sends,
  onAnswer,
  onSettle,
  onStop,
  toolWords,
  draw,
  children,
}: RoomProps) {
  const s = useStrings(pocketStrings);
  const showReasoning = useSetting('sessions.showReasoning');
  const actions = useStableActions({
    onOpenLink: openLink,
    imageSrc: (path) => road.fileUrl(threadId, path, null),
    mediaSrc: (path, width) => road.fileUrl(threadId, path, width),
    loadOutput: (itemId) =>
      host.call('sessions.toolOutput', { threadId, itemId }).then((whole) => whole?.text ?? null),
    ...(toolWords === undefined ? {} : { toolWords }),
  });
  const context = useMemo<ThreadContextValue>(
    () => ({ actions, showReasoning, cwd, foldSteps: true }),
    [actions, showReasoning, cwd],
  );

  const before = useRef<readonly TimelineRow[]>([]);
  const rows = useMemo(() => {
    const turn = running ? items.at(-1)?.turnId : undefined;
    const drawn = items.filter(
      (item) =>
        item.kind !== 'reasoning' ||
        (showReasoning && item.text.trim() !== '') ||
        (item.streaming && turn !== undefined && item.turnId === turn),
    );
    const next = shareRows(before.current, buildRows(drawn, { running, foldWork: true }));
    before.current = next;
    return next;
  }, [items, running, showReasoning]);

  // The screen begins to come first, and its rows a picture later: a long conversation takes longer
  // to draw than a picture lasts, and what moves already does not wait for it.
  const [here, setHere] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setHere(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const box = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const view = useRef({ pinned: true, tall: 0, height: 0 });
  const [away, setAway] = useState(false);

  const toEnd = useCallback((smooth: boolean): void => {
    const element = box.current;
    if (element === null) return;
    view.current.pinned = true;
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
  }, []);

  // What is older lands above what is being read, which stays where it is.
  const first = rows[0]?.key ?? null;
  const firstBefore = useRef(first);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const grown = element.scrollHeight - view.current.tall;
    if (firstBefore.current !== first && firstBefore.current !== null && !view.current.pinned) {
      if (grown > 0) element.scrollTop += grown;
    }
    firstBefore.current = first;
    view.current.tall = element.scrollHeight;
    if (view.current.pinned) element.scrollTop = element.scrollHeight;
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: each message sent, once
  useLayoutEffect(() => toEnd(false), [sends]);

  useEffect(() => {
    const element = box.current;
    const inside = column.current;
    if (element === null || inside === null) return;
    const look = (): void => {
      const left = element.scrollHeight - element.clientHeight - element.scrollTop;
      // The room itself changed (the keyboard came): that is not the person going up.
      if (element.clientHeight === view.current.height) view.current.pinned = left < NEAR_END;
      setAway(left > AWAY);
      if (element.scrollTop < NEAR_START) loadOlder(threadId);
    };
    const watch = new ResizeObserver(() => {
      view.current.height = element.clientHeight;
      view.current.tall = element.scrollHeight;
      if (view.current.pinned) element.scrollTop = element.scrollHeight;
    });
    watch.observe(element);
    watch.observe(inside);
    element.addEventListener('scroll', look, { passive: true });
    return () => {
      watch.disconnect();
      element.removeEventListener('scroll', look);
    };
  }, [threadId]);

  // The line that says the turn runs has Stop at its end.
  const last = rows.at(-1);
  const runs =
    running &&
    last !== undefined &&
    (last.kind === 'working' || (last.kind === 'work' && last.live))
      ? last.key
      : null;

  return (
    <ThreadContext.Provider value={context}>
      <LiveTextContext.Provider value={liveTextsOf(threadId)}>
        <MediaViewerProvider threadId={threadId} items={items}>
          <div className="pk-room" data-away={away ? '' : undefined}>
            <div ref={box} className="pk-scroll" role="log" aria-relevant="additions">
              <div ref={column} className="pk-column th-scope">
                {(hasOlder || loadingOlder) && (
                  <div className="pk-older">{loadingOlder && <Spinner size={14} />}</div>
                )}
                {(here ? rows : NO_ROWS).map((row, index) => (
                  <RowSlot
                    key={row.key}
                    row={row}
                    gap={gapBefore(rows[index - 1]?.kind ?? null, row.kind)}
                    draw={draw}
                    onAnswer={onAnswer}
                    onSettle={onSettle}
                    onStop={row.key === runs ? onStop : null}
                    cwd={cwd}
                  />
                ))}
                {here && children}
              </div>
            </div>
            <button
              type="button"
              className="pk-latest"
              aria-label={s.toLatest}
              tabIndex={away ? 0 : -1}
              aria-hidden={!away}
              onClick={() => toEnd(true)}
            >
              <Icon name="arrow-down" size={20} />
            </button>
          </div>
        </MediaViewerProvider>
      </LiveTextContext.Provider>
    </ThreadContext.Provider>
  );
}

const openLink = (url: string): void => {
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
};

interface RowSlotProps {
  readonly row: TimelineRow;
  readonly gap: number;
  readonly cwd: string | null;
  readonly draw: DrawRow | undefined;
  readonly onAnswer: RoomProps['onAnswer'];
  readonly onSettle: RoomProps['onSettle'];
  readonly onStop: (() => void) | null;
}

const RowSlot = memo(
  function RowSlot({ row, gap, cwd, draw, onAnswer, onSettle, onStop }: RowSlotProps) {
    const s = useStrings(pocketStrings);
    const plain = <PlainRow row={row} cwd={cwd} onAnswer={onAnswer} onSettle={onSettle} />;
    const drawn = draw === undefined ? plain : draw(row, plain);
    if (drawn === null) return null;
    return (
      <div className="pk-item" data-kind={row.kind} data-gap={gap}>
        {onStop === null ? (
          drawn
        ) : (
          <div className="pk-live">
            {drawn}
            <button type="button" onClick={onStop}>
              {s.stop}
            </button>
          </div>
        )}
      </div>
    );
  },
  (a, b) =>
    a.row === b.row &&
    a.gap === b.gap &&
    a.cwd === b.cwd &&
    a.draw === b.draw &&
    (a.onStop === null) === (b.onStop === null),
);

function Words({ item }: { readonly item: TextItem }) {
  return <Prose text={useItemText(item)} streaming={item.streaming} />;
}

function PlainRow({
  row,
  cwd,
  onAnswer,
  onSettle,
}: Pick<RowSlotProps, 'row' | 'cwd' | 'onAnswer' | 'onSettle'>) {
  switch (row.kind) {
    case 'user': {
      const { item } = row;
      const agent = item.origin?.kind === 'agent' ? item.origin : null;
      return (
        <UserMessage
          text={agent?.said ?? item.text}
          from={agent?.name ?? (item.origin?.kind === 'code' ? 'Complot' : null)}
          attachments={item.attachments}
          at={item.at}
        />
      );
    }
    case 'text':
      return <Words item={row.item} />;
    case 'work':
      return (
        <WorkGroup
          nodes={row.nodes}
          live={row.live}
          activeId={row.activeId}
          durationMs={row.durationMs}
          tail={row.tail}
          groupKey={row.key}
          since={row.since}
        />
      );
    case 'request': {
      const { request } = row.item;
      if (!requestStands(request)) return <SettledRequest item={row.item} />;
      return (
        <div className="pk-card pk-card-in">
          <Ask
            request={request}
            cwd={cwd}
            onAnswer={(answer) => onAnswer(request.id, answer)}
            onSettle={(act, answer) => onSettle(request.id, act, answer)}
          />
        </div>
      );
    }
    case 'notice':
      return <NoticeLine item={row.item} />;
    case 'notices':
      return <NoticeGroup items={row.items} groupKey={row.key} />;
    case 'footer':
      return <TurnEnd row={row} />;
    case 'working':
      return <WorkingRow since={row.since} writing={row.writing} />;
  }
}

/** What a turn made and, when it did not end well, how it ended. One that did says nothing more. */
function TurnEnd({ row }: { readonly row: Extract<TimelineRow, { kind: 'footer' }> }) {
  const t = useStrings(threadStrings);
  const { summary } = row.item;
  const made = unshownMedia(
    summary.media ?? [],
    row.texts.map((text) => text.text),
  );
  const failed = summary.status === 'failed';
  const status = failed ? t.turnFailed : t.turnInterrupted;
  const why = withoutFinalPeriod((row.reason ?? summary.error ?? '').trim());
  if (summary.status === 'completed' && made.length === 0) return null;
  return (
    <>
      {made.length > 0 && <TurnMedia media={made} />}
      {summary.status !== 'completed' && (
        <p className="pk-ended" data-tone={failed ? 'bad' : undefined}>
          <Icon name={failed ? 'circle-alert' : 'square'} size={16} />
          <span>{why === '' || why.toLowerCase() === status.toLowerCase() ? status : why}</span>
        </p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ what a conversation answers

/** Answers what a thread's tool asks, by a press on this phone. */
export function answerRequest(threadId: string, requestId: string, answer: RequestAnswer): void {
  host.call('sessions.answer', { threadId, requestId, answer, via: 'press' }).catch(sayWhy);
}

export function settleRequest(
  threadId: string,
  requestId: string,
  act: LapsedAct,
  answer: RequestAnswer | null,
): void {
  host
    .call('sessions.settleLapsed', { threadId, requestId, act, answer, via: 'press' })
    .catch(sayWhy);
}

export function stopTurn(threadId: string): void {
  host.call('sessions.interrupt', { threadId }).catch(sayWhy);
}

export { say };
