import { Counts } from '../Counts';
import { showChangesInFront } from '../changes-front';
import '../ship.css';
import '../../thread/thread.css';
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DiffFile, DiffLine, DiffScope, FileChange } from '../../../../shared/git';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import {
  Button,
  ChevronControl,
  confirm,
  copyText,
  EmptyState,
  Icon,
  IconButton,
  type IconName,
  Menu,
  MenuCheckItem,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  RelativeTime,
  SearchField,
  Skeleton,
  toast,
} from '../../../ui';
import { report } from '../../code/actions';
import { useCodeData } from '../../code/state';
import { planUndo, redoChanges, sayUndone, undoTurn } from '../../code/undo';
import {
  isDesk,
  type PanelRequest,
  type ThreadContext,
  type TurnSnapshots,
  turnSnapshots,
  useMessageTarget,
} from '../../code/workbench';
import { PreparingWorkspace } from '../../dock/parts/Waiting';
import { samePath } from '../../dock/viewer/paths';
import { GitAction } from '../GitAction';
import { useFolder } from '../store';
import { shipStrings } from '../strings';
import { type DiffHandle, DiffView } from './DiffView';
import { FileList } from './FileList';
import { FilePicture } from './FilePicture';
import { NotesBar } from './NotesBar';
import {
  type LineNote,
  MAX_NOTES,
  type NoteScope,
  noteOnFile,
  noteOnLines,
  toolPathOf,
} from './notes';
import {
  addNote,
  addNotesToMessage,
  editNote,
  removeNotes,
  sendNotes,
  useThreadNotes,
} from './notes-store';
import {
  buildRows,
  type FileModel,
  findMatches,
  type Layout,
  type Metrics,
  type Row,
} from './rows';
import { type ScopeId, scopesOf } from './scopes';
import { filterFiles, treeOrder } from './tree';
import { useDiff } from './useDiff';

export interface ChangesPanelProps {
  readonly context: ThreadContext;
  /** False while another tab is in front: nothing is read then. */
  readonly active: boolean;
  /** `{ kind: 'changes', scope?, turnId?, path? }`: what to show, when something asked. */
  readonly request: PanelRequest | null;
}

interface LogEntry {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
  readonly at: number;
}

/** Under this width the file list takes the diff's place instead of standing beside it. */
const WIDE = 620;
const TREE = 224;
/**
 * From this many files the list of them stands beside the diff by itself: with fewer, the files'
 * own heads are the list, and the code has the room. The person's own choice comes first.
 */
const TREE_FROM = 8;
/** Under this much room across, long lines wrap unless the person said otherwise. */
const WRAP_UNDER = 640;
/** Under this width the row at the top keeps the counts and leaves the words out. */
const ROOMY = 460;

const SCOPE_ICONS: Readonly<Record<ScopeId, IconName>> = {
  turn: 'history',
  uncommitted: 'file-diff',
  branch: 'git-branch',
  commits: 'git-commit',
};
/** Whether the person showed or put away the list of files, per thread, while the app runs. */
const treeChoice = new Map<string, boolean>();
/** The diff area needs this much for two columns to be worth it. */
const SPLIT_MIN = 620;

const NO_LINES: ReadonlyMap<number, readonly DiffLine[]> = new Map();
const NO_NOTES: readonly LineNote[] = [];

/** What was marked as looked at, per thread and scope: a file stays marked until it changes. */
const viewedStore = new Map<string, Map<string, string>>();
const signature = (file: DiffFile): string => `${file.status}:${file.added}:${file.removed}`;

/**
 * The Changes tab of the side panel: what changed, at the scope the person
 * picks, as a file list and one continuous diff. Lines can be noted for the
 * coding tool; files and hunks can be staged or discarded where that applies.
 */
export function ChangesPanel({ context, active, request }: ChangesPanelProps) {
  if (!context.repository) return null;
  if (context.cwd === null) {
    // The same row at the top, so what comes next comes in its place.
    return (
      <div className="ship-changes" data-ship="changes" data-waiting="">
        <div className="dock-bar ship-tools" />
        <PreparingWorkspace />
      </div>
    );
  }
  return (
    <Changes
      key={context.cwd}
      threadId={context.threadId}
      folder={context.cwd}
      desk={isDesk(context) ? context : null}
      active={active}
      request={request}
    />
  );
}

interface ChangesProps {
  readonly threadId: string;
  readonly folder: string;
  /**
   * Of a project beside its terminals, whose side panel this is: there is no thread to send to,
   * and the git action, which a thread has in its header, stands in this bar.
   */
  readonly desk: ThreadContext | null;
  readonly active: boolean;
  readonly request: PanelRequest | null;
}

