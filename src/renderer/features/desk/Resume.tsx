import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { DeskEarlier, DeskTerminal, DeskTool } from '../../../shared/desk';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { ChevronControl } from '../../ui/ChevronControl';
import { Popover } from '../../ui/Popover';
import { RelativeTime } from '../../ui/RelativeTime';
import { List, Row } from '../../ui/Row';
import { SearchField } from '../../ui/SearchField';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { FIND_ABOVE, findResumable, resumables } from './resumable';
import type { Ask } from './state';
import { deskStrings } from './strings';
import { ToolMark } from './ToolMark';

/** What was closed last in a project and can go on, read each time the screen comes up. */
export function useClosed(projectId: string | null, visible: boolean): readonly DeskTerminal[] {
  const [found, setFound] = useState<{ of: string; list: readonly DeskTerminal[] } | null>(null);
  useEffect(() => {
    if (projectId === null || !visible) return;
    let live = true;
    host.call('desk.closed', { projectId }).then(
      (list) => {
        if (live) setFound({ of: projectId, list });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [projectId, visible]);
  return found !== null && found.of === projectId ? found.list : [];
}

/** What was read a moment ago is not asked of the tools again. */
const FRESH_MS = 15_000;

interface Reading {
  readonly of: string;
  readonly at: number;
  /** Tools that have not answered yet. */
  readonly left: number;
  readonly found: readonly DeskEarlier[];
}

/**
 * The tools' own earlier conversations in a project. Some tools are started to say theirs, so
 * they are asked only when the person goes for the list; each answers when it does.
 */
function useEarlier(projectId: string, tools: readonly DeskTool[]) {
  const [reading, setReading] = useState<Reading | null>(null);
  const latest = useRef<Reading | null>(null);
  const put = (next: Reading): void => {
    latest.current = next;
    setReading(next);
  };
  const read = (): void => {
    const before = latest.current;
    if (before?.of === projectId && (before.left > 0 || Date.now() - before.at < FRESH_MS)) return;
    const asked = tools.filter((tool) => tool.installed && tool.lists === true);
    const at = Date.now();
    put({ of: projectId, at, left: asked.length, found: [] });
    for (const { id } of asked) {
      host
        .call('desk.earlier', { projectId, tool: id })
        .catch((): readonly DeskEarlier[] => [])
        .then((list) => {
          const now = latest.current;
          if (now?.at !== at || now.of !== projectId) return;
          put({ ...now, left: now.left - 1, found: [...now.found, ...list] });
        });
    }
  };
  return { reading: reading?.of === projectId ? reading : null, read };
}

export interface ResumeControlProps {
  readonly projectId: string;
  readonly tools: readonly DeskTool[];
  readonly closed: readonly DeskTerminal[];
  readonly onPick: (ask: Ask) => void;
}

/**
 * "Resume" under the tools of a place: every conversation that can go on in it, of the terminals
 * closed there and of the tools themselves. It is not there when there could be none.
 */
export function ResumeControl({ projectId, tools, closed, onPick }: ResumeControlProps) {
  const s = useStrings(deskStrings);
  const [open, setOpen] = useState(false);
  const { reading, read } = useEarlier(projectId, tools);
  if (closed.length === 0 && !tools.some((tool) => tool.installed && tool.lists)) return null;
  return (
    <Popover
      title={s.resume}
      hideTitle
      className="desk-resume"
      open={open}
      onOpenChange={(next) => {
        if (next) read();
        setOpen(next);
      }}
      trigger={
        <ChevronControl
          size={24}
          icon="history"
          label={s.resume}
          data-control="resume"
          // A hand on its way to it: the tools begin to answer.
          onPointerEnter={read}
        />
      }
    >
      <ResumeList
        tools={tools}
        closed={closed}
        earlier={reading?.found ?? []}
        reading={reading !== null && reading.left > 0}
        onPick={(ask) => {
          setOpen(false);
          onPick(ask);
        }}
      />
    </Popover>
  );
}

function ResumeList({
  tools,
  closed,
  earlier,
  reading,
  onPick,
}: Pick<ResumeControlProps, 'tools' | 'closed' | 'onPick'> & {
  readonly earlier: readonly DeskEarlier[];
  readonly reading: boolean;
}) {
  const s = useStrings(deskStrings);
  const [query, setQuery] = useState('');
  const all = resumables(closed, earlier);
  const shown = findResumable(all, tools, query);
  const finds = all.length > FIND_ABOVE;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
    const first = event.currentTarget.querySelector<HTMLElement>('.ui-row-hit');
    if (first === null) return;
    event.preventDefault();
    if (event.key === 'Enter') first.click();
    else first.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only carries the arrow from the field to the rows
    <div className="desk-resume-in" onKeyDown={onKeyDown}>
      {finds && (
        <SearchField
          // It comes with the ninth, and what is written next is for it.
          autoFocus
          value={query}
          placeholder={s.findConversation}
          aria-label={s.findConversation}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      )}
      {shown.length > 0 && (
        <List label={s.resume} className="desk-resume-list">
          {shown.map(({ key, tool, title, at, ask }) => (
            <Row
              key={key}
              size={30}
              action="resume"
              leading={<ToolMark tool={tool} />}
              title={title ?? s.untitled}
              trailing={at === null ? undefined : <RelativeTime date={at} />}
              onClick={() => onPick(ask)}
            />
          ))}
        </List>
      )}
      {reading ? (
        <div className="desk-resume-wait">
          <WorkingIndicator size={14} pattern="work" label={s.reading} />
        </div>
      ) : (
        shown.length === 0 && (
          <p className="desk-resume-none">{all.length === 0 ? s.nothingToResume : s.noResults}</p>
        )
      )}
    </div>
  );
}
