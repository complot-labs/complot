import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { host } from '../../../lib/host';
import { currentStrings, useLanguage, useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { copyText } from '../../../ui/CopyButton';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { MiddleTruncate } from '../../../ui/Row';
import { Textarea } from '../../../ui/Textarea';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { isDesk, messageTarget, panel } from '../../code/workbench';
import { Prose, ThreadScope } from '../../thread';
import { closeTab } from '../actions';
import { useIntent } from '../hooks';
import type { DockTabProps } from '../kinds';
import { FindBar } from '../parts/FindBar';
import { Loading } from '../parts/Waiting';
import { dockStrings } from '../strings';
import { CodeView, type CodeViewHandle, type LineSelection } from './CodeView';
import { describeError, documents, useDocument } from './documents';
import { EditView, type EditViewHandle } from './EditView';
import { glyphsInRow, measureRow, nameKept, type OptionalGlyph, type RowRoom } from './fit';
import { pathOf } from './kind';
import {
  buildLineIndex,
  countLines,
  detectIndent,
  findAll,
  firstMatchFrom,
  headOf,
  lineOfOffset,
  linesText,
  NO_MATCHES,
  offsetOf,
  parsePosition,
} from './lines';
import {
  baseName,
  dirName,
  isImagePath,
  isInside,
  isMarkdownPath,
  isVectorPath,
  languageFor,
  pathKey,
  relativePath,
  samePath,
} from './paths';
import { formatBytes, viewerStrings } from './strings';
import { onFileChanged, watchFolder } from './watch';
import './viewer.css';

/** Text longer than this is read-only here: a plain field stops being pleasant long before an editor does. */
const EDIT_LIMIT = 1_000_000;
/** Wrapping lays out every line, so it is only offered up to this many. */
const WRAP_LINES = 5_000;
/** A Markdown file longer than this is not drawn as a page. */
const PREVIEW_LIMIT = 400_000;
/** Matches counted by a search. */
const FIND_CAP = 1_000;
/** From this length on, a search waits for the typing to pause. */
const SLOW_SEARCH = 200_000;
const SEARCH_PAUSE_MS = 150;
/** Lines one view holds: beyond it the page would be taller than a browser lays out. */
const MAX_LINES = 1_000_000;

/** How a file was being looked at, for when its tab comes back to the front. */
interface Session {
  readonly editing: boolean;
  readonly preview: boolean;
}
const sessions = new Map<string, Session>();
const SESSIONS_KEPT = 60;

/** Requests already answered: a tab that comes back is handed the same one again. */
const answered = new WeakSet<object>();

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}

function usePaused<T>(value: T, pauseMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (pauseMs <= 0) {
      setSettled(value);
      return;
    }
    const timer = setTimeout(() => setSettled(value), pauseMs);
    return () => clearTimeout(timer);
  }, [value, pauseMs]);
  return pauseMs <= 0 ? value : settled;
}

/** A file in the side panel: read it, find in it, pick lines for the message, edit it lightly. */
export default function FileTab(props: DockTabProps) {
  const s = useStrings(viewerStrings);
  const path = pathOf(props.tab);
  const shown = useRef(path);
  shown.current = path;
  const { remember } = props;
  // A tab can be handed another file (the preview tab): what the old file's view
  // remembers on its way out must not land on the new one.
  const rememberFor = useCallback(
    (owner: string, patch: Readonly<Record<string, unknown>>): void => {
      if (shown.current !== null && samePath(shown.current, owner)) remember(patch);
    },
    [remember],
  );
  if (path === null) return <div className="dock-wait">{s.noFile}</div>;
  return <FileBody key={pathKey(path)} {...props} path={path} rememberFor={rememberFor} />;
}

interface FileBodyProps extends DockTabProps {
  readonly path: string;
  readonly rememberFor: (owner: string, patch: Readonly<Record<string, unknown>>) => void;
}