function Changes({ threadId, folder, desk, active, request }: ChangesProps) {
  const s = useStrings(shipStrings);
  // The counts are drawn here, under their scope: the header's step aside meanwhile.
  useEffect(() => (active ? showChangesInFront(threadId) : undefined), [active, threadId]);
  const state = useFolder(folder);
  const plan = state?.plan ?? null;
  const status = state?.status ?? null;
  const facts = plan?.facts ?? null;
  const wantSplit = useSetting('ship.diffSplit');
  const ignoreWhitespace = useSetting('ship.diffIgnoreWhitespace');
  const wantWrap = useSetting('ship.diffWrap');

  const root = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const handle = useRef<DiffHandle | null>(null);
  const [width, setWidth] = useState(0);
  const [cell, setCell] = useState({ line: 19, char: 7.5 });

  useLayoutEffect(() => {
    const element = root.current;
    const sample = probe.current;
    if (element === null || sample === null) return;
    const measure = (): void => {
      setWidth(element.clientWidth);
      const box = sample.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        const line = Math.round(box.height);
        const char = box.width / 10;
        setCell((previous) =>
          previous.line === line && Math.abs(previous.char - char) < 0.01
            ? previous
            : { line, char },
        );
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(sample);
    return () => observer.disconnect();
  }, []);

  // ------------------------------------------------------------------ scope

  // What is already known draws the scopes from the first frame; the read below corrects it.
  const [turns, setTurns] = useState<readonly TurnSnapshots[]>(
    () => turnSnapshots()?.known?.(threadId) ?? [],
  );
  useEffect(() => {
    const source = active ? turnSnapshots() : null;
    if (source === null) return;
    let live = true;
    const load = (): void => {
      void source
        .list(threadId)
        .then((list) => {
          if (live) setTurns(list);
        })
        .catch(() => undefined);
    };
    load();
    const off = source.subscribe((id) => {
      if (id === threadId) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [threadId, active]);

  const [picked, setPicked] = useState<ScopeId | null>(null);
  const [turnId, setTurnId] = useState<string | null>(null);
  const [commit, setCommit] = useState<LogEntry | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const seen = useRef<PanelRequest | null>(null);
  useEffect(() => {
    if (request === null || request === seen.current) return;
    seen.current = request;
    const scope = request.scope;
    if (scope === 'turn' || scope === 'uncommitted' || scope === 'branch') setPicked(scope);
    if (typeof request.turnId === 'string') setTurnId(request.turnId);
    if (typeof request.path === 'string') setWanted(request.path);
  }, [request]);

  // A commit empties the uncommitted scope: the panel goes back to the scope
  // that now holds the work (the branch), instead of staying on an empty list.
  const dirty = (status?.files.length ?? 0) > 0;
  const wasDirty = useRef(dirty);
  useEffect(() => {
    if (wasDirty.current && !dirty) setPicked((scope) => (scope === 'uncommitted' ? null : scope));
    wasDirty.current = dirty;
  }, [dirty]);

  const made = state?.made ?? null;
  // Work in progress on its way to a new worktree: no file there yet is not "none".
  const read = status !== null && (made !== 'unread' || status.files.length > 0);
  const { available, scopeId, hasBranch, ready, readable } = scopesOf({
    facts,
    failed: state?.planError != null,
    made: made !== null,
    read,
    hasTurn: turns.length > 0,
    picked,
  });
  const turn = turns.find((item) => item.turnId === turnId) ?? turns.at(-1) ?? null;
  // What is undone is not offered again: its way back is. Neither exists while a turn works
  // in the folder: it would write under the agent.
  const undoneBy = turn?.undone ?? null;
  const { threads, projects } = useCodeData();
  const threadState = threads.get(threadId)?.state;
  const canUndo = turn?.after != null && threadState !== 'running' && threadState !== 'waiting';

  const diffScope = useMemo<DiffScope | null>(() => {
    if (!readable) return null;
    if (scopeId === 'turn') {
      return turn === null ? null : { kind: 'snapshots', from: turn.before, to: turn.after };
    }
    if (scopeId === 'branch') return { kind: 'branch', base: null };
    if (scopeId === 'commits') return commit === null ? null : { kind: 'commit', ref: commit.sha };
    return { kind: 'uncommitted' };
  }, [readable, scopeId, turn, commit]);
  const scopeKey = diffScope === null ? scopeId : JSON.stringify(diffScope);

  // What makes the compared trees change: the working tree for the scopes that read it, the
  // branch's head for the others.
  const readsTree = scopeId === 'uncommitted' || (scopeId === 'turn' && turn?.after === null);
  const stamp = readsTree ? `tree:${status?.updatedAt ?? 0}` : `head:${facts?.head ?? ''}`;
  const data = useDiff(folder, diffScope, ignoreWhitespace, stamp, active);

  // ---------------------------------------------------------------- commits

  const [commits, setCommits] = useState<readonly LogEntry[] | null>(null);
  const head = facts?.head ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new head means a new list
  useEffect(() => {
    if (!active || scopeId !== 'commits') return;
    let live = true;
    host
      // A branch of its own lists its own: none yet is said, never the project's history.
      .call('git.log', { folder, ref: null, onlyBranch: hasBranch, limit: 100 })
      .then((list) => {
        if (live) setCommits(list);
      })
      .catch(() => {
        if (live) setCommits([]);
      });
    return () => {
      live = false;
    };
  }, [active, scopeId, folder, hasBranch, head]);

  // ------------------------------------------------------------------ files

  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [marks, setMarks] = useState(0);
  const [showFiles, setShowFiles] = useState(false);
  const [topFile, setTopFile] = useState<string | null>(null);
  const viewKey = `${threadId}|${scopeKey}`;
  useEffect(() => {
    const kept = viewedStore.get(viewKey);
    setCollapsed(new Set(kept === undefined ? [] : kept.keys()));
    setFilter('');
  }, [viewKey]);

  // While the diff is read, the files of the uncommitted scope are already known from the
  // folder's status: the list and the files' heads stand at their places from the first frame.
  // A thread just made has none, which is known before its status is.
  const early = useMemo(() => {
    if (data.summary !== null || scopeId !== 'uncommitted') return null;
    if (status !== null && read) return status.files.map(asDiffFile);
    return made === 'untouched' ? NO_FILES : null;
  }, [data.summary, scopeId, status, read, made]);
  const allFiles = data.summary?.files ?? early ?? NO_FILES;
  const files = useMemo(() => treeOrder(filterFiles(allFiles, filter)), [allFiles, filter]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `marks` counts the changes of the store
  const viewed = useMemo(() => {
    const kept = viewedStore.get(viewKey);
    const set = new Set<string>();
    if (kept !== undefined) {
      for (const file of allFiles) if (kept.get(file.path) === signature(file)) set.add(file.path);
    }
    return set;
  }, [viewKey, allFiles, marks]);

  const onViewed = useCallback(
    (path: string, value: boolean): void => {
      const file = allFiles.find((item) => item.path === path);
      if (file === undefined) return;
      let kept = viewedStore.get(viewKey);
      if (kept === undefined) {
        kept = new Map();
        viewedStore.set(viewKey, kept);
      }
      if (value) kept.set(path, signature(file));
      else kept.delete(path);
      setMarks((count) => count + 1);
      // What was looked at folds away; taking the mark back opens it again.
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (value) next.add(path);
        else next.delete(path);
        return next;
      });
    },
    [allFiles, viewKey],
  );

  const onToggleFile = useCallback((path: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const models = useMemo<FileModel[]>(
    () =>
      files.map((file) => {
        const entry = data.entries.get(file.path);
        return {
          file,
          state: entry?.state ?? 'loading',
          diff: entry?.diff ?? null,
          collapsed: collapsed.has(file.path),
          expanded: entry?.expanded ?? NO_LINES,
        };
      }),
    [files, data.entries, collapsed],
  );

  // ----------------------------------------------------------------- layout

  const wide = width >= WIDE;
  const [listed, setListed] = useState<boolean | undefined>(() => treeChoice.get(threadId));
  const beside = wide && (listed ?? allFiles.length >= TREE_FROM);
  const canSplit = (beside ? width - TREE : width) >= SPLIT_MIN;
  const layout: Layout = wantSplit && canSplit ? 'split' : 'unified';
  // The diff says how much room its lines have; until it has, what is left of the panel.
  const [room, setRoom] = useState(0);
  const across = room > 0 ? room : beside ? width - TREE : width;
  const side = layout === 'split' ? across / 2 : across;
  const wraps = wantWrap === 'auto' ? side < WRAP_UNDER : wantWrap === 'on';
  const metrics = useMemo<Metrics>(
    () => ({ line: cell.line, file: 36, hunk: 28, note: 40, picture: 200, space: 12, kept: 32 }),
    [cell.line],
  );
  // A new file is one hunk and the file's own actions are the ones that apply: its hunk
  // gets no row. Kept as text so the rows are not rebuilt each time the status is read again.
  const untrackedKey = useMemo(
    () =>
      (status?.files ?? [])
        .filter((file) => file.unstaged === 'untracked')
        .map((file) => file.path)
        .join('\n'),
    [status],
  );
  // The thread's notes: those of this view are drawn under their lines.
  const notes = useThreadNotes(threadId);
  const notesByFile = useMemo(() => {
    const map = new Map<string, LineNote[]>();
    for (const note of notes) {
      const list = map.get(note.path) ?? [];
      list.push(note);
      map.set(note.path, list);
    }
    return map;
  }, [notes]);
  const model = useMemo(() => {
    const untracked = new Set(untrackedKey === '' ? [] : untrackedKey.split('\n'));
    return buildRows(models, layout, metrics, {
      hunkActions: (path) => scopeId === 'uncommitted' && !untracked.has(path),
      // An old commit is not the local work a note asks to change.
      notes: (path) => (scopeId === 'commits' ? NO_NOTES : (notesByFile.get(path) ?? NO_NOTES)),
      wrap: wraps && side > 0 ? { room: side, char: cell.char } : null,
    });
  }, [models, layout, metrics, scopeId, untrackedKey, notesByFile, wraps, side, cell.char]);

  // A file asked for by name: opened if it was folded, then brought to the top.
  useEffect(() => {
    if (wanted === null || !model.fileRows.has(wanted)) return;
    if (collapsed.has(wanted)) {
      onToggleFile(wanted);
      return;
    }
    handle.current?.scrollToFile(wanted);
    setWanted(null);
  }, [wanted, model, collapsed, onToggleFile]);

  // ------------------------------------------------------------------- find

  const [find, setFind] = useState({ open: false, query: '', at: 0 });
  const findField = useRef<HTMLInputElement>(null);
  const query = useDeferredValue(find.query);
  const matches = useMemo(
    () => (find.open ? findMatches(model.rows, query) : []),
    [find.open, model.rows, query],
  );
  const matchIndex = matches.length === 0 ? -1 : Math.min(find.at, matches.length - 1);
  const matchRow = matches[matchIndex]?.row ?? -1;
  useEffect(() => {
    if (matchRow >= 0) handle.current?.revealRow(matchRow);
  }, [matchRow]);
  const moveFind = (by: 1 | -1): void => {
    if (matches.length === 0) return;
    setFind((previous) => ({
      ...previous,
      at: (Math.min(previous.at, matches.length - 1) + by + matches.length) % matches.length,
    }));
  };
  const openFind = (): void => {
    setFind((previous) => ({ ...previous, open: true }));
    requestAnimationFrame(() => {
      findField.current?.focus();
      findField.current?.select();
    });
  };
  const closeFind = (): void => {
    setFind({ open: false, query: '', at: 0 });
    handle.current?.scroller()?.focus({ preventScroll: true });
  };

  const onKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      event.stopPropagation();
      openFind();
    }
  };

  // ---------------------------------------------------------------- actions

  const changes = useMemo(() => {
    const map = new Map<string, FileChange>();
    for (const file of status?.files ?? []) map.set(file.path, file);
    return map;
  }, [status]);
  const staged = useMemo(() => {
    const set = new Set<string>();
    if (scopeId !== 'uncommitted') return set;
    for (const file of status?.files ?? []) {
      if (file.staged !== null && file.unstaged === null) set.add(file.path);
    }
    return set;
  }, [status, scopeId]);

  const fail = (error: unknown): void => {
    const code = (error as { code?: unknown } | null)?.code;
    toast({ text: code === 'git.stale_hunk' ? s.failStale : s.couldNot, tone: 'error' });
    data.reload();
  };
  const absolute = (path: string): string =>
    `${(data.summary?.root ?? folder).replace(/\\/g, '/').replace(/\/+$/, '')}/${path}`;

  const fileMenu = (file: FileModel): ReactNode => {
    const { path, status: kind } = file.file;
    const change = scopeId === 'uncommitted' ? changes.get(path) : undefined;
    return (
      <>
        {change !== undefined && change.unstaged !== null && (
          <MenuItem
            icon="plus"
            onSelect={() =>
              void host.call('git.stage', { folder, paths: [path], hunk: null }).catch(fail)
            }
          >
            {s.stage}
          </MenuItem>
        )}
        {change !== undefined && change.staged !== null && (
          <MenuItem
            icon="minus"
            onSelect={() =>
              void host.call('git.unstage', { folder, paths: [path], hunk: null }).catch(fail)
            }
          >
            {s.unstage}
          </MenuItem>
        )}
        {kind !== 'deleted' && (
          <MenuItem
            icon="square-pen"
            onSelect={() =>
              void host
                .call('files.open', { path: absolute(path) })
                .catch(() => toast({ text: s.openFailed, tone: 'error' }))
            }
          >
            {s.openInEditor}
          </MenuItem>
        )}
        <MenuItem
          icon="copy"
          onSelect={() => void copyText(path).then((ok) => ok && toast({ text: s.pathCopied }))}
        >
          {s.copyPath}
        </MenuItem>
        {scopeId === 'uncommitted' && (
          <>
            <MenuSeparator />
            <MenuItem
              icon="trash"
              tone="danger"
              onSelect={() => {
                const created = change?.unstaged === 'untracked' || kind === 'added';
                void confirm({
                  title: s.discardFileTitle(path),
                  body: created
                    ? s.discardNewFileBody
                    : s.discardFileBody(file.file.added ?? 0, file.file.removed ?? 0),
                  confirmLabel: s.discard,
                  danger: true,
                }).then((yes) => {
                  if (!yes) return;
                  host
                    .call('git.discard', { folder, paths: [path], hunk: null })
                    .then(() => toast({ text: s.discarded }))
                    .catch(fail);
                });
              }}
            >
              {s.discardFile}
            </MenuItem>
          </>
        )}
      </>
    );
  };

  const hunkMenu =
    scopeId !== 'uncommitted'
      ? null
      : (row: Extract<Row, { kind: 'hunk' }>): ReactNode => {
          const change = changes.get(row.path);
          // A new file is one hunk: the file's own actions are the ones that apply.
          if (change === undefined || change.unstaged === 'untracked') return null;
          const hunk = { path: row.path, header: row.hunk.header };
          const canStage = change.unstaged !== null && change.staged === null;
          const canUnstage = change.staged !== null && change.unstaged === null;
          const added = row.hunk.lines.filter((line) => line.kind === 'add').length;
          const removed = row.hunk.lines.filter((line) => line.kind === 'del').length;
          return (
            <>
              {canStage && (
                <MenuItem
                  icon="plus"
                  onSelect={() =>
                    void host.call('git.stage', { folder, paths: null, hunk }).catch(fail)
                  }
                >
                  {s.stageHunk}
                </MenuItem>
              )}
              {canUnstage && (
                <MenuItem
                  icon="minus"
                  onSelect={() =>
                    void host.call('git.unstage', { folder, paths: null, hunk }).catch(fail)
                  }
                >
                  {s.unstageHunk}
                </MenuItem>
              )}
              <MenuItem
                icon="trash"
                tone="danger"
                onSelect={() => {
                  void confirm({
                    title: s.discardHunkTitle(row.path),
                    body: s.discardHunkBody(added, removed),
                    confirmLabel: s.discard,
                    danger: true,
                  }).then((yes) => {
                    if (!yes) return;
                    host
                      .call('git.discard', { folder, paths: [row.path], hunk })
                      .then(() => toast({ text: s.discarded }))
                      .catch(fail);
                  });
                }}
              >
                {s.discardHunk}
              </MenuItem>
            </>
          );
        };

  // Notes are written on the local work: a turn's changes, the uncommitted ones, the branch's.
  // Beside the terminals there is no thread to send them to: they go to the terminal in use.
  const target = useMessageTarget(threadId);
  const canAdd = target !== null;
  const canNote = scopeId !== 'commits' && (canAdd || desk === null);

  const noteScope = (): NoteScope =>
    scopeId === 'turn' && turn !== null
      ? { kind: 'turn', turnId: turn.turnId }
      : scopeId === 'branch'
        ? { kind: 'branch' }
        : { kind: 'uncommitted' };
  const noteFields = (path: string, note: string) => ({
    path,
    toolPath: toolPathOf(data.summary?.root ?? folder, folder, path),
    note,
    scope: noteScope(),
    now: Date.now(),
  });
  const keep = (note: LineNote | null): void => {
    if (note === null) toast({ text: s.couldNot, tone: 'error' });
    else if (!addNote(threadId, note)) toast({ text: s.notesFull(MAX_NOTES), tone: 'error' });
  };
  const onNote = (path: string, lines: readonly DiffLine[], note: string): void =>
    keep(noteOnLines(lines, noteFields(path, note)));
  const onNoteFile = (path: string, note: string): void => keep(noteOnFile(noteFields(path, note)));
  const onEditNote = useCallback(
    (id: string, note: string): void => editNote(threadId, id, note),
    [threadId],
  );
  const onRemoveNote = useCallback((id: string): void => removeNotes(threadId, [id]), [threadId]);

  // A note picked from the bar's list: its view comes to the front, then the note into view.
  const [wantedNote, setWantedNote] = useState<string | null>(null);
  const showNote = (note: LineNote): void => {
    if (note.scope.kind === 'turn') {
      setPicked('turn');
      setTurnId(note.scope.turnId);
    } else setPicked(note.scope.kind);
    setCommit(null);
    setShowFiles(false);
    if (collapsed.has(note.path)) onToggleFile(note.path);
    setWantedNote(note.id);
  };
  useEffect(() => {
    if (wantedNote === null) return;
    const index = model.rows.findIndex((row) => row.key === `k:${wantedNote}`);
    if (index < 0) return;
    handle.current?.revealRow(index);
    setWantedNote(null);
  }, [wantedNote, model]);

  const [sending, setSending] = useState(false);
  const sendNow = (): void => {
    if (sending) return;
    setSending(true);
    sendNotes(threadId, notes)
      .catch((error: unknown) => report(error))
      .finally(() => setSending(false));
  };

  const askUndo = async (): Promise<void> => {
    if (turn === null) return;
    const asked = { threadId, turnId: turn.turnId };
    try {
      // The confirm counts what the undo will do now: a file discarded since the turn is
      // already as it was, so it is not counted, and the toast after says the same numbers.
      const planned = await planUndo(asked);
      if (planned.restored.length === 0 && planned.removed.length === 0) {
        toast(s.nothingToUndo);
        return;
      }
      // A file the turn created did not exist before it: undoing takes it away.
      const yes = await confirm({
        title: s.undoTurnTitle,
        body: s.undoTurnBody(planned.restored.length, planned.removed.length),
        confirmLabel: s.undo,
        danger: true,
      });
      if (!yes) return;
      const result = await undoTurn(asked);
      sayUndone(threadId, result, s.turnUndone(result.restored.length, result.removed.length));
    } catch (error) {
      report(error);
    }
  };

  // ----------------------------------------------------------------- render

  // A terminal's own copy says which branch it is: beside it there may be another one's.
  const home = desk === null ? null : projects.find((project) => project.id === desk.projectId);
  const copyBranch = home == null || samePath(home.path, folder) ? null : (facts?.branch ?? null);

  const labels: Record<ScopeId, string> = {
    turn: s.scopeTurn,
    uncommitted: s.scopeUncommitted,
    branch: s.scopeBranch,
    commits: s.scopeCommits,
  };
  const totals = data.summary?.totals ?? (early === null ? null : (status?.totals ?? null));
  // Until the sides compared are known there is nothing to read a picture from.
  const compared = data.summary;
  const filePicture = (file: DiffFile): ReactNode =>
    compared === null ? null : (
      <FilePicture
        folder={folder}
        file={file}
        from={compared.from}
        to={compared.to}
        stamp={stamp}
        words={s}
      />
    );

  const picking = scopeId === 'commits' && commit === null;
  const none: Record<ScopeId, string> = {
    turn: s.noChangesTurn,
    uncommitted: made === 'untouched' ? s.noChangesYet : s.noChangesUncommitted,
    branch: s.noChangesBranch,
    commits: s.noChangesCommit,
  };

  const fileList = (
    <FileList
      files={files}
      total={allFiles.length}
      filter={filter}
      onFilter={setFilter}
      current={topFile}
      viewed={viewed}
      words={s}
      onPick={(path) => {
        setShowFiles(false);
        setWanted(path);
      }}
      onViewed={onViewed}
    />
  );

  let main: ReactNode;
  if (!ready) {
    main = <Loading />;
  } else if (picking) {
    main =
      commits === null ? (
        <Loading />
      ) : commits.length === 0 ? (
        <EmptyState icon="git-commit" line={s.noChangesBranch} />
      ) : (
        <ul className="ship-commits" data-ship="commits">
          {commits.map((entry) => (
            <li key={entry.sha}>
              <button type="button" className="ship-commit-row" onClick={() => setCommit(entry)}>
                <span className="ship-commit-subject">{entry.subject}</span>
                <span className="ship-commit-meta">
                  <span className="ship-sha">{entry.sha.slice(0, 7)}</span>
                  <span>{entry.author}</span>
                  <RelativeTime date={entry.at} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      );
  } else if (data.error !== null && data.summary === null) {
    main = (
      <EmptyState
        icon="circle-alert"
        line={s.loadFailed}
        action={
          <Button variant="outline" size={28} onClick={data.reload}>
            {s.retry}
          </Button>
        }
      />
    );
  } else if (data.summary === null && early === null) {
    main = <Loading />;
  } else if (allFiles.length === 0) {
    main = <EmptyState icon="check" line={none[scopeId]} />;
  } else if (!wide && showFiles) {
    main = fileList;
  } else {
    main = (
      <>
        {beside && fileList}
        <DiffView
          handle={handle}
          model={model}
          files={models}
          layout={layout}
          metrics={metrics}
          charWidth={cell.char}
          words={s}
          matches={matches}
          matchIndex={matchIndex}
          canNote={canNote}
          viewed={viewed}
          staged={staged}
          fileMenu={fileMenu}
          filePicture={filePicture}
          hunkMenu={hunkMenu}
          onToggleFile={onToggleFile}
          onViewed={onViewed}
          onExpand={(path, hunkIndex) =>
            void data.expand(path, hunkIndex).then((ok) => {
              if (!ok) toast({ text: s.couldNot, tone: 'error' });
            })
          }
          onLoad={data.load}
          onNote={onNote}
          onNoteFile={onNoteFile}
          onEditNote={onEditNote}
          onRemoveNote={onRemoveNote}
          onTopFile={setTopFile}
          onRoom={setRoom}
        />
      </>
    );
  }

  const showTools =
    ready && !picking && (data.summary !== null || early !== null) && allFiles.length > 0;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Ctrl+F anywhere in the panel opens its find
    <div
      ref={root}
      className="ship-changes"
      data-wide={wide ? '' : undefined}
      data-ship="changes"
      data-scope={scopeId}
      onKeyDown={onKeys}
    >
      <span ref={probe} className="ship-probe" aria-hidden>
        0000000000
      </span>
      {/* One row: what is compared, what it counts, and the tools of the view. */}
      <div className="dock-bar ship-tools" data-ship="changes-head">
        {scopeId === 'commits' && commit !== null ? (
          <>
            <IconButton
              label={s.backToCommits}
              icon="arrow-left"
              size={28}
              data-ship="commits-back"
              onClick={() => setCommit(null)}
            />
            <span className="ship-commit-subject" title={commit.subject}>
              {commit.subject}
            </span>
            {width >= ROOMY && <span className="ship-sha">{commit.sha.slice(0, 7)}</span>}
          </>
        ) : ready && available.length > 1 ? (
          <Menu
            trigger={
              <ChevronControl
                aria-label={`${s.scopeLabel}: ${labels[scopeId]}`}
                label={labels[scopeId]}
                className="ship-scope"
                data-ship="scope"
              />
            }
          >
            <MenuRadioGroup
              value={scopeId}
              onValueChange={(value: ScopeId) => {
                setPicked(value);
                setCommit(null);
                setShowFiles(false);
              }}
            >
              {available.map((value) => (
                <MenuRadioItem key={value} value={value} icon={SCOPE_ICONS[value]}>
                  {labels[value]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </Menu>
        ) : (
          ready && <span className="ship-scope-only">{labels[scopeId]}</span>
        )}
        {showTools && (
          <>
            {width >= ROOMY && (
              <span className="ship-totals" data-ship="files-count">
                {s.filesChip(allFiles.length)}
              </span>
            )}
            {totals !== null && <Counts added={totals.added} removed={totals.removed} />}
            {viewed.size > 0 && width >= ROOMY && (
              <span className="ship-totals">{s.viewedCount(viewed.size, allFiles.length)}</span>
            )}
          </>
        )}
        {copyBranch !== null && (
          <span className="ship-totals ship-where" title={copyBranch} data-ship="branch">
            <Icon name="git-branch" size={14} />
            <span className="ui-label">{copyBranch}</span>
          </span>
        )}
        <span className="ship-grow" />
        {showTools && (
          <>
            {scopeId === 'turn' && undoneBy !== null && (
              <>
                <span className="ship-totals" data-ship="turn-undone">
                  {s.turnUndoneTag}
                </span>
                {canUndo && (
                  <Button
                    variant="quiet"
                    size={28}
                    icon="redo"
                    data-ship="redo-turn"
                    onClick={() => void redoChanges(threadId, undoneBy)}
                  >
                    {s.redo}
                  </Button>
                )}
              </>
            )}
            {scopeId === 'turn' &&
              undoneBy === null &&
              canUndo &&
              (wide ? (
                // With room, the one action of this scope says what it does.
                <Button
                  variant="quiet"
                  size={28}
                  icon="undo"
                  data-ship="undo-turn"
                  onClick={() => void askUndo()}
                >
                  {s.undoTurnShort}
                </Button>
              ) : (
                <IconButton
                  label={s.undoTurn}
                  icon="undo"
                  size={28}
                  data-ship="undo-turn"
                  onClick={() => void askUndo()}
                />
              ))}
            <IconButton
              label={s.showFiles}
              icon="list-tree"
              size={28}
              pressed={wide ? beside : showFiles}
              data-ship="files-toggle"
              onClick={() => {
                if (!wide) {
                  setShowFiles((shown) => !shown);
                  return;
                }
                treeChoice.set(threadId, !beside);
                setListed(!beside);
              }}
            />
            <IconButton
              label={s.findInDiff}
              icon="search"
              keys="Ctrl+F"
              size={28}
              pressed={find.open}
              onClick={() => (find.open ? closeFind() : openFind())}
            />
            <Menu
              align="end"
              trigger={
                <IconButton
                  label={s.viewOptions}
                  icon="ellipsis"
                  size={28}
                  data-ship="view-options"
                />
              }
            >
              <MenuCheckItem
                icon="wrap-text"
                checked={wraps}
                onCheckedChange={(on) => void setSetting('ship.diffWrap', on ? 'on' : 'off')}
              >
                {s.wrapLines}
              </MenuCheckItem>
              {canSplit && (
                <MenuCheckItem
                  icon="columns"
                  checked={wantSplit}
                  data-ship="layout"
                  onCheckedChange={(on) => void setSetting('ship.diffSplit', on)}
                >
                  {s.split}
                </MenuCheckItem>
              )}
              <MenuCheckItem
                icon="eraser"
                checked={ignoreWhitespace}
                onCheckedChange={(on) => void setSetting('ship.diffIgnoreWhitespace', on)}
              >
                {s.ignoreWhitespace}
              </MenuCheckItem>
            </Menu>
          </>
        )}
        {desk !== null && <GitAction context={desk} compact={width < ROOMY} />}
      </div>
      {showTools && find.open && (
        <div className="ship-bar ship-find-bar" data-ship="find">
          <SearchField
            ref={findField}
            fieldClassName="ship-find-field"
            aria-label={s.findInDiff}
            placeholder={s.findPlaceholder}
            value={find.query}
            onChange={(event) => setFind({ open: true, query: event.target.value, at: 0 })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                moveFind(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeFind();
              }
            }}
          />
          <span className="ship-totals" data-ship="find-count">
            {find.query === ''
              ? ''
              : matches.length === 0
                ? s.findNone
                : s.findCount(matchIndex + 1, matches.length)}
          </span>
          <IconButton
            label={s.findPrevious}
            icon="chevron-up"
            size={24}
            disabled={matches.length === 0}
            onClick={() => moveFind(-1)}
          />
          <IconButton
            label={s.findNext}
            icon="chevron-down"
            size={24}
            disabled={matches.length === 0}
            onClick={() => moveFind(1)}
          />
          <IconButton label={s.closeFind} icon="x" size={24} onClick={closeFind} />
        </div>
      )}
      <div className="ship-body">{main}</div>
      {notes.length > 0 && (
        <NotesBar
          notes={notes}
          words={s}
          sending={sending}
          canAdd={canAdd}
          addLabel={target?.words?.().add ?? s.notesToMessage}
          onShow={showNote}
          onRemove={onRemoveNote}
          onAddToMessage={() => void addNotesToMessage(threadId, notes)}
          {...(desk === null ? { onSend: sendNow } : {})}
        />
      )}
    </div>
  );
}

const NO_FILES: readonly DiffFile[] = [];

/** A file of the folder's status as the diff will name it, its counts staged and not together. */
function asDiffFile(change: FileChange): DiffFile {
  const kind = change.staged ?? change.unstaged;
  const add = (a: number | null | undefined, b: number | null | undefined): number | null =>
    a == null && b == null ? null : (a ?? 0) + (b ?? 0);
  return {
    path: change.path,
    oldPath: change.oldPath,
    status:
      kind === 'untracked' || kind === null ? 'added' : kind === 'conflicted' ? 'modified' : kind,
    added: add(change.stagedLines?.added, change.unstagedLines?.added),
    removed: add(change.stagedLines?.removed, change.unstagedLines?.removed),
    binary: change.binary,
  };
}

function Loading() {
  return (
    <div className="ship-loading" aria-busy>
      <Skeleton width="42%" />
      <Skeleton width="78%" />
      <Skeleton width="64%" />
      <Skeleton width="70%" />
    </div>
  );
}
