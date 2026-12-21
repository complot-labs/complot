import {
  Fragment,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { RunScript } from '../../../../shared/projects';
import { RpcError } from '../../../../shared/rpc/errors';
import type { ShellInfo, TerminalInfo } from '../../../../shared/terminal';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator, MenuSub } from '../../../ui/Menu';
import { MiddleTruncate } from '../../../ui/Row';
import { SplitButton } from '../../../ui/SplitButton';
import { Splitter } from '../../../ui/Splitter';
import { toast } from '../../../ui/Toast';
import { copyTitle } from '../../code/place';
import { useCopyName } from '../../code/use-place';
import { messageTarget, panel, panelFill, usePanelFill } from '../../code/workbench';
import { type FindCount, findCount } from '../../terminal/find';
import { TerminalView, type TerminalViewHandle } from '../../terminal/TerminalView';
import { openTab } from '../actions';
import { useIntent } from '../hooks';
import type { DockTabProps } from '../kinds';
import { FindBar } from '../parts/FindBar';
import { Loading, PreparingWorkspace } from '../parts/Waiting';
import { getLayout, type Intent } from '../store';
import { dockStrings } from '../strings';
import {
  commandLabel,
  commandNamed,
  failed,
  fenced,
  focusedSession,
  folderLabel,
  folderOf,
  isBusy,
  isStarted,
  paneClosed,
  paneFocused,
  paneSize,
  readState,
  resized,
  restarted,
  type SplitDirection,
  type StartProblem,
  sameState,
  sessionsGone,
  splitAdded,
  started,
  startProblem,
  type TerminalTabState,
  toPatch,
  toState,
  withShell,
} from './lifecycle';
import {
  dismissAddress,
  endedByPerson,
  getSessions,
  markEnded,
  putSession,
  refreshSessions,
  sessionsListed,
  useDismissedAddresses,
  useSessions,
} from './sessions';
import { lostWords, terminalTabStrings } from './strings';
import './terminal-tab.css';

/**
 * The body of a terminal tab: the tool row, at most one line that speaks, and
 * one shell or two side by side. Mounted only while the tab is in front; the
 * shells themselves live in the host and keep running without it. Nothing
 * here starts a shell unless the person asked (a press on the tab, `+`, the
 * action in the middle, a request).
 */
export default function TerminalTab(props: DockTabProps) {
  const cwd = props.context.cwd;
  if (cwd === null) return <PreparingWorkspace />;
  return <TerminalBody {...props} cwd={cwd} />;
}

/** Tabs whose shell is on its way, as `thread tab`: a body that comes back does not start a second one. */
const starting = createStore<ReadonlySet<string>>(new Set());

function setStarting(key: string, on: boolean): void {
  starting.set((keys) => {
    if (keys.has(key) === on) return keys;
    const next = new Set(keys);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  });
}

interface Shells {
  readonly shells: readonly ShellInfo[];
  readonly defaultId: string | null;
}

const NO_SHELLS: Shells = { shells: [], defaultId: null };
let shellsOnce: Promise<Shells> | null = null;
/** The answer, once it came: a body that mounts later draws with it at once. */
let shellsKnown: Shells = NO_SHELLS;

/** The shells of this computer, asked once per window. */
function loadShells(): Promise<Shells> {
  shellsOnce ??= host
    .call('terminal.shells')
    .then((found) => {
      shellsKnown = found;
      return found;
    })
    .catch((error: unknown) => {
      shellsOnce = null;
      reportError('error', error);
      return NO_SHELLS;
    });
  return shellsOnce;
}

/** Ends a session through the terminal domain, which ends the shell and everything it started. */
function closeSession(id: string): void {
  host.call('terminal.close', { id }).catch((error: unknown) => reportError('error', error));
}

function problemOf(error: unknown): StartProblem {
  const kind = startProblem(error instanceof RpcError ? error.code : null);
  if (kind === 'other') reportError('error', error);
  return kind;
}

/** The smallest pane a handle leaves, side by side and one above the other. */
const MIN_PANE = { row: 120, column: 72 } as const;

/** Something did not start: what, and the one way on. */
interface Notice {
  readonly kind: StartProblem;
  readonly retry: () => void;
  /** The same with the person's default shell, when a chosen shell was the problem. */
  readonly withDefault?: () => void;
}