function FileBody({ tab, context, request, path, rememberFor }: FileBodyProps) {
  const s = useStrings(viewerStrings);
  const language = useLanguage();
  const key = pathKey(path);
  const name = baseName(path);
  const picture = isImagePath(path);
  const vector = isVectorPath(path);
  const markdown = isMarkdownPath(path);

  const root = useRef<HTMLDivElement>(null);
  const view = useRef<CodeViewHandle>(null);
  const editor = useRef<EditViewHandle>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const titleBox = useRef<HTMLSpanElement>(null);
  /** The tool row as measured: which glyphs stand in it follows from it. */
  const [rowRoom, setRowRoom] = useState<RowRoom | null>(null);
  const wrapSetting = useSetting('dock.wrapLines');

  const [editing, setEditing] = useState(() => sessions.get(key)?.editing ?? false);
  /** Grows when the field must take its text from the document again (a reload, a discard). */
  const [resets, setResets] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeMatch, setActiveMatch] = useState(-1);
  const [goToOpen, setGoToOpen] = useState(false);
  const [selection, setSelection] = useState<LineSelection | null>(null);
  const [pictureInfo, setPictureInfo] = useState<string | null>(null);

  // Where the next view opens: the line a fresh request names (in the middle), else where the tab was left.
  const fresh = request !== null && !answered.has(request) ? positive(request.line) : undefined;
  // A page of words opens to be read, its source behind the pencil; asked for at a line (a change,
  // a search), it opens there, which only the source has.
  const [preview, setPreview] = useState(
    () => sessions.get(key)?.preview ?? (vector || (markdown && fresh === undefined)),
  );
  const [firstPlace] = useState(() =>
    fresh === undefined
      ? { line: positive(tab.state.line) ?? 1, center: false }
      : { line: fresh, center: true },
  );
  const place = useRef(firstPlace);
  const [current, setCurrent] = useState<number | null>(fresh ?? null);
  const caretStart = useRef<number | null>(null);
  const skipFocus = useRef(false);
  const wantFocus = useRef(false);

  const showsPicture = picture && (!vector || preview);
  const doc = useDocument(path);
  const text = doc?.phase === 'text' ? (doc.draft ?? doc.text) : null;
  const dirty = doc?.phase === 'text' && doc.draft !== null;
  const editable = text !== null && text.length <= EDIT_LIMIT;
  const inEdit = editing && editable && !showsPicture;
  const inPreview = preview && markdown && text !== null && text.length <= PREVIEW_LIMIT && !inEdit;
  const reading = text !== null && !inEdit && !inPreview && !showsPicture;

  const whole = useMemo(
    () => (reading && text !== null ? buildLineIndex(text) : null),
    [reading, text],
  );
  const index = useMemo(() => (whole === null ? null : headOf(whole, MAX_LINES)), [whole]);
  const savedText = doc?.phase === 'text' ? doc.text : null;
  const lineTotal = useMemo(() => (savedText === null ? 0 : countLines(savedText)), [savedText]);
  const indent = useMemo(() => (savedText === null ? '  ' : detectIndent(savedText)), [savedText]);
  const canWrap = text !== null && !inPreview && !showsPicture && lineTotal <= WRAP_LINES;
  const wrap = wrapSetting && canWrap;
  const canPreview = vector || (markdown && text !== null && text.length <= PREVIEW_LIMIT);
  const canFind = text !== null && !showsPicture;

  const searched = usePaused(
    query,
    index !== null && index.text.length > SLOW_SEARCH ? SEARCH_PAUSE_MS : 0,
  );
  const matches = useMemo(
    () =>
      findOpen && index !== null ? findAll(index.text, searched, { cap: FIND_CAP }) : NO_MATCHES,
    [findOpen, index, searched],
  );

  // ------------------------------------------------------------- the document

  useEffect(() => {
    if (showsPicture) return;
    documents.open(path);
    const release = documents.retain(path);
    // Back in front: the disk may have moved on while nobody was looking.
    void documents.check(path);
    return release;
  }, [path, showsPicture]);

  const folder = context.cwd !== null && isInside(context.cwd, path) ? context.cwd : dirName(path);
  useEffect(() => watchFolder(folder), [folder]);

  useEffect(() => {
    sessions.delete(key);
    sessions.set(key, { editing: inEdit, preview });
    for (const oldest of sessions.keys()) {
      if (sessions.size <= SESSIONS_KEPT) break;
      sessions.delete(oldest);
    }
  }, [key, inEdit, preview]);

  // A file the person started to change is no longer a passing look: its tab stays.
  const previewTab = tab.state.preview === true;
  useEffect(() => {
    if (dirty && previewTab) rememberFor(path, { preview: undefined });
  }, [dirty, previewTab, path, rememberFor]);

  const settled = useCallback(
    (line: number): void => {
      place.current = { line, center: false };
      rememberFor(path, { line });
    },
    [path, rememberFor],
  );

  // ------------------------------------------------------- moving around it

  const goTo = (line: number, column: number): void => {
    place.current = { line, center: true };
    setCurrent(line);
    if (editor.current !== null) editor.current.goTo(line, column);
    else view.current?.reveal(line, 'center');
  };
  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  // A request addressed to this tab: go where it says. It is answered once.
  useEffect(() => {
    if (request === null || answered.has(request)) return;
    answered.add(request);
    // A passing look (a press in the tree, the agent being followed) leaves the focus where it is.
    skipFocus.current = request.preview === true || request.follow === true;
    const line = positive(request.line);
    if (line === undefined) return;
    if (markdown) setPreview(false);
    goToRef.current(line, positive(request.column) ?? 1);
  }, [request, markdown]);

  const focusBody = (): void => {
    if (editor.current !== null) editor.current.focus();
    else if (view.current !== null) view.current.focus();
    else {
      wantFocus.current = true;
      root.current?.focus({ preventScroll: true });
    }
  };
  useIntent(context.threadId, tab.id, () => {
    if (skipFocus.current) skipFocus.current = false;
    else focusBody();
  });
  // The text arrived, or reading came back after editing: the focus that was asked for lands on it.
  useEffect(() => {
    if (!wantFocus.current || view.current === null) return;
    wantFocus.current = false;
    view.current.focus();
  });

  // ------------------------------------------------------------------- find

  const showMatch = (at: number): void => {
    const offset = matches.starts[at];
    if (index === null || offset === undefined) return;
    const line = lineOfOffset(index, offset) + 1;
    setCurrent(line);
    view.current?.reveal(line, 'center');
  };
  const showMatchRef = useRef(showMatch);
  showMatchRef.current = showMatch;

  // New words, or another text: the first match from the top of what is in sight is selected.
  useEffect(() => {
    if (index === null || matches.starts.length === 0) {
      setActiveMatch(-1);
      return;
    }
    const top = view.current?.topLine() ?? 1;
    let at = firstMatchFrom(matches.starts, offsetOf(index, top));
    if (at >= matches.starts.length) at = 0;
    setActiveMatch(at);
    showMatchRef.current(at);
  }, [matches, index]);

  const stepMatch = (delta: 1 | -1): void => {
    const total = matches.starts.length;
    if (total === 0) return;
    const next = (Math.max(0, activeMatch) + delta + total) % total;
    setActiveMatch(next);
    showMatch(next);
  };

  /** Leaves the field. A page of words is read again as one, unless what comes next needs its source. */
  const stopEditing = (toRead = true): void => {
    if (!inEdit) return;
    const top = editor.current?.topLine();
    if (top !== undefined) place.current = { line: top, center: false };
    setCurrent(editor.current?.caret().line ?? current);
    wantFocus.current = true;
    setEditing(false);
    if (markdown && toRead) setPreview(true);
  };

  const startEditing = (): void => {
    if (!editable) return;
    const top = view.current?.topLine();
    if (top !== undefined) place.current = { line: top, center: false };
    caretStart.current = selection === null ? current : Math.min(selection.anchor, selection.head);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setFindOpen(false);
    setPreview(false);
    setEditing(true);
  };

  const openFind = (): void => {
    if (!canFind) return;
    // Matches are drawn in the reading view: finding leaves the field (what was typed stays).
    if (inEdit) stopEditing(false);
    if (inPreview) setPreview(false);
    // The focus goes to the find field, not to the text.
    wantFocus.current = false;
    setGoToOpen(false);
    if (findOpen) {
      findInput.current?.focus();
      findInput.current?.select();
    } else setFindOpen(true);
  };

  const closeFind = (): void => {
    setFindOpen(false);
    wantFocus.current = true;
  };

  // --------------------------------------------------------------- actions

  const failed = (error: unknown): void => {
    toast({ text: s.actionFailed(describeError(error).message), tone: 'error' });
  };

  const save = async (): Promise<void> => {
    const outcome = await documents.save(path);
    if (outcome.type === 'failed') {
      toast({ text: s.saveFailed(outcome.error.message), tone: 'error' });
    }
  };

  const where = (): { line: number; column: number } => {
    if (editor.current !== null) return editor.current.caret();
    if (selection !== null) return { line: Math.min(selection.anchor, selection.head), column: 1 };
    return { line: current ?? view.current?.topLine() ?? 1, column: 1 };
  };

  const openInEditor = (): void => {
    const { line, column } = where();
    host.call('files.open', { path, line, column }).catch(failed);
  };

  const reloadFromDisk = async (): Promise<void> => {
    const sure = await confirm({
      title: s.reloadTitle(name),
      body: s.reloadBody,
      confirmLabel: s.reload,
      danger: true,
    });
    if (!sure) return;
    await documents.resolve(path, 'reload');
    setResets((count) => count + 1);
  };

  const discardEdits = async (): Promise<void> => {
    const sure = await confirm({
      title: s.discardTitle(name),
      body: s.discardBody,
      confirmLabel: s.discard,
      danger: true,
    });
    if (!sure) return;
    await documents.discard(path);
    setResets((count) => count + 1);
  };

  const addToMessage = (note: string | null): void => {
    const target = messageTarget(context.threadId);
    if (target === null || selection === null || index === null) return;
    const startLine = Math.min(selection.anchor, selection.head);
    const endLine = Math.max(selection.anchor, selection.head);
    target.add({
      kind: 'selection',
      path,
      startLine,
      endLine,
      text: linesText(index, startLine, endLine),
      note,
    });
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  const openLink = useCallback((url: string): void => {
    window.open(url, '_blank', 'noopener');
  }, []);
  const openFile = useCallback(
    (file: {
      readonly path: string;
      readonly line: number | null;
      readonly column: number | null;
    }) => {
      // A reference in a document is read from the document's own folder first.
      void host
        .call('files.resolve', { base: dirName(path), path: file.path })
        .then((found) => found ?? host.call('files.resolve', { base: folder, path: file.path }))
        .then((found) => {
          if (found === null) return;
          panel.open(
            {
              kind: 'file',
              path: found.entry.path,
              ...(file.line === null ? {} : { line: file.line }),
              ...(file.column === null ? {} : { column: file.column }),
            },
            context,
          );
        })
        .catch(() => undefined);
    },
    [path, folder, context],
  );

  // ------------------------------------------------------------------- keys

  const onKeysFirst = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey) return;
    const letter = event.key.toLowerCase();
    const plain = event.ctrlKey && !event.altKey && !event.shiftKey;
    const run = (action: () => void): void => {
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    if (plain && letter === 's') {
      run(() => {
        if (dirty) void save();
      });
    } else if (plain && letter === 'f' && canFind) run(openFind);
    else if (plain && letter === 'g' && canFind && !inPreview) {
      run(() => {
        setFindOpen(false);
        setGoToOpen(true);
      });
    } else if (plain && letter === 'e' && editable) run(inEdit ? stopEditing : startEditing);
    else if (event.altKey && !event.ctrlKey && !event.shiftKey && letter === 'z' && canWrap) {
      run(() => void setSetting('dock.wrapLines', !wrapSetting));
    }
  };

  const onKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (goToOpen) {
      event.preventDefault();
      setGoToOpen(false);
      wantFocus.current = true;
    } else if (findOpen) {
      event.preventDefault();
      closeFind();
    }
  };

  // ---------------------------------------------------------------- drawing

  const shownPath = relativePath(context.cwd, path);
  const capped = whole !== null && index !== null && whole.count > index.count;
  const meta = showsPicture
    ? pictureInfo
    : capped
      ? s.firstLines(new Intl.NumberFormat(language).format(MAX_LINES))
      : null;
  const canAdd = messageTarget(context.threadId) !== null;

  // Which glyphs stand in the tool row is decided by measure: the name keeps its room, the glyphs
  // take what is left, and those that do not fit are rows of More.
  const offered: OptionalGlyph[] = [];
  if (canPreview) offered.push('preview');
  if (canFind) offered.push('find');
  if (canWrap) offered.push('wrap');
  const inRow = glyphsInRow(offered, rowRoom);
  const measureBar = useCallback((): void => {
    const row = bar.current;
    const title = titleBox.current;
    const more = row?.querySelector<HTMLElement>(':scope > [data-more]');
    if (row == null || title === null || more == null) return;
    const next = measureRow(row, title, more, shownPath);
    setRowRoom((last) =>
      last !== null &&
      Math.abs(last.room - next.room) < 0.5 &&
      Math.abs(last.kept - next.kept) < 0.5 &&
      Math.abs(last.glyph - next.glyph) < 0.5
        ? last
        : next,
    );
  }, [shownPath]);
  useLayoutEffect(() => {
    const row = bar.current;
    if (row === null) return;
    let live = true;
    const observer = new ResizeObserver(() => measureBar());
    observer.observe(row);
    // The name is measured in the interface font: once more when it has loaded.
    void document.fonts?.ready.then(() => {
      if (live) measureBar();
    });
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [measureBar]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what stands at every width changed (Save, Edit, the details): measured again
  useLayoutEffect(() => measureBar(), [measureBar, dirty, editable, meta]);

  const togglePreview = (): void => {
    if (inEdit) stopEditing(false);
    wantFocus.current = false;
    setFindOpen(false);
    setPreview(!preview);
  };
  const toggleWrap = (): void => void setSetting('dock.wrapLines', !wrapSetting);

  let body: ReactNode;
  if (showsPicture) {
    body = (
      <PictureBody
        path={path}
        name={name}
        onInfo={(width, height, size) =>
          setPictureInfo(s.imageInfo(width, height, formatBytes(size)))
        }
      />
    );
  } else if (doc === undefined || doc.phase === 'loading') {
    body = <Loading label={s.loading} />;
  } else if (doc.phase === 'error') {
    body = (
      <Trouble
        bad
        text={
          doc.error?.code === 'files.not_found' ? s.missing : s.readFailed(doc.error?.message ?? '')
        }
        action={s.retry}
        onAction={() => void documents.reload(path)}
        // A file that is gone is most often gone for good: its tab can go too.
        {...(doc.error?.code === 'files.not_found'
          ? { close: { label: s.closeFile, onClose: () => void closeTab(context, tab.id) } }
          : {})}
      />
    );
  } else if (doc.phase === 'binary') {
    body = (
      <Trouble
        text={s.notText}
        action={s.openDefault}
        onAction={() => host.call('files.openDefault', { path }).catch(failed)}
      />
    );
  } else if (doc.phase === 'tooLarge') {
    body = (
      <Trouble
        text={s.tooLarge(formatBytes(doc.size))}
        action={s.loadAnyway}
        onAction={() => void documents.reload(path, { force: true })}
      />
    );
  } else if (inEdit && text !== null) {
    body = (
      <EditView
        key={`${doc.revision}:${resets}`}
        ref={editor}
        label={s.editing(name)}
        initialText={text}
        indent={indent}
        wrap={wrap}
        startLine={place.current.line}
        caretLine={caretStart.current}
        onChange={(value) => documents.edit(path, value)}
        onLeave={stopEditing}
        onSettled={settled}
      />
    );
  } else if (inPreview && text !== null) {
    body = (
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable from the keyboard
      <div className="dv-scroll dv-page" tabIndex={0}>
        <Prose text={text} />
      </div>
    );
  } else if (index !== null) {
    body = (
      <CodeView
        ref={view}
        label={s.contents(name)}
        index={index}
        language={languageFor(path)}
        wrap={wrap}
        matches={matches}
        activeMatch={activeMatch}
        selection={selection}
        current={current}
        startLine={place.current.line}
        startCentered={place.current.center}
        onSelection={setSelection}
        onCurrent={setCurrent}
        onSettled={settled}
      />
    );
  } else {
    body = <Loading label={s.loading} />;
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the viewer work wherever the focus is inside it
    <div
      ref={root}
      className="dv-root"
      tabIndex={-1}
      onKeyDownCapture={onKeysFirst}
      onKeyDown={onKeys}
    >
      <div ref={bar} className="dock-bar">
        <span ref={titleBox} className="dock-bar-title dv-title">
          {dirty && (
            <Tooltip label={s.unsaved}>
              <span className="dv-dot" data-sign="" role="img" aria-label={s.unsaved} />
            </Tooltip>
          )}
          <MiddleTruncate text={shownPath} keep={nameKept(shownPath)} />
        </span>
        {meta !== null && <span className="dv-meta">{meta}</span>}
        {dirty && (
          <IconButton
            label={s.save}
            icon="save"
            keys="Ctrl+S"
            disabled={doc?.saving === true}
            onClick={() => void save()}
          />
        )}
        {inRow.has('preview') && (
          <IconButton
            label={s.preview}
            icon="eye"
            pressed={preview}
            data-optional=""
            onClick={togglePreview}
          />
        )}
        {editable && (
          <IconButton
            label={s.edit}
            icon="pencil"
            keys="Ctrl+E"
            pressed={inEdit}
            onClick={inEdit ? () => stopEditing() : startEditing}
          />
        )}
        {inRow.has('wrap') && (
          <IconButton
            label={s.wrap}
            icon="wrap-text"
            keys="Alt+Z"
            pressed={wrapSetting}
            data-optional=""
            onClick={toggleWrap}
          />
        )}
        {inRow.has('find') && (
          <IconButton
            label={s.find}
            icon="search"
            keys="Ctrl+F"
            pressed={findOpen}
            data-optional=""
            onClick={findOpen ? closeFind : openFind}
          />
        )}
        <Menu align="end" trigger={<IconButton label={s.more} icon="ellipsis" data-more="" />}>
          {canFind && !inRow.has('find') && (
            <MenuItem icon="search" keys="Ctrl+F" onSelect={openFind}>
              {s.find}
            </MenuItem>
          )}
          {canFind && !inPreview && (
            <MenuItem
              icon="hash"
              keys="Ctrl+G"
              onSelect={() => {
                setFindOpen(false);
                setGoToOpen(true);
              }}
            >
              {s.goToLine}
            </MenuItem>
          )}
          {canPreview && !inRow.has('preview') && (
            <MenuItem icon="eye" current={preview} onSelect={togglePreview}>
              {s.preview}
            </MenuItem>
          )}
          {canWrap && !inRow.has('wrap') && (
            <MenuItem icon="wrap-text" current={wrapSetting} onSelect={toggleWrap}>
              {s.wrap}
            </MenuItem>
          )}
          {canFind && <MenuSeparator />}
          {picture && !vector ? (
            // A picture belongs in whatever the person looks at pictures with, not in a code editor.
            <MenuItem
              icon="external-link"
              onSelect={() => host.call('files.openDefault', { path }).catch(failed)}
            >
              {s.openDefault}
            </MenuItem>
          ) : (
            <MenuItem icon="external-link" onSelect={openInEditor}>
              {s.openInEditor}
            </MenuItem>
          )}
          <MenuItem
            icon="folder-open"
            onSelect={() => host.call('files.reveal', { path }).catch(failed)}
          >
            {s.reveal}
          </MenuItem>
          <MenuItem
            icon="copy"
            onSelect={() => {
              void copyText(path).then((copied) => {
                if (copied) toast(s.pathCopied);
              });
            }}
          >
            {s.copyPath}
          </MenuItem>
          {dirty && (
            <>
              <MenuSeparator />
              <MenuItem icon="save" keys="Ctrl+S" onSelect={() => void save()}>
                {s.save}
              </MenuItem>
            </>
          )}
        </Menu>
      </div>

      {doc?.conflict === 'changed' && (
        <div className="dv-notice" role="alert">
          <span className="dv-notice-text">{s.changedOnDisk}</span>
          <Button size={24} variant="outline" onClick={() => void reloadFromDisk()}>
            {s.reload}
          </Button>
          <Tooltip label={s.keepMineHint}>
            <Button
              size={24}
              variant="outline"
              onClick={() => void documents.resolve(path, 'keep')}
            >
              {s.keepMine}
            </Button>
          </Tooltip>
        </div>
      )}
      {doc?.conflict === 'deleted' && (
        <div className="dv-notice" role="alert">
          <span className="dv-notice-text">{s.deletedOnDisk}</span>
          <Button size={24} variant="outline" onClick={() => void discardEdits()}>
            {s.discardEdits}
          </Button>
        </div>
      )}

      {goToOpen && (
        <GoToRow
          onGo={(line, column) => {
            setGoToOpen(false);
            wantFocus.current = editor.current === null;
            goTo(line, column ?? 1);
          }}
          onClose={() => {
            setGoToOpen(false);
            focusBody();
          }}
        />
      )}
      {findOpen && (
        <FindBar
          inputRef={findInput}
          value={query}
          onChange={setQuery}
          onNext={() => stepMatch(1)}
          onPrevious={() => stepMatch(-1)}
          onClose={closeFind}
          count={
            matches.starts.length === 0
              ? null
              : {
                  active: activeMatch + 1,
                  total: matches.starts.length,
                  more: matches.capped,
                }
          }
          notFound={searched !== '' && searched === query && matches.starts.length === 0}
        />
      )}

      {/* The thread's folder: a folder named in the text reads from it, as in the thread. */}
      <ThreadScope
        className="dv-scope"
        cwd={context.cwd}
        onOpenLink={openLink}
        onOpenFile={openFile}
      >
        {body}
      </ThreadScope>

      {selection !== null && reading && (
        <PickStrip
          from={Math.min(selection.anchor, selection.head)}
          to={Math.max(selection.anchor, selection.head)}
          canAdd={canAdd}
          addWords={isDesk(context) ? currentStrings(dockStrings).addToTerminal : s.addToMessage}
          onAdd={addToMessage}
          onOpen={openInEditor}
          onClear={() => {
            window.getSelection()?.removeAllRanges();
            setSelection(null);
          }}
        />
      )}
    </div>
  );
}

// ----------------------------------------------------------------- the parts

interface TroubleProps {
  readonly text: string;
  /** Something failed: the line takes the failure color. */
  readonly bad?: boolean;
  readonly action: string;
  readonly onAction: () => void;
  /** Closing the tab, offered before the action when there may be nothing left to show. */
  readonly close?: { readonly label: string; readonly onClose: () => void };
}

/** A file that cannot be shown as text: one line that says why, and the one thing to do about it. */
function Trouble({ text, bad = false, action, onAction, close }: TroubleProps) {
  const act = (
    <Button size={28} variant="outline" onClick={onAction}>
      {action}
    </Button>
  );
  return (
    <div className="dock-wait dv-trouble" data-bad={bad ? '' : undefined}>
      <span role={bad ? 'alert' : undefined}>{text}</span>
      {close === undefined ? (
        act
      ) : (
        <div className="dv-trouble-actions">
          <Button size={28} variant="outline" onClick={close.onClose}>
            {close.label}
          </Button>
          {act}
        </div>
      )}
    </div>
  );
}

interface GoToRowProps {
  readonly onGo: (line: number, column: number | null) => void;
  readonly onClose: () => void;
}

/** "Go to line": a field under the tool row. Enter goes, Escape closes. */
function GoToRow({ onGo, onClose }: GoToRowProps) {
  const s = useStrings(viewerStrings);
  const [value, setValue] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const position = parsePosition(value);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const go = (): void => {
    if (position !== null) onGo(position.line, position.column);
  };
  return (
    <div className="dock-find">
      <Input
        ref={field}
        size={28}
        icon="hash"
        inputMode="numeric"
        placeholder={s.goToLineHint}
        aria-label={s.goToLine}
        value={value}
        invalid={value.trim() !== '' && position === null}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            go();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <IconButton
        label={s.go}
        icon="corner-down-left"
        keys="Enter"
        disabled={position === null}
        onClick={go}
      />
      <IconButton label={s.closeGoTo} icon="x" keys="Esc" onClick={onClose} />
    </div>
  );
}

interface PickStripProps {
  readonly from: number;
  readonly to: number;
  /** A message is being written in this thread: lines can be added to it. */
  readonly canAdd: boolean;
  /** What adding them is called. */
  readonly addWords: string;
  readonly onAdd: (note: string | null) => void;
  readonly onOpen: () => void;
  readonly onClear: () => void;
}

/** What can be done with the picked lines: a quiet row under the text, there only while lines are picked. */
function PickStrip({ from, to, canAdd, addWords, onAdd, onOpen, onClear }: PickStripProps) {
  const s = useStrings(viewerStrings);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const addNote = (): void => {
    const words = note.trim();
    if (words === '') return;
    setNoteOpen(false);
    setNote('');
    onAdd(words);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of actions about the picked lines, not a form
    <div className="dv-pick" role="group" aria-label={s.lines(from, to)}>
      <span className="dv-pick-label">{s.lines(from, to)}</span>
      {canAdd && (
        <Button size={24} icon="plus" onClick={() => onAdd(null)}>
          {addWords}
        </Button>
      )}
      {canAdd && (
        <Popover
          open={noteOpen}
          onOpenChange={setNoteOpen}
          title={s.noteOn(from, to)}
          side="top"
          align="end"
          initialFocus={field}
          trigger={
            <IconButton size={24} label={s.addNote} icon="message-square-plus" tooltipSide="top" />
          }
        >
          <div className="dv-note">
            <Textarea
              ref={field}
              value={note}
              placeholder={s.notePlaceholder}
              aria-label={s.noteOn(from, to)}
              maxHeight="30vh"
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  addNote();
                }
              }}
            />
            <Button size={28} variant="primary" disabled={note.trim() === ''} onClick={addNote}>
              {s.add}
            </Button>
          </div>
        </Popover>
      )}
      <IconButton
        size={24}
        label={s.openInEditor}
        icon="external-link"
        tooltipSide="top"
        onClick={onOpen}
      />
      <IconButton
        size={24}
        label={s.clearSelection}
        icon="x"
        keys="Esc"
        tooltipSide="top"
        onClick={onClear}
      />
    </div>
  );
}

