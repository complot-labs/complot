import {
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Project } from '../../../shared/projects';
import type { FoundWords } from '../../../shared/work';
import { bridge } from '../../lib/bridge';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { GroupLabel } from '../../ui/GroupLabel';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Keycap } from '../../ui/Keycap';
import { List, Row } from '../../ui/Row';
import { ScrollArea } from '../../ui/ScrollArea';
import { SearchField } from '../../ui/SearchField';
import { shell } from '../shell';
import './code.css';
import {
  addProject,
  addProjectAt,
  followRemovals,
  openNew,
  openThread,
  reorderProjects,
} from './actions';
import { openBoard, useBoard } from './board/store';
import { boardStrings } from './board/strings';
import { followGroups, runsByThread, useGroups } from './compare/store';
import {
  groupThreads,
  listedThreads,
  orderedProjects,
  projectIdOf,
  rangeBetween,
  type SearchHit,
  search,
  titleOf,
} from './derive';
import { openFind } from './find/store';
import { findStrings } from './find/strings';
import { useFoundWords } from './find/useFoundWords';
import './find/find.css';
import { PROJECT_DRAG, ProjectBlock, type SidebarRuns } from './sidebar/ProjectBlock';
import { RemovalQuestion } from './sidebar/RemovalQuestion';
import { ThreadGlyph, ThreadRow } from './sidebar/ThreadRow';
import {
  clearSelection,
  followHost,
  selection,
  sidebarUi,
  startSearch,
  stopSearch,
  useCodeData,
  useView,
} from './state';
import { codeStrings } from './strings';

const NONE: readonly string[] = [];

interface Drop {
  readonly id: string;
  readonly where: 'before' | 'after';
}

/**
 * The Code sidebar: New thread and Search, the threads that need the person
 * or are working, then every project with its threads.
 */
