import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { host } from '../../../lib/host';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { useWindowVisibility } from '../../../lib/visibility';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { ContextMenu } from '../../../ui/ContextMenu';
import { copyText } from '../../../ui/CopyButton';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { toast } from '../../../ui/Toast';
import { copyTitle } from '../../code/place';
import { useCopyName } from '../../code/use-place';
import {
  isDesk,
  messageTarget,
  type PanelRequest,
  panel,
  type ThreadContext,
} from '../../code/workbench';
import { showInViewer } from '../../thread';
import { useIntent } from '../hooks';
import type { DockTabProps } from '../kinds';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { dockStrings } from '../strings';
import { EntryMenu, RootMenu, type TreeActions } from './EntryMenu';
import { type FilesSession, sessionFor, setFilesSource } from './session';
import { filesStrings } from './strings';
import { DraftRowView, EntryRowView, NoteRowView, rowDomId } from './TreeRows';
import {
  baseName,
  type Draft,
  type EntryRow,
  edgeOf,
  entryOf,
  indexOfKey,
  joinPath,
  keyIn,
  leftOf,
  type NameProblem,
  nameProblem,
  openToRemember,
  type Refusal,
  type Row,
  relativeOf,
  rememberedOpen,
  rightOf,
  rowsOf,
  type Sideways,
  samePath,
  stepFrom,
  typeAhead,
  withRefusal,
} from './tree';
import './files.css';

setFilesSource({
  list: (path) => host.call('files.list', { path }),
  status: (folder) => host.call('git.status', { folder }),
});

/** Rows drawn above and below the ones on show, so a fast scroll does not outrun the drawing. */
const OVERSCAN = 8;
/** A name being typed to jump to a row is forgotten after this long without a key. */
const TYPE_AHEAD_MS = 700;
/** Rows brought into view under a folder that a request opened, so what it holds is seen. */
const OPENED_ROOM = 8;
/** The second press of a double press arrives within this long. */
const SECOND_PRESS_MS = 600;
/** The lease on the watcher is renewed at half its life, and no sooner than this. */
const RENEW_SOONEST_MS = 5000;
const RENEW_AFTER_FAILURE_MS = 15_000;
/** The menu event that follows the menu key within this long belongs to the key, not to the pointer. */
const MENU_KEY_MS = 1500;

const why = (error: unknown): string =>
  error instanceof Error && error.message !== '' ? error.message : String(error);

/**
 * A single press on a file shows it in a tab that the next file replaces; a
 * second press right after keeps it. By then the file's tab is in front and
 * the tree is no longer on screen, so the window listens for that one press.
 * It lands on the text that has just appeared, which must not take it for a
 * double click of its own and select itself.
 */
function keepOnSecondPress(path: string, context: ThreadContext): void {
  const stop = (): void => {
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('click', onClick, true);
    clearTimeout(timer);
  };
  const onDown = (event: globalThis.MouseEvent): void => {
    if (event.detail > 1) event.preventDefault();
  };
  const onClick = (event: globalThis.MouseEvent): void => {
    stop();
    if (event.detail < 2) return;
    event.preventDefault();
    event.stopPropagation();
    panel.open({ kind: 'file', path }, context);
  };
  const timer = setTimeout(stop, SECOND_PRESS_MS);
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('click', onClick, true);
}

function pathOf(request: PanelRequest): string | null {
  const path = request.path;
  return typeof path === 'string' && path !== '' ? path : null;
}

/** Files: the tree of the thread's folder. */
export default function FilesTab(props: DockTabProps) {
  const cwd = props.context.cwd;
  if (cwd === null) return <PreparingWorkspace />;
  return <FilesTree key={cwd} {...props} cwd={cwd} />;
}

