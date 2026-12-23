import {
  type ClipboardEvent,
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
import type { DeskTerminal, DeskTool } from '../../../shared/desk';
import { reportError } from '../../lib/errors';
import { useStrings } from '../../lib/i18n';
import { lazyPart } from '../../lib/parts';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Icon } from '../../ui/Icon';
import { dragFromWindow, isFileDrag, watchWindowDrags } from '../composer/drop';
import { FindBar } from '../dock/parts/FindBar';
import '../dock/dock.css';
import { type FindCount, findCount } from '../terminal/find';
import type { TerminalViewHandle, TerminalViewProps } from '../terminal/TerminalView';
import { useMoving, wake } from './actions';
import { filesAsText, pastedFiles } from './dropped';
import { registerProgram } from './programs';
import { sizeOf } from './size';
import { deskStrings } from './strings';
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

/** Said only when a start takes longer than a moment. */
export function Starting({ words }: { readonly words: string }) {
  return (
    <p className="desk-starting" role="status">
      {words}
    </p>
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
  return (
    <div className="desk-term">
      <Room ref={room} />
      {terminal.state === 'asleep' ? (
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
        <Starting
          words={terminal.branch !== null ? s.creatingCopy : s.starting(name ?? terminal.title)}
        />
      )}
    </div>
  );
});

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
          />
        </Suspense>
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
