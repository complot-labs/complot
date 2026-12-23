import {
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { DESK_LIMITS, type DeskTerminal, type DeskTool } from '../../../shared/desk';
import { reportError } from '../../lib/errors';
import { useStrings } from '../../lib/i18n';
import { lazyPart } from '../../lib/parts';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Icon } from '../../ui/Icon';
import { dragFromWindow, isFileDrag, watchWindowDrags } from '../composer/drop';
import { FindBar } from '../dock/parts/FindBar';
import '../dock/dock.css';
import { sectionVisible, useSectionVisible } from '../shell';
import { type FindCount, findCount } from '../terminal/find';
import type { TerminalViewHandle, TerminalViewProps } from '../terminal/TerminalView';
import { useMoving, wake } from './actions';
import { filesAsText, pastedFiles } from './dropped';
import { arrived, dropEarly, earlyOf, giveEarly, isWaiting, keepEarly, waitedFor } from './early';
import { registerProgram } from './programs';
import { askBack, isComing, nextBack } from './returning';
import { sizeOf } from './size';
import { isCopying } from './state';
import { type DeskStrings, deskStrings } from './strings';
import { useTurn } from './turns';

/** Read apart: after a quit every terminal is asleep, and the first picture needs none. */
const TerminalView = lazyPart<TerminalViewProps>(async () => {
  const { TerminalView: View } = await import('../terminal/TerminalView');
  return { default: View };
});

export interface PlaceState {
  /** It has the keys. */
  readonly active: boolean;
  /** It is on the page on screen. */
  readonly shown: boolean;
  /** Its size is not changing. */
  readonly settled: boolean;
}

/** The room a terminal will be drawn in, empty: what is asked for with its size measures it. */
export function Room({ ref }: { readonly ref: React.Ref<HTMLDivElement> }) {
  return (
    <div className="terminal-view desk-probe" aria-hidden="true">
      <div ref={ref} className="terminal-host" />
    </div>
  );
}

/**
 * Said only when a start takes longer than a moment, and until the program draws: what stands in
 * the place changes meanwhile, and the words stay as they are.
 */
export function Starting({ name, words }: { readonly name: string; readonly words: string }) {
  const [waited] = useState(() => waitedFor(name));
  return (
    <p
      className="desk-starting"
      role="status"
      style={{ '--waited': `${Math.round(waited)}ms` } as CSSProperties}
    >
      {words}
    </p>
  );
}

const KEYS_WITHIN_MS = 600;

/**
 * What is typed while there is no program yet: it lies over the place, unseen, and its line waits
 * for the program (`early.ts`). Enter is nothing here: nothing is ever sent by itself.
 */