interface PictureBodyProps {
  readonly path: string;
  readonly name: string;
  readonly onInfo: (width: number, height: number, size: number) => void;
}

type Picture =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly dataUrl: string; readonly size: number }
  | { readonly phase: 'failed'; readonly message: string };

/** A picture, fitted to the room there is, on the panel's own surface. */
function PictureBody({ path, name, onInfo }: PictureBodyProps) {
  const s = useStrings(viewerStrings);
  const [picture, setPicture] = useState<Picture>({ phase: 'loading' });
  /** Grows when the file changed on disk, or the person asks again. */
  const [round, setRound] = useState(0);

  useEffect(() => onFileChanged(path, () => setRound((count) => count + 1)), [path]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` asks for the picture again
  useEffect(() => {
    let live = true;
    host
      .call('files.readImage', { path })
      .then((result) => {
        if (live) setPicture({ phase: 'ready', dataUrl: result.dataUrl, size: result.size });
      })
      .catch((error: unknown) => {
        if (live) setPicture({ phase: 'failed', message: describeError(error).message });
      });
    return () => {
      live = false;
    };
  }, [path, round]);

  if (picture.phase === 'loading') return <Loading label={s.loading} />;
  if (picture.phase === 'failed') {
    return (
      <Trouble
        bad
        text={s.readFailed(picture.message)}
        action={s.retry}
        onAction={() => {
          setPicture({ phase: 'loading' });
          setRound((count) => count + 1);
        }}
      />
    );
  }
  const { size } = picture;
  return (
    <div className="dv-picture">
      <img
        src={picture.dataUrl}
        alt={name}
        draggable={false}
        onLoad={(event) =>
          onInfo(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight, size)
        }
      />
    </div>
  );
}
