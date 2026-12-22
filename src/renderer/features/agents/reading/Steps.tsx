/**
 * A turn's work in an agent's conversation. Closed, one line says what was
 * done, in the steps' own words ("Browsed shop.example and read notes.md"),
 * and how long it took. Opened, it reads as a careful summary: no empty
 * thoughts, the same act in a row once with a count, a try that failed and
 * then worked once (the tries behind it), an ask once with how it ended.
 * While the turn runs, the step under way is one line ("Reading shop.example")
 * and the finished ones wait behind a count; the person may open them at any
 * time, and they stay open until closed.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react';
import type { Item, ToolCall } from '../../../../shared/sessions';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Icon, type IconName } from '../../../ui/Icon';
import { GroupMedia, type TimelineRow, type WorkNode, WorkRow } from '../../thread';
import { useCalm } from '../../thread/calm';
import { useThread } from '../../thread/context';
import { formatDuration } from '../../thread/format';
import { useTextOf } from '../../thread/live';
import { WorkingIndicator } from '../../thread/motif';
import { useToggle } from '../../thread/open-state';
import { signOf } from '../../thread/phase';
import { TurnClock } from '../../thread/Work';
import { setStepNow } from '../activity';
import { useRoom } from '../room-context';
import { type AgentsStrings, agentsStrings } from '../strings';
import { ownCall } from '../tool-words';
import {
  actOf,
  browsesUnmarked,
  entryMs,
  firstLine,
  isAside,
  isTrivialAside,
  type Phrase,
  phrasesOf,
  type StepEntry,
  shapeSteps,
  sitesAlong,
  thoughtLine,
} from './fold';
import { useNoteUnder } from './narrow';
import { readingStrings } from './strings';
import {
  appGroupLabels,
  askedNote,
  askVerdict,
  isAppStep,
  liveWords,
  summaryWords,
  toolLabel,
} from './words';

type WorkRowData = Extract<TimelineRow, { kind: 'work' }>;

const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** A step of a coding tool, while it happens, in the words of the line above the field. */
function codingWords(tool: ToolCall, s: AgentsStrings, label: string): string {
  const { detail } = tool;
  const of = (words: (target: string) => string, target: string | null | undefined) =>
    target === null || target === undefined || target.trim() === '' ? label : words(target.trim());
  switch (tool.category) {
    case 'command':
      return of(s.actCommand, detail?.type === 'command' ? detail.command : tool.title);
    case 'edit':
      return of(s.actEdit, detail?.type === 'edit' ? leaf(detail.path) : null);
    case 'read':
      return of(s.actRead, detail?.type === 'read' ? leaf(detail.path) : null);
    case 'search':
      return of(s.actSearch, detail?.type === 'search' ? detail.query : null);
    case 'fetch':
      return of(s.actFetch, detail?.type === 'fetch' ? detail.url : null);
    case 'todo':
      return s.actTodo;
    default:
      return label;
  }
}

/** The top-level step that holds the one under way, and that step itself. */
function activeIn(
  nodes: readonly WorkNode[],
  id: string | null,
): { readonly top: WorkNode; readonly node: WorkNode } | null {
  if (id === null) return null;
  const find = (list: readonly WorkNode[]): WorkNode | null => {
    for (const node of list) {
      if (node.item.id === id) return node;
      const inside = find(node.children);
      if (inside !== null) return inside;
    }
    return null;
  };
  for (const top of nodes) {
    const node = find([top]);
    if (node !== null) return { top, node };
  }
  return null;
}

const bareTime = (node: WorkNode): boolean => {
  if (node.item.kind !== 'tool' || node.item.tool.status !== 'done' || node.stopped === true)
    return false;
  const { detail } = node.item.tool;
  if (detail?.type === 'edit' && (detail.added > 0 || detail.removed > 0)) return false;
  if (detail?.type === 'search' && detail.matches !== null) return false;
  if (detail?.type === 'command' && detail.exitCode !== null && detail.exitCode !== 0) return false;
  return true;
};

/** What the rows of a group need to say what they are about and how often. */
function useShape(nodes: readonly WorkNode[]) {
  const { actions } = useThread();
  const language = useLanguage();
  const sites = useMemo(() => sitesAlong(nodes), [nodes]);
  const keyOf = useCallback(
    (node: WorkNode): string | null => {
      if (node.item.kind !== 'tool') return null;
      const { tool } = node.item;
      const words = actions.toolWords?.(tool) ?? null;
      const said =
        words === null ? `${tool.name}|${tool.title}` : `${words.name}|${words.target ?? ''}`;
      return `${said}|${sites.get(node) ?? ''}`;
    },
    [actions, sites],
  );
  const apps = useMemo(
    () =>
      appGroupLabels(
        nodes.flatMap((node) => (node.item.kind === 'tool' ? [node.item.tool] : [])),
        language,
      ),
    [nodes, language],
  );
  const label = useCallback(
    // A group's line names an app's steps by what they were about, once: "Mail: read 3 messages".
    (tool: ToolCall) => apps(tool) ?? actions.toolWords?.(tool)?.name ?? toolLabel(tool, language),
    [actions, apps, language],
  );
  return { sites, keyOf, label };
}