function noticeFor(error: unknown, retry: () => void, withDefault: (() => void) | null): Notice {
  const kind = problemOf(error);
  return kind === 'shell' && withDefault !== null ? { kind, retry, withDefault } : { kind, retry };
}

/** Requests whose command was already typed (or could not be): each is answered once. */
const typedFor = new WeakSet<object>();

function TerminalBody({
  tab,
  context,
  request,
  remember,
  cwd,
}: DockTabProps & { readonly cwd: string }) {
  const s = useStrings(terminalTabStrings);
  const d = useStrings(dockStrings);
  const threadId = context.threadId;
  const copy = useCopyName(threadId);
  const tabId = tab.id;
  const tabKey = `${threadId} ${tabId}`;
  const { sessions, ready } = useSessions();
  const dismissed = useDismissedAddresses();

  // What the tab remembers, less the sessions the host no longer has.
  const stored = useMemo(() => readState(tab.state), [tab.state]);
  const state = useMemo(
    () => (ready ? sessionsGone(stored, (id) => sessions.has(id)) : stored),
    [ready, stored, sessions],
  );
  useEffect(() => {
    if (state !== stored) remember(toPatch(state));
  }, [state, stored, remember]);

  const frontId = focusedSession(state);
  const front = frontId === null ? undefined : sessions.get(frontId);
  const isStarting = useStore(starting).has(tabKey);

  const views = useRef(new Map<string, TerminalViewHandle>());
  const paneElements = useRef(new Map<string, HTMLElement>());
  /** A session whose view takes the focus as soon as it is on screen. */
  const focusWish = useRef<string | null>(null);
  /** Where the focus goes when a menu of the tool row closes: back into the shell after an action on it. */
  const afterMenu = useRef<HTMLElement | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [shells, setShells] = useState<Shells>(shellsKnown);
  const [scripts, setScripts] = useState<readonly RunScript[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [count, setCount] = useState<FindCount | null>(null);
  const [selection, setSelection] = useState('');
  const findField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void loadShells().then((found) => {
      if (live) setShells(found);
    });
    return () => {
      live = false;
    };
  }, []);

  const loadScripts = useCallback((): (() => void) => {
    let live = true;
    host
      .call('terminal.scripts', { root: cwd })
      .then((found) => {
        if (live) setScripts(found);
      })
      .catch(() => {
        if (live) setScripts([]);
      });
    return () => {
      live = false;
    };
  }, [cwd]);
  useEffect(loadScripts, [loadScripts]);

  /** The scripts of this thread that run now, by name. */
  const runningScripts = useMemo(() => {
    const running = new Map<string, TerminalInfo>();
    for (const info of sessions.values()) {
      if (info.owner === threadId && info.task !== null && isBusy(info)) {
        running.set(info.task, info);
      }
    }
    return running;
  }, [sessions, threadId]);

  /**
   * Applies a change to what the tab remembers, read fresh: an answer from
   * the host can arrive after this body is gone. Null when the tab was closed
   * meanwhile; otherwise the state after the change.
   */
  const change = useCallback(
    (next: (current: TerminalTabState) => TerminalTabState): TerminalTabState | null => {
      const found = getLayout(threadId)?.tabs.find((item) => item.id === tabId);
      if (found === undefined) return null;
      const current = readState(found.state);
      const known = getSessions();
      const live = sessionsListed() ? sessionsGone(current, (id) => known.has(id)) : current;
      const after = next(live);
      if (!sameState(after, current)) remember(toPatch(after));
      return after;
    },
    [threadId, tabId, remember],
  );

  const focusSession = (id: string | null): void => {
    if (id === null) return;
    const view = views.current.get(id);
    if (view === undefined) focusWish.current = id;
    else view.focus();
  };
  // After every render: a view that was waited for is there now.
  useEffect(() => {
    const id = focusWish.current;
    const view = id === null ? undefined : views.current.get(id);
    if (view === undefined) return;
    focusWish.current = null;
    view.focus();
  });

  /** The text field of a pane's shell: what a menu gives the focus back to. */
  const shellField = (id: string | null): HTMLElement | null =>
    id === null ? null : (paneElements.current.get(id)?.querySelector('textarea') ?? null);
  const frontView = (): TerminalViewHandle | undefined =>
    frontId === null ? undefined : views.current.get(frontId);

  // ------------------------------------------------------------- starting

  const create = async (shellId: string | null): Promise<TerminalInfo> => {
    const info = await host.call('terminal.create', {
      cwd,
      owner: threadId,
      ...(shellId === null ? {} : { shellId }),
    });
    putSession(info);
    return info;
  };

  const start = async (shellId: string | null): Promise<void> => {
    if (starting.get().has(tabKey)) return;
    setStarting(tabKey, true);
    setNotice(null);
    try {
      const info = await create(shellId);
      const after = change((current) =>
        isStarted(current) ? current : withShell(started(current, info.id), shellId),
      );
      // The tab was closed, or got its shell another way, while this one started.
      if (after?.sessions.includes(info.id)) focusSession(info.id);
      else closeSession(info.id);
    } catch (error) {
      setNotice(
        noticeFor(
          error,
          () => void start(shellId),
          shellId === null ? null : () => void start(null),
        ),
      );
    } finally {
      setStarting(tabKey, false);
    }
  };

  const split = async (direction: SplitDirection, shellId: string | null): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setNotice(null);
    try {
      const info = await create(shellId);
      const after = change((current) => splitAdded(current, info.id, direction));
      if (after?.sessions.includes(info.id)) focusSession(info.id);
      else closeSession(info.id);
    } catch (error) {
      setNotice(
        noticeFor(
          error,
          () => void split(direction, shellId),
          shellId === null ? null : () => void split(direction, null),
        ),
      );
    } finally {
      working.current = false;
    }
  };

  /** A project script: in this tab while it has no shell, else in a tab of its own right after. */
  const run = async (name: string): Promise<void> => {
    setNotice(null);
    try {
      const info = await host.call('terminal.runScript', { root: cwd, name, owner: threadId });
      putSession(info);
      const after = change((current) => (isStarted(current) ? current : started(current, info.id)));
      if (after === null) closeSession(info.id);
      else if (after.sessions.includes(info.id)) focusSession(info.id);
      else {
        const opened = openTab(context, 'terminal', toState(started(readState({}), info.id)), {
          after: tabId,
          intent: 'focus',
        });
        if (opened === null) closeSession(info.id);
      }
    } catch (error) {
      setNotice(noticeFor(error, () => void run(name), null));
    }
  };

  const restart = async (info: TerminalInfo): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setNotice(null);
    try {
      let next: TerminalInfo;
      if (info.kind === 'task' && info.task !== null) {
        next = await host.call('terminal.runScript', {
          root: info.cwd,
          name: info.task,
          owner: threadId,
        });
      } else {
        // A name the person gave is kept; the shell's own name comes back by itself.
        const label = shells.shells.find((shell) => shell.id === info.shellId)?.label;
        next = await host.call('terminal.create', {
          cwd: info.cwd,
          shellId: info.shellId,
          owner: threadId,
          ...(label !== undefined && label !== info.title ? { title: info.title } : {}),
        });
      }
      putSession(next);
      const after = change((current) => restarted(current, info.id, next.id));
      if (after?.sessions.includes(next.id)) {
        closeSession(info.id);
        focusSession(next.id);
      } else closeSession(next.id);
    } catch (error) {
      setNotice(noticeFor(error, () => void restart(info), null));
    } finally {
      working.current = false;
    }
  };

  // --------------------------------------------------------------- ending

  /** Ends a shell and what runs in it; the session stays, as exited. Asks first when a command runs. */
  const kill = async (info: TerminalInfo, title: string): Promise<void> => {
    if (isBusy(info)) {
      const sure = await confirm({
        title,
        body: lostWords(s, [commandLabel(info)], commandNamed(info)),
        confirmLabel: s.stop,
        danger: true,
      });
      if (!sure) return;
    }
    markEnded(info.id);
    host
      .call('terminal.kill', { id: info.id })
      .catch((error: unknown) => reportError('error', error));
  };

  const closePane = async (id: string): Promise<void> => {
    const info = getSessions().get(id);
    if (info !== undefined && isBusy(info)) {
      const sure = await confirm({
        title: s.closePaneTitle,
        body: lostWords(s, [commandLabel(info)], commandNamed(info)),
        confirmLabel: s.close,
        danger: true,
      });
      if (!sure) return;
    }
    const after = change((current) => paneClosed(current, current.sessions.indexOf(id)));
    closeSession(id);
    focusSession(after === null ? null : focusedSession(after));
  };

  // ------------------------------------------------- asked for, or reached

  const wish = useRef<Intent | null>(null);
  const [wished, setWished] = useState(0);
  useIntent(threadId, tabId, (intent) => {
    if (intent === 'ask' || wish.current === null) wish.current = intent;
    setWished((count) => count + 1);
  });
  const act = useRef({ start, focusSession });
  act.current = { start, focusSession };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wished` is the signal that the tab was asked for
  useEffect(() => {
    const intent = wish.current;
    if (intent === null) return;
    if (!ready) {
      // Whether a remembered shell still lives is not known yet: ask (again, if the first answer failed).
      void refreshSessions();
      return;
    }
    wish.current = null;
    const id = focusedSession(state);
    if (id !== null) act.current.focusSession(id);
    else if (intent === 'ask') void act.current.start(state.shellId);
    else startButton.current?.focus();
  }, [wished, ready, state]);

  // A request may bring a command (a notice in the thread offers one). It is
  // typed at the prompt and left there: the person runs it, nothing runs by itself.
  useEffect(() => {
    if (request === null || typedFor.has(request)) return;
    const command =
      typeof request.command === 'string' ? request.command.replace(/\s+/g, ' ').trim() : '';
    if (command === '') {
      typedFor.add(request);
      return;
    }
    // The shell the request asked for may still be on its way.
    const id = focusedSession(state);
    const info = id === null ? undefined : sessions.get(id);
    if (id === null || info === undefined || info.status !== 'running') return;
    typedFor.add(request);
    if (isBusy(info)) {
      // Typing now would go to the program that runs, not to a prompt.
      toast({ text: s.notTyped(command) });
      return;
    }
    host
      .call('terminal.write', { id, data: command })
      .catch((error: unknown) => reportError('error', error));
  }, [request, state, sessions, s]);

  // ------------------------------------------------------------ the tools

  // While the find row is open, its count follows the shell in front: each step, and the
  // output that goes on arriving.
  useEffect(() => {
    if (!finding || frontId === null) return;
    const view = views.current.get(frontId);
    if (view === undefined) return;
    const stop = view.onFindResults((results) => {
      setCount(findCount(results));
      setNotFound(results.resultCount === 0);
    });
    return () => {
      stop();
      setCount(null);
    };
  }, [finding, frontId]);

  const search = (text: string, forward: boolean): void => {
    const view = frontView();
    if (view === undefined) return;
    if (text === '') {
      view.clearSearch();
      setNotFound(false);
      setCount(null);
      return;
    }
    setNotFound(!(forward ? view.findNext(text) : view.findPrevious(text)));
  };
  const openFind = (): void => {
    if (!finding) setFinding(true);
    else {
      findField.current?.focus();
      findField.current?.select();
    }
  };
  const closeFind = (): void => {
    setFinding(false);
    setNotFound(false);
    const view = frontView();
    view?.clearSearch();
    view?.focus();
  };
  const clear = (): void => {
    const view = frontView();
    view?.clear();
    view?.focus();
    // The session forgets the lines too, so they do not come back when this view attaches again.
    if (frontId !== null) void host.call('terminal.clear', { id: frontId }).catch(() => undefined);
  };

  const renameDone = useRef(true);
  /** True until the person touches the name field: the focus is still settling after the menu. */
  const renameFresh = useRef(false);
  const beginRename = (info: TerminalInfo): void => {
    renameDone.current = false;
    renameFresh.current = true;
    setRenaming(info.title);
  };
  const endRename = (commit: boolean): void => {
    if (renameDone.current) return;
    renameDone.current = true;
    const title = renaming?.trim() ?? '';
    setRenaming(null);
    if (front === undefined) return;
    if (commit && title !== front.title) {
      host
        .call('terminal.rename', { id: front.id, title })
        .then(putSession)
        .catch((error: unknown) => reportError('error', error));
    }
    focusSession(front.id);
  };

  const sendSelection = (): void => {
    const target = messageTarget(threadId);
    if (target === null || selection === '') return;
    target.insertText(selection);
    target.focus();
  };

  /** Keys of the tab, taken on the way down so the shell does not get them. */
  const onKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
    if (frontId === null) return;
    const key = event.key.toLowerCase();
    if (key !== 'f' && key !== 'k') return;
    event.preventDefault();
    event.stopPropagation();
    if (key === 'f') openFind();
    else clear();
  };

  // --------------------------------------------------------- the two panes

  const panes = useRef<HTMLDivElement>(null);
  const [extent, setExtent] = useState(0);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const shown = ready ? state.sessions : [];
  const splitShown = shown.length === 2 ? state.split : null;
  useEffect(() => {
    const element = panes.current;
    if (element === null || splitShown === null) return;
    const measure = (): void =>
      setExtent(splitShown === 'row' ? element.clientWidth : element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [splitShown]);
  const ratio = dragRatio ?? state.ratio;
  const first = splitShown === null ? null : paneSize(ratio, extent, MIN_PANE[splitShown]);

  // ------------------------------------------------------------- the view

  const rootName = copy === null ? null : copyTitle(copy);
  const title =
    front === undefined
      ? folderLabel(null, cwd, rootName)
      : front.kind === 'task'
        ? front.title
        : folderLabel(folderOf(front), cwd, rootName);
  const latest = front?.status === 'running' ? front.urls[front.urls.length - 1] : undefined;
  const address =
    latest !== undefined && front !== undefined && !dismissed(front.id, latest) ? latest : null;
  const idle = stored.sessions.length === 0 || (ready && state.sessions.length === 0);
  const filled = usePanelFill(threadId);

  return (
    <div className="dt-root" onKeyDownCapture={onKeys}>
      <div className="dock-bar">
        {renaming !== null && front !== undefined ? (
          <Input
            ref={(element) => {
              // The menu that asked for the name gives the focus here when it closes.
              afterMenu.current = element;
              if (element !== null && document.activeElement !== element) {
                element.focus();
                element.select();
              }
            }}
            size={28}
            fieldClassName="dt-rename"
            aria-label={s.renameLabel}
            value={renaming}
            onChange={(event) => {
              renameFresh.current = false;
              setRenaming(event.target.value);
            }}
            onBlur={(event) => {
              // The menu that asked for the name may give the focus back to its glyph: the field keeps it.
              const to = event.relatedTarget;
              if (renameFresh.current && to instanceof HTMLElement && to.closest('.dock-bar')) {
                renameFresh.current = false;
                event.target.focus();
                return;
              }
              endRename(true);
            }}
            onKeyDown={(event) => {
              renameFresh.current = false;
              if (event.key === 'Enter') {
                event.preventDefault();
                endRename(true);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                endRename(false);
              }
            }}
          />
        ) : (
          <span className="dock-bar-title">
            {/* A folder's name gives way in the middle: its end tells one worktree from another. */}
            <MiddleTruncate text={title} />
          </span>
        )}
        {scripts.length > 0 && (
          <Menu
            align="end"
            finalFocus={afterMenu}
            onOpenChange={(open) => {
              if (!open) return;
              afterMenu.current = null;
              loadScripts();
            }}
            trigger={<IconButton label={s.run} icon="play" />}
          >
            {scripts.map((script) => {
              const running = runningScripts.get(script.name);
              return running === undefined ? (
                <MenuItem key={script.name} icon="play" onSelect={() => void run(script.name)}>
                  {script.name}
                </MenuItem>
              ) : (
                <MenuItem
                  key={script.name}
                  leading={<span className="dt-run-dot" role="img" aria-label={s.running} />}
                  onSelect={() => void kill(running, s.stopScriptTitle(script.name))}
                >
                  {script.name}
                </MenuItem>
              );
            })}
          </Menu>
        )}
        {front !== undefined &&
          (splitShown === null ? (
            <Menu
              align="end"
              finalFocus={afterMenu}
              onOpenChange={(open) => {
                if (open) afterMenu.current = null;
              }}
              trigger={<IconButton label={s.split} icon="columns" />}
            >
              <MenuItem icon="columns" onSelect={() => void split('row', state.shellId)}>
                {s.splitRight}
              </MenuItem>
              <MenuItem icon="rows" onSelect={() => void split('column', state.shellId)}>
                {s.splitDown}
              </MenuItem>
            </Menu>
          ) : (
            <IconButton
              label={s.closePane}
              icon={splitShown === 'row' ? 'columns' : 'rows'}
              pressed
              onClick={() => void closePane(front.id)}
            />
          ))}
        <IconButton
          label={filled ? s.showChat : s.expand}
          icon={filled ? 'minimize' : 'maximize'}
          shortcut="dock.fillTerminal"
          pressed={filled}
          onClick={() => panelFill.set(threadId, !filled)}
        />
        {front !== undefined && (
          <IconButton
            label={s.find}
            icon="search"
            keys="Ctrl+Shift+F"
            pressed={finding}
            onClick={finding ? closeFind : openFind}
          />
        )}
        {front !== undefined && (
          <Menu
            align="end"
            finalFocus={afterMenu}
            onOpenChange={(open) => {
              if (!open) return;
              afterMenu.current = null;
              setSelection(
                messageTarget(threadId) === null ? '' : fenced(frontView()?.selection() ?? ''),
              );
            }}
            trigger={<IconButton label={d.more} icon="ellipsis" />}
          >
            {shells.shells.length > 0 && (
              <MenuSub icon="square-terminal" label={s.newWith}>
                {shells.shells.map((shell) => (
                  <MenuItem
                    key={shell.id}
                    onSelect={() => {
                      openTab(context, 'terminal', { shellId: shell.id }, { after: tabId });
                    }}
                  >
                    {shell.label}
                  </MenuItem>
                ))}
              </MenuSub>
            )}
            <MenuItem icon="pencil" onSelect={() => beginRename(front)}>
              {s.rename}
            </MenuItem>
            <MenuItem
              icon="eraser"
              keys="Ctrl+Shift+K"
              onSelect={() => {
                afterMenu.current = shellField(front.id);
                clear();
              }}
            >
              {s.clear}
            </MenuItem>
            {selection !== '' && (
              <MenuItem icon="message-square-plus" onSelect={sendSelection}>
                {s.sendSelection}
              </MenuItem>
            )}
            <MenuSeparator />
            {front.status === 'exited' ? (
              <MenuItem icon="rotate-cw" onSelect={() => void restart(front)}>
                {s.restart}
              </MenuItem>
            ) : (
              <MenuItem
                icon="power"
                tone="danger"
                onSelect={() => {
                  afterMenu.current = shellField(front.id);
                  void kill(front, s.killTitle);
                }}
              >
                {s.kill}
              </MenuItem>
            )}
          </Menu>
        )}
      </div>
      {finding && front !== undefined && (
        <FindBar
          value={query}
          onChange={(text) => {
            setQuery(text);
            search(text, true);
          }}
          onNext={() => search(query, true)}
          onPrevious={() => search(query, false)}
          onClose={closeFind}
          count={query === '' ? null : count}
          notFound={notFound}
          inputRef={findField}
        />
      )}
      {address !== null && front !== undefined && (
        <div className="dt-line">
          <span className="dt-line-text dt-address">{address}</span>
          <Button
            size={24}
            className="dt-line-words"
            onClick={() => panel.open({ kind: 'browser', url: address })}
          >
            {s.openInBrowser}
          </Button>
          <IconButton
            size={24}
            className="dt-line-glyph"
            label={s.openInBrowser}
            icon="globe"
            onClick={() => panel.open({ kind: 'browser', url: address })}
          />
          <IconButton
            size={24}
            label={s.dismiss}
            icon="x"
            onClick={() => dismissAddress(front.id, address)}
          />
        </div>
      )}
      {notice !== null && !idle && (
        <div className="dt-line" data-bad="" role="alert">
          <span className="dt-line-text">{s.problem(notice.kind)}</span>
          <Button size={24} onClick={notice.withDefault ?? notice.retry}>
            {notice.withDefault === undefined ? s.tryAgain : s.useDefaultShell}
          </Button>
          <IconButton size={24} label={s.dismiss} icon="x" onClick={() => setNotice(null)} />
        </div>
      )}
      {idle ? (
        isStarting ? (
          <Loading label={s.starting} />
        ) : notice !== null ? (
          <EmptyState
            line={
              <span className="dt-bad" role="alert">
                {s.problem(notice.kind)}
              </span>
            }
            action={
              <Button
                ref={startButton}
                variant="outline"
                size={28}
                onClick={notice.withDefault ?? notice.retry}
              >
                {notice.withDefault === undefined ? s.tryAgain : s.useDefaultShell}
              </Button>
            }
          />
        ) : (
          <EmptyState
            line={s.notStarted}
            action={
              shells.shells.length > 1 ? (
                <SplitButton
                  ref={startButton}
                  variant="outline"
                  size={28}
                  menuLabel={s.chooseShell}
                  onClick={() => void start(state.shellId)}
                  menu={shells.shells.map((shell) => (
                    <MenuItem
                      key={shell.id}
                      current={shell.id === (state.shellId ?? shells.defaultId)}
                      onSelect={() => void start(shell.id)}
                    >
                      {shell.label}
                    </MenuItem>
                  ))}
                >
                  {s.start}
                </SplitButton>
              ) : (
                <Button
                  ref={startButton}
                  variant="outline"
                  size={28}
                  onClick={() => void start(state.shellId)}
                >
                  {s.start}
                </Button>
              )
            }
          />
        )
      ) : (
        <div ref={panes} className="dt-panes" data-split={splitShown ?? undefined}>
          {shown.map((id, index) => (
            <Fragment key={id}>
              {index === 1 && splitShown !== null && first !== null && (
                <Splitter
                  orientation={splitShown === 'row' ? 'vertical' : 'horizontal'}
                  value={first.value}
                  min={first.min}
                  max={first.max}
                  defaultValue={Math.round(extent / 2)}
                  label={s.resizePanes}
                  line
                  onValueChange={(value) => {
                    if (extent > 0) setDragRatio(value / extent);
                  }}
                  onCommit={(value) => {
                    setDragRatio(null);
                    if (extent > 0) change((current) => resized(current, value / extent));
                  }}
                />
              )}
              <Pane
                sessionId={id}
                info={sessions.get(id)}
                grow={splitShown === null ? null : index === 0 ? ratio : 1 - ratio}
                views={views.current}
                elements={paneElements.current}
                onFocus={() => {
                  if (state.focused !== index) change((current) => paneFocused(current, index));
                }}
                onRestart={(info) => void restart(info)}
              />
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

interface PaneProps {
  readonly sessionId: string;
  readonly info: TerminalInfo | undefined;
  /** Its share of the space beside the other pane; null when it is alone. */
  readonly grow: number | null;
  readonly views: Map<string, TerminalViewHandle>;
  readonly elements: Map<string, HTMLElement>;
  readonly onFocus: () => void;
  readonly onRestart: (info: TerminalInfo) => void;
}

/** One shell in the terminal well, and under it the line of a shell that exited. */
function Pane({ sessionId, info, grow, views, elements, onFocus, onRestart }: PaneProps) {
  const s = useStrings(terminalTabStrings);
  const keepView = useCallback(
    (handle: TerminalViewHandle | null) => {
      if (handle === null) views.delete(sessionId);
      else views.set(sessionId, handle);
    },
    [views, sessionId],
  );
  const keepElement = useCallback(
    (element: HTMLDivElement | null) => {
      if (element === null) elements.delete(sessionId);
      else elements.set(sessionId, element);
    },
    [elements, sessionId],
  );
  return (
    <div
      ref={keepElement}
      className="dt-pane"
      style={grow === null ? undefined : { flexGrow: grow }}
      onFocusCapture={onFocus}
    >
      <TerminalView ref={keepView} sessionId={sessionId} className="dt-view" />
      {info?.status === 'exited' && (
        <div
          className="dt-exit"
          data-bad={failed(info.exitCode) && !endedByPerson(info.id) ? '' : undefined}
          role="status"
        >
          <span>{info.exitCode === null ? s.exited : s.exitedWithCode(info.exitCode)}</span>
          <Button size={24} icon="rotate-cw" onClick={() => onRestart(info)}>
            {s.restart}
          </Button>
        </div>
      )}
    </div>
  );
}