export function EarlyKeys({
  name,
  label,
  active,
}: {
  /** The place's, or its terminal's. */
  readonly name: string;
  readonly label: string;
  /** Its place is on screen and has the keys. */
  readonly active: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!active) return;
    // The list it was chosen in keeps the keys for the instant it takes to close.
    const until = performance.now() + KEYS_WITHIN_MS;
    let frame = 0;
    const look = (): void => {
      if (!sectionVisible('terminals')) return;
      const now = document.activeElement;
      if (now === null || now === document.body || now.matches('.desk-pane')) {
        field.current?.focus({ preventScroll: true });
      } else if (performance.now() < until) frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return (
    <textarea
      ref={field}
      className="desk-early"
      data-desk-keys=""
      aria-label={label}
      defaultValue={earlyOf(name)}
      maxLength={DESK_LIMITS.early}
      rows={1}
      spellCheck={false}
      onInput={(event) => keepEarly(name, event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.preventDefault();
      }}
    />
  );
}

export interface TerminalBodyProps extends PlaceState {
  readonly terminal: DeskTerminal;
  readonly tool: DeskTool | null;
  /** The session whose last screen it still shows. */
  readonly ended: string | null;
}

/**
 * What stands in a terminal's place: its program, drawn; while it is asleep, one line and the one
 * action that starts it again; when its program ended here, what it left on the screen and the
 * same action under it.
 */
export const TerminalBody = memo(function TerminalBody({
  terminal,
  tool,
  ended,
  active,
  shown,
  settled,
}: TerminalBodyProps) {
  const s = useStrings(deskStrings);
  const room = useRef<HTMLDivElement>(null);
  const session = terminal.terminalId ?? ended;
  const name = tool?.name ?? null;
  const start = (): void => void wake(terminal.id, sizeOf(room.current));
  useReturn(terminal, room, { active, shown: shown && session === null, settled });
  const sleeps = terminal.state === 'asleep' && !isComing(terminal);
  useEffect(() => {
    if (sleeps) dropEarly(terminal.id);
  }, [sleeps, terminal.id]);

  if (session !== null) {
    return (
      <ProgramBody
        key={session}
        terminal={terminal}
        name={name}
        session={session}
        active={active}
        shown={shown}
        settled={settled}
      />
    );
  }
  const words = startWords(terminal, name, s);
  return (
    <div className="desk-term">
      <Room ref={room} />
      {sleeps ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: it has the keys for its one action, whose button is in it
        <div
          className="desk-asleep"
          tabIndex={-1}
          data-desk-keys=""
          onKeyDown={(event) => {
            if (isStart(event) && event.target === event.currentTarget) start();
          }}
        >
          <EmptyState
            line={terminal.failed === true ? s.didNotStart(name ?? terminal.title) : s.asleep}
            action={
              <Button size={28} variant="outline" data-action="wake" onClick={start}>
                {terminal.resumes ? s.resume : s.start}
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <Starting name={terminal.id} words={words} />
          <EarlyKeys name={terminal.id} label={words} active={active && shown} />
        </>
      )}
    </div>
  );
});

/** What is on its way in a place: a tool with its own conversation goes on, the rest begins. */
const startWords = (terminal: DeskTerminal, name: string | null, s: DeskStrings): string =>
  isCopying(terminal)
    ? s.creatingCopy
    : (terminal.resumes ? s.resuming : s.starting)(name ?? terminal.title);

/** One that ran when the app closed comes back once its place is seen, each time it is. */
function useReturn(
  terminal: DeskTerminal,
  room: React.RefObject<HTMLDivElement | null>,
  { active, shown, settled }: PlaceState,
): void {
  const { id } = terminal;
  const returns = shown && terminal.state === 'asleep' && terminal.returns !== undefined;
  const seen = useSectionVisible('terminals', returns);
  const now = useRef({ active, settled });
  now.current = { active, settled };
  useEffect(() => {
    if (!seen) return;
    return askBack({
      id,
      ready: () => now.current.settled,
      size: () => sizeOf(room.current),
      keys: () => now.current.active,
    });
  }, [seen, id, room]);
  useEffect(() => {
    if (seen && settled) nextBack();
  }, [seen, settled]);
}

/** Enter starts again what is not running, as its button does. */
const isStart = (event: KeyboardEvent): boolean =>
  event.key === 'Enter' && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey;

interface ProgramBodyProps extends PlaceState {
  readonly terminal: DeskTerminal;
  readonly name: string | null;
  readonly session: string;
}

function ProgramBody({ terminal, name, session, active, shown, settled }: ProgramBodyProps) {
  const s = useStrings(deskStrings);
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<TerminalViewHandle>(null);
  const field = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const running = terminal.terminalId !== null;
  // The one with the keys is made at once: it is what the person looks at.
  const made = useTurn(shown && settled, active);

  const openFind = useCallback((): void => {
    setFinding(true);
    field.current?.focus();
    field.current?.select();
  }, []);

  // What stands outside reaches it by its terminal's name, while it runs.
  const { id } = terminal;
  const [handle, setHandle] = useState<TerminalViewHandle | null>(null);
  const attach = useCallback((next: TerminalViewHandle | null): void => {
    view.current = next;
    setHandle(next);
  }, []);
  useEffect(() => {
    if (!running || handle === null) return;
    return registerProgram(id, { view: handle, find: openFind });
  }, [id, running, handle, openFind]);

  // Typed before there was a screen: the program gets it, and from here on every key is its own.
  const starting = terminal.state === 'starting';
  // biome-ignore lint/correctness/useExhaustiveDependencies: given once, as the screen arrives
  useEffect(() => {
    if (running && handle !== null) giveEarly(id, session, starting);
  }, [running, handle]);

  // Until its program draws, the place goes on saying what it said.
  const [blank, setBlank] = useState(() => isWaiting(id) || starting);
  const drew = useCallback((): void => {
    arrived(id);
    setBlank(false);
  }, [id]);

  const files = useFiles(running, view);
  const asleep = terminal.state === 'asleep';
  const going = useMoving(terminal.id);
  const start = (): void =>
    void wake(id, sizeOf(box.current?.querySelector('.terminal-host') ?? null));
  return (
    <div
      ref={box}
      className="desk-term"
      {...files.handlers}
      onKeyDownCapture={(event) => {
        const inScreen = event.target instanceof Element && event.target.closest('.xterm') !== null;
        if (running || !asleep || !inScreen || !isStart(event)) return;
        event.preventDefault();
        event.stopPropagation();
        start();
      }}
    >
      {finding && (
        <FindRow
          view={view}
          field={field}
          onClose={() => {
            setFinding(false);
            view.current?.clearSearch();
            view.current?.focus();
          }}
        />
      )}
      {made && (
        <Suspense fallback={null}>
          <TerminalView
            ref={attach}
            sessionId={session}
            className="desk-view"
            visible={shown}
            settled={settled}
            autoFocus={active && !finding}
            kept
            idleCursor={false}
            last={!running}
            onWords={drew}
          />
        </Suspense>
      )}
      {running && blank && <Starting name={id} words={startWords(terminal, name, s)} />}
      {running && handle === null && (
        <EarlyKeys name={id} label={terminal.title} active={active && shown} />
      )}
      {!running && (
        <div className="desk-ended">
          <span>{going ? s.goingToChat : name === null ? s.shellEnded : s.ended(name)}</span>
          {asleep && !going && (
            <Button size={24} data-action="wake" onClick={start}>
              {terminal.resumes ? s.resume : s.start}
            </Button>
          )}
        </div>
      )}
      {files.over && (
        <div className="composer-drop-veil desk-drop" aria-hidden="true">
          <div className="composer-drop-pill">
            <Icon name="paperclip" size={16} />
            <span>{s.dropPath}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Files let go on a terminal, or pasted into it, arrive as their paths, at the prompt. */
function useFiles(running: boolean, view: React.RefObject<TerminalViewHandle | null>) {
  const [over, setOver] = useState(false);
  useEffect(watchWindowDrags, []);
  const put = (files: readonly File[]): void => {
    filesAsText(files).then(
      (text) => {
        if (text !== '') view.current?.paste(text);
        view.current?.focus();
      },
      (error: unknown) => reportError('error', error),
    );
  };
  const takes = (event: DragEvent): boolean =>
    running && isFileDrag(event.dataTransfer.types, dragFromWindow());
  const onOver = (event: DragEvent): void => {
    if (!takes(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setOver(true);
  };
  return {
    over,
    handlers: {
      onDragEnter: onOver,
      onDragOver: onOver,
      onDragLeave: (event: DragEvent) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setOver(false);
      },
      onDrop: (event: DragEvent) => {
        setOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        put([...event.dataTransfer.files]);
      },
      onPasteCapture: (event: ClipboardEvent) => {
        const files = running ? pastedFiles(event.clipboardData) : [];
        if (files.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        put(files);
      },
    },
  };
}

interface FindRowProps {
  readonly view: React.RefObject<TerminalViewHandle | null>;
  readonly field: React.RefObject<HTMLInputElement | null>;
  readonly onClose: () => void;
}

/** Words in a terminal: the row every tab of the side panel has, over its first lines. */
function FindRow({ view, field, onClose }: FindRowProps) {
  const [query, setQuery] = useState('');
  const [count, setCount] = useState<FindCount | null>(null);
  const [notFound, setNotFound] = useState(false);
  useImperativeHandle(field, () => own.current as HTMLInputElement);
  const own = useRef<HTMLInputElement>(null);
  useLayoutEffect(
    () =>
      view.current?.onFindResults((results) => {
        setCount(findCount(results));
        setNotFound(results.resultCount === 0);
      }),
    [view],
  );
  const search = (text: string, forward: boolean): void => {
    if (text === '') {
      view.current?.clearSearch();
      setCount(null);
      setNotFound(false);
      return;
    }
    const found = forward ? view.current?.findNext(text) : view.current?.findPrevious(text);
    setNotFound(found !== true);
  };
  return (
    <FindBar
      value={query}
      onChange={(text) => {
        setQuery(text);
        search(text, true);
      }}
      onNext={() => search(query, true)}
      onPrevious={() => search(query, false)}
      onClose={onClose}
      count={query === '' ? null : count}
      notFound={notFound}
      inputRef={own}
    />
  );
}