/**
 * The glyph of a row of an opened group, by the kind of act: a step in the browser, an app's
 * step, words said between steps. `null` leaves the row's own glyph (a thought, an ask by how
 * it ended, a tool of the app's own).
 */
function glyphOf(node: WorkNode): IconName | null {
  if (isAside(node.item)) return 'message-square';
  if (node.item.kind !== 'tool') return null;
  const { tool } = node.item;
  if (tool.category === 'browser' || browsesUnmarked(node)) return 'app-window';
  if (isAppStep(tool.name)) return 'plug';
  const own = ownCall(tool.name);
  if (own?.toolset === 'watches') return WATCH_TOOL_GLYPHS[own.tool] ?? 'eye';
  return null;
}

/** A watch's step: what the new watch follows, or the eye where no kind applies. */
const WATCH_TOOL_GLYPHS: Readonly<Record<string, IconName>> = {
  watch_page: 'globe',
  watch_address: 'link',
  watch_app: 'plug',
};

/** The glyph of a closed group that names no site: what its first act was. */
const GROUP_GLYPHS: Readonly<Partial<Record<Phrase['kind'], IconName>>> = {
  browse: 'app-window',
  fetch: 'globe',
  app: 'plug',
  edit: 'pencil',
  read: 'file-text',
  run: 'terminal',
  search: 'search',
  memory: 'brain',
  remember: 'brain',
  routines: 'alarm-clock',
  watches: 'eye',
  team: 'users',
  plan: 'list-checks',
  think: 'lightbulb',
  other: 'wrench',
};

/** One row of an opened group. */
function EntryRow({
  entry,
  site,
  live,
  activeId,
  settled = false,
}: {
  readonly entry: StepEntry;
  readonly site: string | null;
  readonly live: boolean;
  readonly activeId: string | null;
  /** The turn is over: a thought reads in the app's words, its own behind the row. */
  readonly settled?: boolean;
}) {
  const r = useStrings(readingStrings);
  const { iconOf } = useRoom();
  const { actions } = useThread();
  const { node } = entry;
  // A thought's words as they stand now: while they grow, this row alone draws.
  const words = useTextOf(node.item);
  // The column is one family of line glyphs, one per kind of act, so the same act always has
  // the same glyph; a site's own icon stands where the site is named, before its name.
  const glyph = glyphOf(node);
  const lead: ReactNode = glyph === null ? undefined : <Icon name={glyph} size={14} />;
  const icon = site === null ? null : (iconOf?.(site) ?? null);
  const named =
    icon !== null &&
    node.item.kind === 'tool' &&
    actions.toolWords?.(node.item.tool)?.target === site;
  const mark: ReactNode = named ? <img src={icon} alt="" draggable={false} /> : undefined;
  const count = entry.kind === 'ask' ? entry.tries + 1 : entry.times;
  const note =
    entry.kind === 'ask'
      ? askedNote(count, r)
      : entry.tries > 0
        ? r.tries(entry.tries + entry.times)
        : entry.times > 1
          ? r.times(entry.times)
          : null;
  const ms = entryMs(entry);
  const extra: { result?: ReactNode; verdict?: string; line?: string } = {};
  if ((entry.times > 1 || entry.tries > 0) && bareTime(node)) {
    extra.result = ms >= 1000 ? formatDuration(ms) : null;
  }
  if (node.item.kind === 'request') {
    const verdict = askVerdict(node.item.request, r);
    if (verdict !== undefined) extra.verdict = verdict;
  }
  if (node.item.kind === 'reasoning') {
    const line = thoughtLine(node.item, settled, words ?? undefined);
    // Its time is not a row of its own: the row's name carries it ("Thought for 4 s").
    if (line !== undefined) extra.line = line;
    extra.result = null;
  }
  return (
    <WorkRow
      node={node}
      live={live}
      activeId={activeId}
      {...(lead === undefined ? {} : { lead })}
      {...(mark === undefined ? {} : { mark })}
      note={note}
      titled
      {...(entry.earlier.length > 0 ? { earlier: entry.earlier } : {})}
      {...extra}
    />
  );
}