export function CodeSidebar() {
  followHost();
  followGroups();
  followRemovals();
  const s = useStrings(codeStrings);
  const b = useStrings(boardStrings);
  const f = useStrings(findStrings);
  const board = useBoard();
  const data = useCodeData();
  const current = useView();
  const ui = useStore(sidebarUi);
  const chosen = useStore(selection);
  const showArchived = useSetting('code.showArchived');
  const collapsed = useSetting('code.collapsedProjects');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [folderOver, setFolderOver] = useState(false);

  const grouped = useMemo(() => groupThreads(data, showArchived), [data, showArchived]);
  const openId = current.kind === 'thread' ? current.threadId : null;
  const groups = useGroups();
  const openGroupId = current.kind === 'group' ? current.groupId : null;
  const runs = useMemo<SidebarRuns>(
    () => ({
      byThread: runsByThread(groups),
      threads: data.threads,
      providers: data.providers,
      openGroupId,
    }),
    [groups, data.threads, data.providers, openGroupId],
  );
  // A run at work is said once, on its group's line; a run that needs the person is said above too.
  const working = useMemo(
    () => grouped.working.filter((thread) => !runs.byThread.has(thread.id)),
    [grouped.working, runs.byThread],
  );
  // What waits for the person, as the screen this row opens lists it: one number, one list.
  const waits = board.needs.length;
  const projects = useMemo(
    () => new Map(data.projects.map((project) => [project.id, project])),
    [data.projects],
  );
  const hasArchived = useMemo(
    () => [...data.threads.values()].some((thread) => thread.archivedAt !== null),
    [data.threads],
  );

  // What a click with Ctrl or Shift needs, read when it happens.
  const live = useRef({ listed: NONE, openId, anchor: null as string | null });
  live.current.listed = useMemo(() => listedThreads(grouped, collapsed), [grouped, collapsed]);
  live.current.openId = openId;

  const onPick = useCallback((threadId: string, event: MouseEvent) => {
    const { listed, openId: open, anchor } = live.current;
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selection.get());
      // The thread on screen looks picked already: the first pick takes it along.
      if (next.size === 0 && open !== null && listed.includes(open)) next.add(open);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      selection.set(next);
      live.current.anchor = threadId;
      return;
    }
    if (event.shiftKey) {
      const from = anchor ?? open;
      selection.set(new Set(from === null ? [threadId] : rangeBetween(listed, from, threadId)));
      return;
    }
    live.current.anchor = threadId;
    stopSearch();
    openThread(threadId);
  }, []);

  const onToggle = useCallback((projectId: string) => {
    const now = new Set(getSetting('code.collapsedProjects'));
    if (now.has(projectId)) now.delete(projectId);
    else now.add(projectId);
    void setSetting('code.collapsedProjects', [...now]);
  }, []);

  // ------------------------------------------------------------- search

  const hits = useMemo(
    () => (ui.searching ? search(data, query, s.newThread) : []),
    [ui.searching, data, query, s.newThread],
  );
  const searching = ui.searching && query.trim() !== '';
  // Words inside the conversations, for the threads whose title did not match already.
  const words = useFoundWords(ui.searching ? query : '');
  const found = useMemo(() => {
    const titled = new Set(hits.flatMap((hit) => (hit.kind === 'thread' ? [hit.thread.id] : [])));
    return words.filter((entry) => !titled.has(entry.threadId) && data.threads.has(entry.threadId));
  }, [words, hits, data.threads]);
  const rows = hits.length + found.length;
  const closeSearch = (): void => {
    setQuery('');
    setActive(0);
    stopSearch();
  };
  const openFound = (entry: FoundWords): void => {
    const asked = query;
    closeSearch();
    openThread(entry.threadId);
    openFind(entry, asked.trim());
  };
  const openAt = (at: number): void => {
    const entry = found[at - hits.length];
    if (entry === undefined) openHit(hits[at]);
    else openFound(entry);
  };
  const openHit = (hit: SearchHit | undefined): void => {
    if (hit === undefined) return;
    closeSearch();
    if (hit.kind === 'project') openNew(hit.project.id);
    else openThread(hit.thread.id);
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((at) => (at + step + rows) % rows);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (rows > 0) openAt(Math.min(active, rows - 1));
    }
  };

  // --------------------------------------------------------- drag and drop

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    const types = event.dataTransfer.types;
    if (types.includes(PROJECT_DRAG)) {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-project]');
      const id = target?.dataset.project;
      if (target === null || target === undefined || id === undefined) {
        setDrop(null);
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const box = target.getBoundingClientRect();
      const where = event.clientY < box.top + box.height / 2 ? 'before' : 'after';
      setDrop((now) => (now?.id === id && now.where === where ? now : { id, where }));
    } else if (types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setFolderOver(true);
    }
  };
  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDrop(null);
    setFolderOver(false);
  };
  const onDrop = (event: DragEvent<HTMLElement>): void => {
    const moved = event.dataTransfer.getData(PROJECT_DRAG);
    const target = drop;
    setDrop(null);
    setFolderOver(false);
    if (moved !== '') {
      event.preventDefault();
      if (target === null || target.id === moved) return;
      const order = orderedProjects(data.projects);
      const from = order.find((project) => project.id === moved);
      const to = order.find((project) => project.id === target.id);
      // Pinned projects stay above the rest: a project moves among its own kind.
      if (from === undefined || to === undefined || from.pinned !== to.pinned) return;
      const ids = order.map((project) => project.id).filter((id) => id !== moved);
      ids.splice(ids.indexOf(target.id) + (target.where === 'after' ? 1 : 0), 0, moved);
      void reorderProjects(ids);
      return;
    }
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    for (const file of event.dataTransfer.files) {
      const path = bridge.files.pathOf(file);
      if (path !== null) void addProjectAt(path);
    }
  };

  const place = (project: Project | undefined): string => project?.name ?? s.noProject;
  const together = chosen.size > 1 ? [...chosen] : NONE;
  // A project every listed row shares says nothing: it is named only where projects are mixed.
  const mixed = (ids: readonly (string | null)[]): boolean => new Set(ids).size > 1;
  const hitsMixed = mixed(
    hits.flatMap((hit) => (hit.kind === 'thread' ? [hit.project?.id ?? null] : [])),
  );
  const attention = (label: string, threads: typeof grouped.needs) => {
    const named = mixed(
      threads.map((thread) => projectIdOf(thread, data.workspaces.get(thread.id))),
    );
    return (
      threads.length > 0 && (
        <section className="code-group">
          <GroupLabel>{label}</GroupLabel>
          <List label={label}>
            {threads.map((thread) => {
              const workspace = data.workspaces.get(thread.id);
              return (
                <ThreadRow
                  key={thread.id}
                  thread={thread}
                  workspace={workspace}
                  pullRequest={data.pullRequests.get(thread.id)}
                  open={openId === thread.id}
                  chosen={false}
                  together={NONE}
                  renaming={false}
                  place={
                    named ? place(projects.get(projectIdOf(thread, workspace) ?? '')) : undefined
                  }
                  onPick={onPick}
                />
              );
            })}
          </List>
        </section>
      )
    );
  };

  return (
    <nav
      className="code-side"
      aria-label={s.threads}
      data-folder-over={folderOver ? '' : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && selection.get().size > 0) {
          event.stopPropagation();
          clearSelection();
        }
      }}
    >
      <div className="code-side-top">
        {ui.searching ? (
          <SearchField
            autoFocus
            role="combobox"
            aria-expanded={searching}
            aria-controls="code-search-results"
            aria-label={s.searchPlaceholder}
            placeholder={s.searchPlaceholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onSearchKey}
            onBlur={() => {
              if (query.trim() === '') closeSearch();
            }}
          />
        ) : (
          <List>
            <Row
              icon="square-pen"
              title={s.newThread}
              selected={current.kind === 'new'}
              actions={<Keycap shortcut="code.newThread" />}
              onClick={() => openNew()}
            />
            <Row
              icon="search"
              title={s.search}
              actions={<Keycap shortcut="code.search" />}
              onClick={startSearch}
            />
            <Row
              className="code-waits"
              icon="list-checks"
              title={s.needsYou}
              selected={current.kind === 'board'}
              trailing={
                <span
                  className="code-row-meta code-waiting"
                  data-none={waits === 0 ? '' : undefined}
                  role="img"
                  aria-label={b.waitForYou(waits)}
                >
                  {waits}
                </span>
              }
              actions={<Keycap shortcut="code.board" />}
              onClick={() => {
                openBoard();
                shell.closeSidebarSheet();
              }}
            />
          </List>
        )}
      </div>
      <ScrollArea className="code-side-scroll" viewportClassName="code-side-view" fade>
        {searching && (
          <List label={s.search}>
            <div id="code-search-results" className="contents">
              {rows === 0 && <EmptyState size="sm" line={s.noResults} />}
              {hits.map((hit, index) =>
                hit.kind === 'project' ? (
                  <Row
                    key={`project:${hit.project.id}`}
                    icon="folder"
                    title={hit.project.name}
                    selected={index === active}
                    onClick={() => openHit(hit)}
                  />
                ) : (
                  <Row
                    key={hit.thread.id}
                    leading={
                      <ThreadGlyph
                        thread={hit.thread}
                        workspace={data.workspaces.get(hit.thread.id)}
                        pullRequest={data.pullRequests.get(hit.thread.id)}
                      />
                    }
                    title={titleOf(hit.thread, data.workspaces.get(hit.thread.id), s.newThread)}
                    trailing={
                      hitsMixed ? (
                        <span className="code-row-place">{place(hit.project ?? undefined)}</span>
                      ) : undefined
                    }
                    selected={index === active}
                    onClick={() => openHit(hit)}
                  />
                ),
              )}
              {found.length > 0 && <GroupLabel>{f.inConversations}</GroupLabel>}
              {found.map((entry, index) => {
                const thread = data.threads.get(entry.threadId);
                return thread === undefined ? null : (
                  <button
                    key={entry.threadId}
                    type="button"
                    className="code-found"
                    data-active={hits.length + index === active ? '' : undefined}
                    onClick={() => openFound(entry)}
                  >
                    <span className="code-found-title">
                      {titleOf(thread, data.workspaces.get(thread.id), s.newThread)}
                    </span>
                    <span className="code-found-line">
                      {entry.before}
                      <b>{entry.match}</b>
                      {entry.after}
                    </span>
                  </button>
                );
              })}
            </div>
          </List>
        )}
        {/* The lists stay in the page under a search: three hundred rows taken out at the first
            letter and built again at Escape are what the person would wait for. */}
        {data.ready && (
          <div className="code-side-lists" hidden={searching}>
            {attention(s.needsYouOver(grouped.needs.length), grouped.needs)}
            {attention(s.working, working)}
            <section className="code-group">
              <GroupLabel
                trailing={
                  <span className="code-label-tools">
                    {(hasArchived || showArchived) && (
                      <IconButton
                        size={24}
                        icon="archive"
                        label={s.showArchived}
                        pressed={showArchived}
                        onClick={() => void setSetting('code.showArchived', !showArchived)}
                      />
                    )}
                    {/* With no project yet the list itself says how to add one. */}
                    {data.projects.length > 0 && (
                      <IconButton
                        size={24}
                        icon="folder-plus"
                        label={s.addProject}
                        onClick={() => void addProject()}
                      />
                    )}
                  </span>
                }
              >
                {s.projects}
              </GroupLabel>
              {data.projects.length === 0 ? (
                <EmptyState
                  size="sm"
                  line={s.emptyProjects}
                  action={
                    <Button
                      size={28}
                      variant="outline"
                      icon="folder-plus"
                      onClick={() => void addProject()}
                    >
                      {s.addProject}
                    </Button>
                  }
                />
              ) : (
                <List label={s.projects}>
                  {grouped.groups.map((group) => (
                    <ProjectBlock
                      key={group.project.id}
                      group={group}
                      collapsed={collapsed.includes(group.project.id)}
                      renaming={ui.renaming}
                      openId={openId}
                      chosen={chosen}
                      workspaces={data.workspaces}
                      pullRequests={data.pullRequests}
                      drop={drop?.id === group.project.id ? drop.where : null}
                      onToggle={onToggle}
                      onPick={onPick}
                      runs={runs}
                    />
                  ))}
                </List>
              )}
            </section>
            {grouped.loose.length > 0 && (
              <section className="code-group">
                <GroupLabel>{s.noProject}</GroupLabel>
                <List label={s.noProject}>
                  {grouped.loose.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      workspace={data.workspaces.get(thread.id)}
                      pullRequest={data.pullRequests.get(thread.id)}
                      open={openId === thread.id}
                      chosen={chosen.has(thread.id)}
                      together={chosen.has(thread.id) ? together : NONE}
                      renaming={ui.renaming === `thread:${thread.id}`}
                      onPick={onPick}
                    />
                  ))}
                </List>
              </section>
            )}
          </div>
        )}
        {folderOver && (
          <p className="code-drop-hint">
            <Icon name="folder-plus" size={14} />
            {s.dropFolder}
          </p>
        )}
      </ScrollArea>
      <RemovalQuestion />
    </nav>
  );
}
