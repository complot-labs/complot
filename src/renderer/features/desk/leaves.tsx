import { DESK_ALL, type DeskServes, type DeskTerminal } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { InlineEdit } from '../code/sidebar/InlineEdit';
import { showServed } from '../dock';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { addressOf, panelContext, rename } from './actions';
import type { DeskLeaf } from './grid/props';
import { EmptyPlace, OpeningPlace } from './Places';
import { type Renaming, stopRenaming } from './renaming';
import { isComing } from './returning';
import type { Blank, DeskData } from './state';
import { idOf } from './state';
import { type DeskStrings, deskStrings } from './strings';
import { TerminalBody } from './TerminalBody';
import { TerminalMenuItems } from './TerminalMenu';
import { ToolMark } from './ToolMark';

/** At the end of a terminal's head: what it does, and what it serves. */
function HeadState({
  terminal,
  project,
}: {
  readonly terminal: DeskTerminal;
  readonly project: Project | undefined;
}) {
  const s = useStrings(deskStrings);
  const { state, serves } = terminal;
  return (
    <>
      {(state === 'working' || state === 'starting' || isComing(terminal)) && (
        <WorkingIndicator size={12} pattern="work" label={s.working} />
      )}
      {state === 'needs' && <span className="desk-needs">{s.needsYou}</span>}
      {serves !== null && (
        <ServeButton
          serves={serves}
          onShow={() => {
            const context = panelContext(project, terminal);
            if (context !== null) void showServed(context, serves, true);
          }}
        />
      )}
    </>
  );
}

function ServeButton({
  serves,
  onShow,
}: {
  readonly serves: DeskServes;
  readonly onShow: () => void;
}) {
  const s = useStrings(deskStrings);
  return (
    <Tooltip label={s.showServed}>
      <button type="button" className="desk-serve" data-serves={serves.kind} onClick={onShow}>
        <Icon name={serves.kind === 'expo' ? 'smartphone' : 'globe'} size={14} />
        <span>{serves.kind === 'expo' ? s.phones : addressOf(serves.url)}</span>
      </button>
    </Tooltip>
  );
}

export interface LeafInput {
  readonly data: DeskData;
  readonly projects: readonly Project[];
  /** Whose screen it is. */
  readonly place: string;
  readonly shell: string;
  readonly naming: Renaming | null;
  readonly words: DeskStrings;
  readonly renameLabel: string;
}

function blankLeaf(leaf: string, blank: Blank, input: LeafInput): DeskLeaf {
  const { data, place, words, shell } = input;
  const { ask } = blank;
  const project = input.projects.find((one) => one.id === blank.projectId);
  const where = place === DESK_ALL && project !== undefined ? { place: project.name } : {};
  if (ask === null) {
    return {
      lead: <Icon name="plus" size={14} />,
      title: words.newTerminal,
      body: ({ active, shown, settled }) => (
        <EmptyPlace
          leaf={leaf}
          blank={blank}
          place={place}
          tools={data.tools}
          active={active}
          shown={shown}
          settled={settled}
        />
      ),
    };
  }
  const tool = ask.kind === 'open' ? ask.tool : ask.terminal.tool;
  const name = data.tools.find((one) => one.id === tool)?.name ?? shell;
  return {
    lead: <ToolMark tool={tool} />,
    title: ask.kind === 'open' ? (ask.earlier?.title ?? name) : ask.terminal.title,
    ...where,
    state: <WorkingIndicator size={12} pattern="work" label={words.working} />,
    body: ({ active, shown, settled }) => (
      <OpeningPlace
        leaf={leaf}
        blank={blank}
        name={name}
        active={active}
        shown={shown}
        settled={settled}
      />
    ),
  };
}

/** What stands in a place of the screen, as the grid draws it; null when it is gone. */
export function describeLeaf(leaf: string, input: LeafInput): DeskLeaf | null {
  const { data, place, naming } = input;
  const blank = data.blanks.get(leaf);
  if (blank !== undefined) return blankLeaf(leaf, blank, input);
  const terminal = data.terminals.get(idOf(leaf));
  if (terminal === undefined) return null;
  const project = input.projects.find((one) => one.id === terminal.projectId);
  const tool = data.tools.find((one) => one.id === terminal.tool) ?? null;
  const ended = data.ended.get(terminal.id) ?? null;
  const words = [place === DESK_ALL ? project?.name : undefined, terminal.branch ?? undefined]
    .filter((word) => word !== undefined)
    .join(' · ');
  return {
    lead: <ToolMark tool={terminal.tool} />,
    title: terminal.title,
    ...(naming?.id === terminal.id && naming.at === 'head'
      ? {
          field: (
            <InlineEdit
              value={terminal.title}
              label={input.renameLabel}
              onCommit={(text) => void rename(terminal.id, text)}
              onDone={stopRenaming}
            />
          ),
        }
      : {}),
    ...(words === '' ? {} : { place: words }),
    state: <HeadState terminal={terminal} project={project} />,
    needs: terminal.state === 'needs',
    menu: <TerminalMenuItems terminal={terminal} at="head" />,
    body: ({ active, shown, settled }) => (
      <TerminalBody
        terminal={terminal}
        tool={tool}
        ended={ended}
        active={active}
        shown={shown}
        settled={settled}
      />
    ),
  };
}
