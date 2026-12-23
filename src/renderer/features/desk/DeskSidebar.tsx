import { type KeyboardEvent, useCallback, useMemo, useState } from 'react';
import { DESK_ALL, type DeskTerminal } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { ContextMenu } from '../../ui/ContextMenu';
import { EmptyState } from '../../ui/EmptyState';
import { GroupLabel } from '../../ui/GroupLabel';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Keycap } from '../../ui/Keycap';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { List, Row } from '../../ui/Row';
import { ScrollArea } from '../../ui/ScrollArea';
import { SearchField } from '../../ui/SearchField';
import { Tooltip } from '../../ui/Tooltip';
import {
  openInEditor,
  pinProject,
  removeProject,
  renameProject,
  revealFolder,
} from '../code/actions';
import { Marked } from '../code/find/FoundRow';
import '../code/find/find.css';
import { InlineEdit } from '../code/sidebar/InlineEdit';
import { useCodeData } from '../code/state';
import { codeStrings } from '../code/strings';
import { addDeskProject, goTo, newTerminal, placeNow, showAll, useDeskPlace } from './actions';
import { focusOf } from './grid/model';
import { type DeskHit, findTerminals, groupTerminals, hiddenIn } from './model';
import { renaming, stopRenaming } from './renaming';
import { deskSearching } from './searching';
import { deskData, followDesk, idOf, leafOf, useDeskData } from './state';
import { deskStrings } from './strings';
import { TerminalRow } from './TerminalRow';
import { ToolMark } from './ToolMark';
import './desk.css';

const NONE: readonly DeskTerminal[] = [];

/** Goes to a terminal: on the screen of now when it stands on it, else on its project's. */
function open(terminal: DeskTerminal): void {
  const here = placeNow();
  const layout = here === null ? undefined : deskData.get().layouts.get(here);
  const stays =
    here === DESK_ALL &&
    (terminal.hidden === true || (layout !== undefined && leafOf(layout, terminal.id) !== null));
  goTo(stays ? DESK_ALL : terminal.projectId, terminal.id);
}

/** The sidebar of the Terminals view: what opens one, all of them, and the projects with theirs. */
export default function DeskSidebar() {
  followDesk();
  const s = useStrings(deskStrings);
  const c = useStrings(codeStrings);
  const data = useDeskData();
  const { projects, ready } = useCodeData();
  const place = useDeskPlace();
  const collapsed = useSetting('code.collapsedDesks');
  const searching = useStore(deskSearching);
  const naming = useStore(renaming);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const groups = useMemo(
    () => groupTerminals(projects, data.terminals.values()),
    [projects, data.terminals],
  );
  const layout = place === null ? undefined : data.layouts.get(place);
  const keys = layout === undefined ? null : focusOf(layout);
  const openId = keys === null ? null : idOf(keys);
  const empty =
    layout === undefined ||
    (layout.pages.length === 0 &&
      (place === null || hiddenIn(data.terminals.values(), place).length === 0));

  const onOpen = useCallback((id: string) => {
    const terminal = deskData.get().terminals.get(id);
    if (terminal !== undefined) open(terminal);
  }, []);

  // ------------------------------------------------------------- search

  const hits = useMemo(
    () => (searching ? findTerminals(groups, data.tools, query) : []),
    [searching, groups, data.tools, query],
  );
  const closeSearch = (): void => {
    setQuery('');
    setActive(0);
    deskSearching.set(false);
  };
  const openHit = (hit: DeskHit | undefined): void => {
    if (hit === undefined) return;
    closeSearch();
    if (hit.kind === 'terminal') open(hit.terminal);
    else goTo(hit.project.id);
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((at) => (at + step + hits.length) % hits.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openHit(hits[Math.min(active, hits.length - 1)]);
    }
  };
  const typed = searching && query.trim() !== '';

  const count = data.terminals.size;
  return (
    <nav className="desk-side" aria-label={s.terminals}>
      <div className="desk-side-top">
        {searching ? (
          <SearchField
            autoFocus
            role="combobox"
            aria-expanded={typed}
            aria-controls="desk-search-results"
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
              icon="square-terminal"
              title={s.newTerminal}
              action="new-terminal"
              selected={data.ready && empty}
              actions={<Keycap shortcut="desk.newTerminal" />}
              onClick={() => newTerminal()}
            />
            <Row icon="search" title={s.search} onClick={() => deskSearching.set(true)} />
            {(count > 1 || place === DESK_ALL) && (
              <Row
                icon="layout-grid"
                title={s.allTerminals}
                action="all-terminals"
                selected={place === DESK_ALL}
                trailing={<span className="code-row-meta">{count}</span>}
                onClick={() => goTo(DESK_ALL)}
              />
            )}
          </List>
        )}
      </div>
      <ScrollArea className="code-side-scroll" viewportClassName="code-side-view" fade>
        {typed && (
          <List label={s.search}>
            <div id="desk-search-results" className="contents">
              {hits.length === 0 && <EmptyState size="sm" line={s.noResults} />}
              {hits.map((hit, index) => (
                <Row
                  key={hit.kind === 'terminal' ? hit.terminal.id : `project:${hit.project.id}`}
                  leading={
                    hit.kind === 'terminal' ? (
                      <ToolMark tool={hit.terminal.tool} />
                    ) : (
                      <Icon name="folder" />
                    )
                  }
                  title={
                    <Marked
                      text={hit.kind === 'terminal' ? hit.terminal.title : hit.project.name}
                      query={query}
                    />
                  }
                  trailing={
                    hit.kind === 'terminal' && hit.project !== null ? (
                      <span className="code-row-meta">{hit.project.name}</span>
                    ) : undefined
                  }
                  selected={index === active}
                  onClick={() => openHit(hit)}
                />
              ))}
            </div>
          </List>
        )}
        {ready && data.ready && (
          <div className="code-side-lists" hidden={typed}>
            <section className="code-group">
              <GroupLabel
                trailing={
                  projects.length === 0 ? undefined : (
                    <IconButton
                      size={24}
                      icon="folder-plus"
                      label={c.addProject}
                      onClick={() => void addDeskProject()}
                    />
                  )
                }
              >
                {c.projects}
              </GroupLabel>
              {projects.length === 0 ? (
                <EmptyState
                  size="sm"
                  line={c.emptyProjects}
                  action={
                    <Button
                      size={28}
                      variant="outline"
                      icon="folder-plus"
                      onClick={() => void addDeskProject()}
                    >
                      {c.addProject}
                    </Button>
                  }
                />
              ) : (
                <List label={c.projects}>
                  {groups.map(({ project, terminals }) => {
                    const folded = collapsed.includes(project.id);
                    return (
                      <div
                        key={project.id}
                        className="code-project desk-project"
                        data-desk-project={project.id}
                        data-bare={folded || terminals.length === 0 ? '' : undefined}
                      >
                        <ProjectHead
                          project={project}
                          hidden={terminals.filter((one) => one.hidden === true).length}
                          folded={folded}
                          renaming={naming?.id === project.id}
                          onPress={() => {
                            // A first press goes to it; on its own screen, its terminals fold.
                            if (place !== project.id || terminals.length === 0) goTo(project.id);
                            else toggleFold(project.id);
                          }}
                        />
                        {(folded ? NONE : terminals).map((terminal) => (
                          <TerminalRow
                            key={terminal.id}
                            terminal={terminal}
                            open={terminal.id === openId}
                            renaming={naming?.id === terminal.id && naming.at === 'row'}
                            onOpen={onOpen}
                          />
                        ))}
                      </div>
                    );
                  })}
                </List>
              )}
            </section>
          </div>
        )}
      </ScrollArea>
    </nav>
  );
}