function EntryRows({
  nodes,
  live = false,
  activeId = null,
  settled = false,
}: {
  readonly nodes: readonly WorkNode[];
  readonly live?: boolean;
  readonly activeId?: string | null;
  readonly settled?: boolean;
}) {
  const { sites, keyOf } = useShape(nodes);
  const entries = useMemo(() => shapeSteps(nodes, keyOf), [nodes, keyOf]);
  return entries.map((entry) => (
    <EntryRow
      key={entry.node.item.id}
      entry={entry}
      site={sites.get(entry.node) ?? null}
      live={live}
      activeId={activeId}
      settled={settled}
    />
  ));
}

/** The group, closed: what was done, then how long it took. Opens to its rows. */
function SettledSteps({ row }: { readonly row: WorkRowData }) {
  const r = useStrings(readingStrings);
  const s = useStrings(agentsStrings);
  const { iconOf } = useRoom();
  const [chosen, setChosen] = useToggle(row.key);
  const { sites, keyOf, label } = useShape(row.nodes);
  const entries = useMemo(() => shapeSteps(row.nodes, keyOf), [row.nodes, keyOf]);
  const phrases = useMemo(
    () => phrasesOf(row.nodes.map((node) => actOf(node, label))),
    [row.nodes, label],
  );
  const rows = useRef<HTMLDivElement | null>(null);
  useNoteUnder(rows);
  if (entries.length === 0) return null;
  // One row is already one line: it is drawn as itself.
  const [only] = entries;
  if (entries.length === 1 && only !== undefined) {
    return (
      <div ref={rows} className="th-work">
        <EntryRow
          entry={only}
          site={sites.get(only.node) ?? null}
          live={false}
          activeId={null}
          settled
        />
        <GroupMedia nodes={row.nodes} />
      </div>
    );
  }
  const summary = summaryWords(phrases, r) ?? s.actWorking;
  const first = phrases[0];
  const site = first?.kind === 'browse' && first.things.length === 1 ? first.things[0] : undefined;
  const icon = site === undefined ? null : (iconOf?.(site) ?? null);
  const groupGlyph = first === undefined ? undefined : GROUP_GLYPHS[first.kind];
  const open = chosen ?? false;
  return (
    <Collapsible.Root
      ref={rows}
      open={open}
      onOpenChange={setChosen}
      className="th-work"
      data-reading=""
    >
      <Collapsible.Trigger className="th-row" data-group="">
        <span className="th-row-lead">
          {icon !== null ? (
            <span className="th-glyph th-lead">
              <img src={icon} alt="" draggable={false} />
            </span>
          ) : (
            groupGlyph !== undefined && <Icon name={groupGlyph} size={14} className="th-glyph" />
          )}
          <Icon name="chevron-right" size={12} className="th-chevron" />
        </span>
        <span className="th-row-name">{summary}</span>
        <span className="th-row-fill" />
        {row.durationMs >= 1000 && (
          <span className="th-row-result">{formatDuration(row.durationMs)}</span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Panel className="th-panel">
        <EntryRows nodes={row.nodes} settled />
      </Collapsible.Panel>
      {!open && <GroupMedia nodes={row.nodes} />}
    </Collapsible.Root>
  );
}

/**
 * The group while its turn runs: the step under way in one line, the finished ones behind a
 * count on that line. Nothing runs (it thinks, it writes): the count alone, and the line
 * above the field says what it does.
 */
function LiveSteps({ row }: { readonly row: WorkRowData }) {
  const r = useStrings(readingStrings);
  const s = useStrings(agentsStrings);
  const [chosen, setChosen] = useToggle(row.key);
  const { sites, label } = useShape(row.nodes);
  const active = activeIn(row.nodes, row.activeId);
  const waits =
    active !== null &&
    active.node.item.kind === 'tool' &&
    (ownCall(active.node.item.tool.name)?.tool === 'ask' ||
      ownCall(active.node.item.tool.name)?.tool === 'ask_person');
  const finished = useMemo(
    () =>
      row.nodes.filter(
        (node) =>
          node !== active?.top &&
          !(node.item.kind === 'reasoning' && node.item.text.trim() === '') &&
          !isTrivialAside(node.item),
      ),
    [row.nodes, active?.top],
  );
  const open = chosen ?? false;
  // The newest words as they stand now: while they grow, this row alone draws.
  const activeWords = useTextOf(active?.node.item ?? null);
  const doing = (() => {
    // Words it says between its steps are said on the line while they are the newest.
    if (active !== null && isAside(active.node.item) && active.node.item.kind === 'reasoning') {
      return firstLine(activeWords ?? active.node.item.text) || null;
    }
    // A thought under way is said by the line above the field, with the agent's face.
    if (active === null || waits || active.node.item.kind !== 'tool') return null;
    const { node } = active;
    const site = sites.get(active.top) ?? sites.get(node) ?? null;
    const other = (tool: ToolCall): string => {
      const words = (() => {
        const own = ownCall(tool.name);
        return own === null ? null : label(tool);
      })();
      return words ?? codingWords(tool, s, label(tool));
    };
    return liveWords(node, site, r, other);
  })();
  const since =
    active !== null && active.node.item.kind === 'tool' ? active.node.item.tool.startedAt : null;
  const rows = useRef<HTMLDivElement | null>(null);
  useNoteUnder(rows);
  // The step under way is said in these words above the field and on the character's hover too.
  const { agent } = useRoom();
  const stepNow = since === null ? null : doing;
  useEffect(() => {
    setStepNow(agent.id, stepNow);
    return () => setStepNow(agent.id, null);
  }, [agent.id, stepNow]);
  if (doing === null && finished.length === 0) {
    // Only a question that waits for the person: its card says it.
    return active === null ? null : <EntryRows nodes={row.nodes} live activeId={row.activeId} />;
  }
  return (
    <Collapsible.Root
      ref={rows}
      open={open}
      onOpenChange={setChosen}
      className="th-work"
      data-live=""
    >
      <Collapsible.Panel className="th-panel">
        <EntryRows nodes={finished} />
      </Collapsible.Panel>
      {doing === null ? (
        <Collapsible.Trigger className="th-row" data-group="">
          <span className="th-row-lead">
            <Icon name="chevron-right" size={12} className="th-chevron" />
          </span>
          <span className="th-row-name">{r.stepsBehind(finished.length)}</span>
        </Collapsible.Trigger>
      ) : (
        <LiveLine
          doing={doing}
          item={active?.node.item ?? null}
          since={row.since ?? since}
          count={finished.length}
        />
      )}
      <GroupMedia nodes={row.nodes} />
    </Collapsible.Root>
  );
}

/**
 * The line of a turn under way, in the order it has in Code: the sign, the turn's clock, the
 * steps already done, and last the one thing that changes, what the agent does now.
 */
function LiveLine({
  doing,
  item,
  since,
  count,
}: {
  readonly doing: string;
  readonly item: Item | null;
  readonly since: number | null;
  readonly count: number;
}) {
  const r = useStrings(readingStrings);
  const now = useCalm({ doing, sign: signOf(item) }, doing);
  const parts = (
    <>
      <span className="th-row-lead">
        <WorkingIndicator pattern={now.value.sign} />
      </span>
      {since !== null && (
        <>
          <TurnClock since={since} />
          <i aria-hidden="true">·</i>
        </>
      )}
      {count > 0 && (
        <>
          <span className="th-row-note">{r.stepsBehind(count)}</span>
          <i aria-hidden="true">·</i>
        </>
      )}
      <span key={now.key} className="th-now">
        <span className="th-row-name">{now.value.doing}</span>
      </span>
      <span className="th-row-fill" />
    </>
  );
  if (count === 0) {
    return (
      <div className="th-row" role="status" data-doing="">
        {parts}
      </div>
    );
  }
  return (
    <Collapsible.Trigger className="th-row" role="status" data-doing="">
      {parts}
    </Collapsible.Trigger>
  );
}

const says = (node: WorkNode): boolean =>
  !(node.item.kind === 'reasoning' && node.item.text.trim() === '') && !isTrivialAside(node.item);

/**
 * Whether a group has anything to draw: a step that says something, or one under way. A finished
 * thought by itself is a row only while Settings shows what a tool thinks (`thoughts`): it
 * opened to nothing over every answer. A group of empty thoughts is no row at all.
 */
export function showsWork(row: WorkRowData, thoughts = true): boolean {
  if (!row.live) {
    return row.nodes.some((node) => says(node) && (thoughts || node.item.kind !== 'reasoning'));
  }
  const active = activeIn(row.nodes, row.activeId);
  if (active !== null && (active.node.item.kind === 'tool' || isAside(active.node.item)))
    return true;
  return row.nodes.some((node) => node !== active?.top && says(node));
}

/** A turn's work, as an agent's conversation reads it. */
export const AgentSteps = memo(function AgentSteps({ row }: { readonly row: WorkRowData }) {
  return row.live ? <LiveSteps row={row} /> : <SettledSteps row={row} />;
});