function FilesTree({
  tab,
  context,
  request,
  remember,
  cwd,
}: DockTabProps & { readonly cwd: string }) {
  const s = useStrings(filesStrings);
  const threadId = context.threadId;
  const repository = context.repository;
  const ownCopy = useCopyName(threadId);
  const onScreen = useWindowVisibility() === 'visible';

  // biome-ignore lint/correctness/useExhaustiveDependencies: what the tab remembered is read once, when its session starts
  const session = useMemo<FilesSession>(
    () => sessionFor(`${threadId}\n${tab.id}`, cwd, repository, tab.state.expanded),
    [threadId, tab.id, cwd],
  );
  const view = useStore(session.store);
  const { tree, active, marks } = view;

  const [draft, setDraft] = useState<Draft | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** A name typed in the field that was not taken, and why: said in place, under the field. */
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  /** The row whose own menu is open. */
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  /** What the secondary button was pressed on: a row's key, or the empty key for the folder itself. */
  const [target, setTarget] = useState<string>('');

  const rows = useMemo(() => withRefusal(rowsOf(tree, draft), refusal), [tree, draft, refusal]);
  const byKey = useMemo(() => {
    const map = new Map<string, EntryRow>();
    for (const row of rows) if (row.type === 'entry') map.set(row.key, row);
    return map;
  }, [rows]);
  const activeIndex = useMemo(() => indexOfKey(rows, active), [rows, active]);
  const root = tree.folders.get('');

  // ------------------------------------------------------------ the window of rows

  const scroller = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(28);
  const [span, setSpan] = useState({ first: 0, count: 40 });
  /** The height of a row and the room above the first one, as measured. */
  const geometry = useRef({ rowHeight: 28, pad: 0 });

  const measure = useCallback((): void => {
    const element = scroller.current;
    if (element === null) return;
    const { rowHeight: height, pad } = geometry.current;
    session.scrollTop = element.scrollTop;
    const first = Math.max(0, Math.floor((element.scrollTop - pad) / height));
    const count = Math.ceil(element.clientHeight / height) + 1;
    setSpan((previous) =>
      previous.first === first && previous.count === count ? previous : { first, count },
    );
  }, [session]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const token = Number.parseFloat(getComputedStyle(element).getPropertyValue('--h-row'));
    if (Number.isFinite(token) && token > 0) {
      geometry.current.rowHeight = token;
      setRowHeight(token);
    }
    geometry.current.pad = space.current?.offsetTop ?? 0;
    element.scrollTop = session.scrollTop;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure, session]);

  /**
   * Scrolls just enough for a row to be on show, with `room` rows under it when it is a
   * folder opened to show what it holds (the row itself never leaves the top for them).
   */
  const bringIntoView = useCallback((index: number, room = 0): void => {
    const element = scroller.current;
    if (element === null || index < 0) return;
    const { rowHeight: height, pad } = geometry.current;
    const top = index * height;
    const bottom = top + height * (1 + room) + 2 * pad;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight) {
      element.scrollTop = Math.min(top, bottom - element.clientHeight);
    }
  }, []);

  // A row the session asked to show (a reveal, a new entry) comes into view once it is listed.
  const sought = useRef(view.seek?.turn ?? 0);
  useEffect(() => {
    const seek = view.seek;
    if (seek === null || seek.turn === sought.current) return;
    const index = indexOfKey(rows, seek.key);
    if (index < 0) return;
    // A folder opened to show what it holds is brought into view once more when its rows are listed.
    const waiting = seek.opened === true && tree.open.has(seek.key) && !tree.folders.has(seek.key);
    if (!waiting) sought.current = seek.turn;
    bringIntoView(index, seek.opened === true ? OPENED_ROOM : 0);
  }, [view.seek, rows, tree, bringIntoView]);

  // The field of a new entry is on show as soon as it is asked for.
  useEffect(() => {
    if (draft === null) return;
    bringIntoView(rows.findIndex((row) => row.type === 'draft'));
  }, [draft, rows, bringIntoView]);

  // So is the reason a name was refused, under its field.
  useEffect(() => {
    if (refusal === null) return;
    bringIntoView(rows.findIndex((row) => row.type === 'note' && row.note === 'refused'));
  }, [refusal, rows, bringIntoView]);

  const focusTree = useCallback((): void => {
    scroller.current?.focus({ preventScroll: true });
  }, []);
  useIntent(threadId, tab.id, focusTree);

  // ------------------------------------------------------------ the disk and git

  useEffect(() => {
    session.repository = repository;
  }, [session, repository]);

  useEffect(() => {
    // A window that is not on screen watches nothing; it reads everything again when it is back.
    if (!onScreen) return;
    let lease: string | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const renew = (): void => {
      host
        .call('files.watch', lease === null ? { path: cwd } : { path: cwd, id: lease })
        .then(({ id, ttlMs }) => {
          if (stopped) {
            void host.call('files.unwatch', { id }).catch(() => undefined);
            return;
          }
          lease = id;
          timer = setTimeout(renew, Math.max(RENEW_SOONEST_MS, ttlMs / 2));
        })
        .catch(() => {
          if (!stopped) timer = setTimeout(renew, RENEW_AFTER_FAILURE_MS);
        });
    };
    renew();
    const offFiles = host.on('files.changed', (change) => {
      const listed = session.view.tree.folders.get('')?.path;
      if (samePath(change.root, cwd) || (listed !== undefined && samePath(change.root, listed))) {
        session.changed(change);
      }
    });
    const offGit = host.on('git.statusChanged', (status) => session.heard(status));
    session.refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
      offFiles();
      offGit();
      if (lease !== null) void host.call('files.unwatch', { id: lease }).catch(() => undefined);
      session.rest();
    };
  }, [session, cwd, onScreen]);

  // What is open is kept by the tab, across threads and restarts.
  const openKeys = useMemo(() => openToRemember(tree), [tree]);
  const kept = useRef(JSON.stringify(rememberedOpen(tab.state.expanded)));
  useEffect(() => {
    const next = JSON.stringify(openKeys);
    if (next === kept.current) return;
    kept.current = next;
    remember({ expanded: openKeys });
  }, [openKeys, remember]);

  // A request to show a path of the folder is answered once, though the tab hears it again each time it returns.
  useEffect(() => {
    if (request === null || session.answered === request) return;
    session.answered = request;
    const path = pathOf(request);
    if (path === null) return;
    const relative = /^(?:[a-z]:|[\\/])/i.test(path) ? relativeOf(cwd, path) : path;
    if (relative !== null && relative !== '') session.reveal(relative, request.open === true);
  }, [request, session, cwd]);

  // ------------------------------------------------------------ what the tree does

  const fail = (text: string): void => {
    toast({ tone: 'error', text });
  };

  const openFile = (path: string, keep: boolean): void => {
    if (keep && showInViewer(threadId, path)) return;
    if (keep) {
      panel.open({ kind: 'file', path }, context);
      return;
    }
    keepOnSecondPress(path, context);
    panel.open({ kind: 'file', path, preview: true }, context);
  };

  const startCreate = (folder: string, kind: 'file' | 'dir'): void => {
    setRenaming(null);
    setRefusal(null);
    if (folder !== '') session.open(folder);
    setDraft({ folder, kind });
  };

  const problemText = (problem: NameProblem, name: string): string =>
    problem === 'empty'
      ? s.nameEmpty
      : problem === 'characters'
        ? s.nameCharacters
        : problem === 'reserved'
          ? s.nameReserved
          : s.nameExists(name.trim());

  const commitDraft = (name: string): boolean => {
    if (draft === null) return true;
    const { folder, kind } = draft;
    const listed = tree.folders.get(folder);
    const problem = nameProblem(name, listed?.entries ?? []);
    const field = rows.find((row) => row.type === 'draft');
    if (problem !== null) {
      setRefusal({ key: field?.key ?? '', message: problemText(problem, name) });
      return false;
    }
    const base = listed?.path ?? (folder === '' ? cwd : entryOf(tree, folder)?.path);
    setRefusal(null);
    setDraft(null);
    focusTree();
    if (base === undefined) return true;
    host
      .call('files.create', { path: joinPath(base, name), kind })
      .then((made) => {
        session.reload([folder]);
        session.show(keyIn(folder, made));
        if (kind === 'file') panel.open({ kind: 'file', path: made.path }, context);
      })
      .catch((error: unknown) => fail(s.createFailed(name, why(error))));
    return true;
  };

  const commitRename = (row: EntryRow, name: string): boolean => {
    if (name === row.entry.name) {
      setRefusal(null);
      setRenaming(null);
      focusTree();
      return true;
    }
    const listed = tree.folders.get(row.parent);
    const problem = nameProblem(name, listed?.entries ?? [], row.entry.name);
    if (problem !== null) {
      setRefusal({ key: row.key, message: problemText(problem, name) });
      return false;
    }
    setRefusal(null);
    setRenaming(null);
    focusTree();
    host
      .call('files.rename', { from: row.entry.path, to: joinPath(listed?.path ?? cwd, name) })
      .then((made) => {
        const to = keyIn(row.parent, made);
        if (row.folder) session.renamed(row.key, to);
        session.reload([row.parent]);
        session.show(to);
      })
      .catch((error: unknown) => fail(s.renameFailed(row.entry.name, why(error))));
    return true;
  };

  const cancelName = (): void => {
    setRefusal(null);
    setDraft(null);
    setRenaming(null);
    focusTree();
  };

  const trash = async (row: EntryRow): Promise<void> => {
    const sure = await confirm({
      title: s.trashTitle(row.entry.name),
      body: row.folder ? s.trashFolder : s.trashFile,
      confirmLabel: s.trashConfirm,
      danger: true,
    });
    if (!sure) {
      focusTree();
      return;
    }
    // The row that takes its place is selected: the next one outside it, else the one before.
    const list = rowsOf(session.view.tree);
    const at = indexOfKey(list, row.key);
    let after = at + 1;
    while (after < list.length && (list[after] as Row).depth > row.depth) after++;
    const next = list[after]?.type === 'entry' ? after : stepFrom(list, at, -1);
    const heir = next === at ? undefined : list[next];
    try {
      await host.call('files.trash', { path: row.entry.path });
      session.select(heir?.type === 'entry' ? heir.key : null);
      session.reload([row.parent]);
    } catch (error) {
      fail(s.trashFailed(row.entry.name, why(error)));
    }
    focusTree();
  };

  const copy = (text: string): void => {
    // The menu closing is the answer; only a refusal is worth a line.
    void copyText(text).then((done) => {
      if (!done) fail(s.copyFailed);
    });
  };

  const doing: TreeActions = {
    open: (entry) => openFile(entry.path, true),
    openInEditor: (path, name) => {
      host
        .call('files.open', { path })
        .catch((error: unknown) => fail(s.openFailed(name, why(error))));
    },
    reveal: (path, name) => {
      host
        .call('files.reveal', { path })
        .catch((error: unknown) => fail(s.revealFailed(name, why(error))));
    },
    copyPath: copy,
    copyRelativePath: (path) => copy(relativeOf(cwd, path) ?? path),
    rename: (key) => {
      setRefusal(null);
      setDraft(null);
      setRenaming(key);
    },
    trash: (row) => void trash(row),
    create: startCreate,
    mention: (entry) => {
      messageTarget(threadId)?.add({ kind: 'file', path: entry.path, name: entry.name });
    },
    canMention: () => messageTarget(threadId) !== null,
    mentionWords: () => (isDesk(context) ? currentStrings(dockStrings).addToTerminal : s.mention),
  };
  // Rows are handed the same handlers on every render, so a row that did not change is not drawn again.
  const latest = useRef({ doing, commitRename, cancelName });
  latest.current = { doing, commitRename, cancelName };
  const actions = useMemo<TreeActions>(
    () => ({
      open: (entry) => latest.current.doing.open(entry),
      openInEditor: (path, name) => latest.current.doing.openInEditor(path, name),
      reveal: (path, name) => latest.current.doing.reveal(path, name),
      copyPath: (path) => latest.current.doing.copyPath(path),
      copyRelativePath: (path) => latest.current.doing.copyRelativePath(path),
      rename: (key) => latest.current.doing.rename(key),
      trash: (row) => latest.current.doing.trash(row),
      create: (folder, kind) => latest.current.doing.create(folder, kind),
      mention: (entry) => latest.current.doing.mention(entry),
      canMention: () => latest.current.doing.canMention(),
      mentionWords: () => latest.current.doing.mentionWords(),
    }),
    [],
  );
  const onRename = useCallback(
    (row: EntryRow, name: string): boolean => latest.current.commitRename(row, name),
    [],
  );
  const onCancel = useCallback((): void => latest.current.cancelName(), []);
  /** Typing again takes the refusal back: the next Enter says anew. */
  const onEdit = useCallback((): void => setRefusal(null), []);
  const onMenu = useCallback((key: string, open: boolean): void => {
    setMenuKey((current) => (open ? key : current === key ? null : current));
  }, []);
  const onRetry = useCallback((folder: string): void => session.reload([folder]), [session]);

  // ------------------------------------------------------------ the pointer

  const rowAt = (element: EventTarget | null): EntryRow | null => {
    if (!(element instanceof Element)) return null;
    const key = element.closest<HTMLElement>('[data-row]')?.dataset.row;
    return key === undefined ? null : (byKey.get(key) ?? null);
  };

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    if ((event.target as Element).closest('button, input')) return;
    const row = rowAt(event.target);
    if (row === null) return;
    session.select(row.key);
    if (row.folder) session.toggle(row.key);
    else openFile(row.entry.path, event.detail >= 2);
  };

  const onPointerOver = (event: PointerEvent<HTMLDivElement>): void => {
    const key = rowAt(event.target)?.key ?? null;
    setHover((current) => (current === key ? current : key));
  };

  /** When the menu key was last pressed. */
  const menuKeyAt = useRef(Number.NEGATIVE_INFINITY);

  const openRowMenu = (): void => {
    const row = activeIndex < 0 ? undefined : rows[activeIndex];
    if (row?.type !== 'entry') return;
    bringIntoView(activeIndex);
    setMenuKey(row.key);
  };

  const onContextMenuCapture = (event: MouseEvent<HTMLDivElement>): void => {
    const element = event.target as Element;
    // A field keeps to itself.
    if (element.closest('input')) {
      event.stopPropagation();
      return;
    }
    // A menu of the tree is open and the button was pressed inside it: that is not a press on the tree.
    if (!event.currentTarget.contains(element)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // The pointer presses its secondary button; the menu key presses none and names no pointer.
    const native = event.nativeEvent as globalThis.PointerEvent;
    const fromKeys =
      event.timeStamp - menuKeyAt.current < MENU_KEY_MS ||
      native.pointerType === '' ||
      (native.button !== 2 && native.pointerType !== 'touch' && native.pointerType !== 'pen');
    if (fromKeys) {
      // The menu key opens the selected row's own menu, at the row.
      event.preventDefault();
      event.stopPropagation();
      openRowMenu();
      return;
    }
    const row = rowAt(element);
    if (row !== null) session.select(row.key);
    setTarget(row?.key ?? '');
  };

  // ------------------------------------------------------------ the keyboard

  const typed = useRef({ text: '', at: Number.NEGATIVE_INFINITY });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      menuKeyAt.current = event.timeStamp;
      openRowMenu();
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const at = activeIndex;
    const current = at < 0 ? undefined : rows[at];
    const row = current?.type === 'entry' ? current : null;
    const go = (index: number): void => {
      const next = rows[index];
      if (next?.type !== 'entry') return;
      session.select(next.key);
      bringIntoView(index);
    };
    const sideways = (move: Sideways): void => {
      if (move === null) return;
      if (move.type === 'select') go(indexOfKey(rows, move.key));
      else if (move.type === 'close') session.close(move.key);
      else if (tree.open.has(move.key)) session.reload([move.key]);
      else session.open(move.key);
    };
    const page = Math.max(1, span.count - 2);
    const typing = event.timeStamp - typed.current.at <= TYPE_AHEAD_MS;
    switch (event.key) {
      case 'ArrowDown':
        go(stepFrom(rows, at, 1));
        break;
      case 'ArrowUp':
        go(stepFrom(rows, at, -1));
        break;
      case 'PageDown':
        go(stepFrom(rows, at, page));
        break;
      case 'PageUp':
        go(stepFrom(rows, at, -page));
        break;
      case 'Home':
        go(edgeOf(rows, 'first'));
        break;
      case 'End':
        go(edgeOf(rows, 'last'));
        break;
      case 'ArrowRight':
        sideways(rightOf(rows, at));
        break;
      case 'ArrowLeft':
        sideways(leftOf(rows, at));
        break;
      case 'Enter':
        if (row === null) return;
        if (row.folder) session.toggle(row.key);
        else openFile(row.entry.path, true);
        break;
      case 'F2':
        if (row === null) return;
        actions.rename(row.key);
        break;
      case 'Delete':
        if (row === null) return;
        actions.trash(row);
        break;
      default: {
        if (event.key.length !== 1) return;
        if (event.key === ' ' && !typing) {
          if (row === null) return;
          if (row.folder) session.toggle(row.key);
          else openFile(row.entry.path, false);
          break;
        }
        typed.current = {
          text: (typing ? typed.current.text : '') + event.key,
          at: event.timeStamp,
        };
        const found = typeAhead(rows, at, typed.current.text);
        if (found >= 0) go(found);
      }
    }
    event.preventDefault();
  };

  // ------------------------------------------------------------ drawing

  const from = Math.max(0, span.first - OVERSCAN);
  const to = Math.min(rows.length, span.first + span.count + OVERSCAN);
  const shown = rows.slice(from, to);
  // A thread's own copy is named as the project and its branch, never by its folder.
  const name = ownCopy === null ? baseName(cwd) : copyTitle(ownCopy);
  const targetRow = target === '' ? null : (byKey.get(target) ?? null);
  const activeRow = activeIndex < 0 ? undefined : rows[activeIndex];
  /** Where a new entry goes: into the selected folder, beside the selected file, else at the root. */
  const here =
    activeRow?.type === 'entry' ? (activeRow.folder ? activeRow.key : activeRow.parent) : '';

  return (
    <div className="df-root">
      <div className="dock-bar">
        {/* The place is written under the message box: the tab's head keeps its tools alone. */}
        <span className="dock-bar-gap" />
        <IconButton label={s.newFile} icon="file-plus" onClick={() => startCreate(here, 'file')} />
        <IconButton
          label={s.newFolder}
          icon="folder-plus"
          onClick={() => startCreate(here, 'dir')}
        />
        <IconButton
          label={s.collapseAll}
          icon="minimize"
          onClick={() => {
            session.collapseAll();
            focusTree();
          }}
        />
      </div>
      <ContextMenu
        menu={
          targetRow === null ? (
            <RootMenu path={root?.path ?? cwd} name={name} actions={actions} />
          ) : (
            <EntryMenu row={targetRow} actions={actions} />
          )
        }
      >
        <div className="df-area" onContextMenuCapture={onContextMenuCapture}>
          <div
            ref={scroller}
            role="tree"
            tabIndex={0}
            className="df-scroll"
            aria-label={s.tree}
            aria-activedescendant={
              activeIndex >= from && activeIndex < to ? rowDomId(activeIndex) : undefined
            }
            onKeyDown={onKeyDown}
            onClick={onClick}
            onScroll={measure}
            onPointerOver={onPointerOver}
            onPointerLeave={() => setHover(null)}
          >
            <div ref={space} className="df-space" style={{ height: rows.length * rowHeight }}>
              {root === undefined ? (
                <div className="df-state">
                  <Loading label={s.reading} />
                </div>
              ) : root.error !== null ? (
                <div className="df-state">
                  <div className="df-failed" role="alert">
                    <span>{s.listFailed(root.error)}</span>
                    <Button size={28} variant="outline" onClick={() => session.reload([''])}>
                      {s.retry}
                    </Button>
                  </div>
                </div>
              ) : rows.length === 0 ? (
                <div className="df-state">
                  <EmptyState line={s.emptyRoot} />
                </div>
              ) : (
                <div
                  className="df-window"
                  style={{ transform: `translateY(${from * rowHeight}px)` }}
                >
                  {shown.map((row, offset) => {
                    if (row.type === 'draft') {
                      return (
                        <DraftRowView
                          key={row.key}
                          row={row}
                          refused={refusal?.key === row.key}
                          onCommit={commitDraft}
                          onEdit={onEdit}
                          onCancel={cancelName}
                        />
                      );
                    }
                    if (row.type === 'note') {
                      return <NoteRowView key={row.key} row={row} onRetry={onRetry} />;
                    }
                    const selected = row.key === active;
                    const menuOpen = row.key === menuKey;
                    return (
                      <EntryRowView
                        key={row.key}
                        row={row}
                        index={from + offset}
                        selected={selected}
                        mark={row.folder ? null : (marks.files.get(row.key) ?? null)}
                        dot={row.folder && marks.folders.has(row.key)}
                        tools={selected || menuOpen || row.key === hover}
                        menuOpen={menuOpen}
                        renaming={row.key === renaming}
                        refused={row.key === renaming && refusal?.key === row.key}
                        actions={actions}
                        tree={scroller}
                        onMenu={onMenu}
                        onRename={onRename}
                        onEdit={onEdit}
                        onCancel={onCancel}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </ContextMenu>
    </div>
  );
}