function toggleFold(projectId: string): void {
  const now = new Set(getSetting('code.collapsedDesks'));
  if (!now.delete(projectId)) now.add(projectId);
  void setSetting('code.collapsedDesks', [...now]);
}

interface ProjectHeadProps {
  readonly project: Project;
  /** How many of its terminals are hidden. */
  readonly hidden: number;
  readonly folded: boolean;
  readonly renaming: boolean;
  readonly onPress: () => void;
}

function ProjectHead({ project, hidden, folded, renaming: named, onPress }: ProjectHeadProps) {
  const s = useStrings(deskStrings);
  const c = useStrings(codeStrings);
  if (named) {
    return (
      <div className="ui-row" data-size="28" data-selected="">
        <span className="ui-row-lead">
          <Icon name={folded ? 'folder' : 'folder-open'} />
        </span>
        <InlineEdit
          value={project.name}
          label={c.rename}
          onCommit={(text) => void renameProject(project.id, text)}
          onDone={stopRenaming}
        />
      </div>
    );
  }
  const menu = <ProjectItems project={project} hidden={hidden} />;
  return (
    <ContextMenu menu={menu}>
      <div className="code-project-head" data-missing={project.exists ? undefined : ''}>
        <Row
          icon={folded ? 'folder' : 'folder-open'}
          title={project.name}
          trailing={
            !project.exists ? (
              <Tooltip label={c.folderMissing}>
                <span className="code-row-meta" data-tone="warn">
                  <Icon name="triangle-alert" size={12} />
                </span>
              </Tooltip>
            ) : project.pinned ? (
              <span className="code-row-meta">
                <Icon name="pin" size={12} />
              </span>
            ) : undefined
          }
          actions={
            <>
              {project.exists && (
                <IconButton
                  size={24}
                  icon="plus"
                  label={s.newTerminalIn(project.name)}
                  onClick={() => newTerminal({ projectId: project.id })}
                />
              )}
              <Menu align="start" trigger={<IconButton size={24} icon="ellipsis" label={c.more} />}>
                {menu}
              </Menu>
            </>
          }
          onClick={onPress}
        />
      </div>
    </ContextMenu>
  );
}

/** What can be done with a project from here: the same as from Chat, with its own first line. */
function ProjectItems({ project, hidden }: Pick<ProjectHeadProps, 'project' | 'hidden'>) {
  const s = useStrings(deskStrings);
  const c = useStrings(codeStrings);
  return (
    <>
      {project.exists && (
        <MenuItem icon="square-terminal" onSelect={() => newTerminal({ projectId: project.id })}>
          {s.newTerminal}
        </MenuItem>
      )}
      {hidden > 1 && (
        <MenuItem icon="eye" onSelect={() => showAll(project.id)}>
          {s.showAll}
        </MenuItem>
      )}
      <MenuItem icon="pencil" onSelect={() => renaming.set({ id: project.id, at: 'project' })}>
        {c.rename}
      </MenuItem>
      <MenuItem
        icon={project.pinned ? 'pin-off' : 'pin'}
        onSelect={() => void pinProject(project.id, !project.pinned)}
      >
        {project.pinned ? c.unpin : c.pin}
      </MenuItem>
      {project.exists && (
        <>
          <MenuSeparator />
          <MenuItem icon="folder-open" onSelect={() => revealFolder(project.path)}>
            {c.openFolder}
          </MenuItem>
          <MenuItem icon="code" onSelect={() => openInEditor(project.path)}>
            {c.openInEditor}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem icon="x" tone="danger" onSelect={() => void removeProject(project)}>
        {c.removeProject}
      </MenuItem>
    </>
  );
}
