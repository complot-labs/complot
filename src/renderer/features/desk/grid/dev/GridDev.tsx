import { useEffect, useRef, useState } from 'react';
import type { DeskLayout } from '../../../../../shared/desk';
import type { TerminalInfo } from '../../../../../shared/terminal';
import { reportError } from '../../../../lib/errors';
import { host, useHostStatus } from '../../../../lib/host';
import { Button, Icon, IconButton, Input, Splitter } from '../../../../ui';
import { TerminalView } from '../../../terminal/TerminalView';
import {
  allLeaves,
  canEvenOut,
  DeskGrid,
  type DeskGridHandle,
  type DeskLanding,
  type DeskLeaf,
  evenOut,
  focusLeaf,
  NO_LAYOUT,
  type PutWhere,
  putLeaf,
  takeLeaf,
  whereOf,
} from '..';
import './grid-dev.css';

/**
 * `#/dev/desk/grid`: the screen of terminals by itself. Two kinds of place: a real terminal of
 * the host, and a stand-in that says its size and what it is told (`active`, `shown`,
 * `settled`). Beside it a stand-in for the side panel, which opens, is sized by its edge, takes
 * a place let go over it and gives one back. Developer text, not translated.
 */

const OWNER = 'dev:desk';
const PANEL = { min: 340, max: 900, default: 620 } as const;

type Item =
  | { readonly kind: 'terminal'; readonly title: string; readonly sessionId: string }
  | { readonly kind: 'card'; readonly title: string };

/** Asked by the script that measures it. */
interface GridDevDriver {
  readonly open: (command: string) => Promise<string>;
  readonly card: () => string;
  readonly layout: () => DeskLayout;
  readonly set: (layout: DeskLayout) => void;
  readonly close: (id: string) => void;
}
declare global {
  interface Window {
    gridDev?: GridDevDriver;
  }
}

const FILLER = Array.from(
  { length: 40 },
  (_, line) => `${line}  the quick brown fox jumps over the lazy dog, again and again`,
);

let made = 0;

export function GridDev() {
  const status = useHostStatus();
  const [items, setItems] = useState<ReadonlyMap<string, Item>>(new Map());
  const [layout, setLayout] = useState<DeskLayout>(NO_LAYOUT);
  const [place, setPlace] = useState('one');
  const [command, setCommand] = useState('');
  const [panel, setPanel] = useState(false);
  const [wide, setWide] = useState<number>(PANEL.default);
  const [real, setReal] = useState(false);
  const [needs, setNeeds] = useState<string | null>(null);
  const [parked, setParked] = useState<string | null>(null);
  const grid = useRef<DeskGridHandle>(null);

  const put = (id: string, item: Item, where?: PutWhere): void => {
    setItems((old) => new Map(old).set(id, item));
    setLayout((old) => putLeaf(old, id, where));
  };
  const card = (where?: PutWhere): string => {
    const id = `card-${++made}`;
    put(id, { kind: 'card', title: `Stand-in ${made}` }, where);
    return id;
  };
  const open = async (line: string, where?: PutWhere): Promise<string> => {
    const info: TerminalInfo = await host.call('terminal.create', {
      owner: OWNER,
      ...(line === '' ? {} : { command: line }),
    });
    put(
      info.id,
      { kind: 'terminal', title: line === '' ? info.title : line, sessionId: info.id },
      where,
    );
    return info.id;
  };
  const more = (where?: PutWhere): void => {
    if (real) open(command, where).catch((error: unknown) => reportError('error', error));
    else card(where);
  };
  const forget = (id: string): void => {
    const item = items.get(id);
    if (item?.kind === 'terminal') {
      host.call('terminal.close', { id: item.sessionId }).catch(() => undefined);
    }
    setItems((old) => {
      const next = new Map(old);
      next.delete(id);
      return next;
    });
  };
  const close = (id: string): void => {
    forget(id);
    setLayout((old) => takeLeaf(old, id));
  };

  const latest = useRef({ layout, close, card, open });
  latest.current = { layout, close, card, open };
  useEffect(() => {
    window.gridDev = {
      open: (line) => latest.current.open(line),
      card: () => latest.current.card(),
      layout: () => latest.current.layout,
      set: setLayout,
      close: (id) => latest.current.close(id),
    };
    return () => {
      delete window.gridDev;
    };
  }, []);

  // The terminals of a page that was loaded again are still there.
  useEffect(() => {
    if (status !== 'connected') return;
    host
      .call('terminal.list', { owner: OWNER })
      .then((list) => {
        for (const info of list) {
          if (info.status === 'exited') continue;
          setItems((old) =>
            new Map(old).set(info.id, {
              kind: 'terminal',
              title: info.title,
              sessionId: info.id,
            }),
          );
          setLayout((old) => putLeaf(old, info.id));
        }
      })
      .catch((error: unknown) => reportError('error', error));
  }, [status]);

  const leaf = (id: string): DeskLeaf | null => {
    const item = items.get(id);
    if (item === undefined) return null;
    return {
      lead: <Icon name={item.kind === 'terminal' ? 'terminal' : 'square-terminal'} size={14} />,
      title: item.title,
      ...(place === 'two' ? { place: 'storefront' } : {}),
      needs: needs === id,
      state: needs === id ? <span className="text-warn">Needs you</span> : 'Now',
      body: ({ active, shown, settled }) =>
        item.kind === 'terminal' ? (
          <TerminalView
            sessionId={item.sessionId}
            visible={shown}
            autoFocus={active}
            className="desk-term grid-dev-term"
          />
        ) : (
          <CardBody title={item.title} active={active} shown={shown} settled={settled} />
        ),
    };
  };

  /** A tab of the side panel, carried into the grid. */
  const carryIn = (event: React.PointerEvent<HTMLElement>): void => {
    if (parked === null || event.button !== 0) return;
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    let landing: DeskLanding | null = null;
    const onMove = (move: PointerEvent): void => {
      landing = grid.current?.over(move.clientX, move.clientY) ?? null;
    };
    const end = (drop: boolean) => (): void => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('lostpointercapture', lost);
      grid.current?.out();
      if (!drop || landing === null) return;
      const where = whereOf(landing);
      setLayout((old) => putLeaf(old, parked, where));
      setParked(null);
    };
    const up = end(true);
    const lost = end(false);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', up);
    element.addEventListener('lostpointercapture', lost);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-8 px-12 py-6">
        <Button size={28} onClick={() => card()}>
          Stand-in
        </Button>
        <Button size={28} onClick={() => void open(command)}>
          Terminal
        </Button>
        <Input
          size={28}
          fieldClassName="w-[200px]"
          placeholder="Command"
          aria-label="Command"
          value={command}
          onChange={(event) => setCommand(event.target.value)}
        />
        <Button size={28} aria-pressed={real} onClick={() => setReal(!real)}>
          Split opens a terminal
        </Button>
        {canEvenOut(layout) && (
          <IconButton
            icon="layout-grid"
            label="Even out"
            onClick={() => setLayout((old) => evenOut(old))}
          />
        )}
        <Button
          size={28}
          onClick={() => {
            const all = allLeaves(layout);
            setNeeds(needs === null ? (all.at(-1) ?? null) : null);
          }}
        >
          Needs
        </Button>
        <Button size={28} onClick={() => setPlace(place === 'one' ? 'two' : 'one')}>
          Other screen
        </Button>
        <Button
          size={28}
          onClick={() => {
            const all = allLeaves(layout);
            const next = all[Math.floor(Math.random() * all.length)];
            if (next !== undefined) setLayout((old) => focusLeaf(old, next));
          }}
        >
          Focus any
        </Button>
        <Button
          size={28}
          onClick={() => {
            const [first] = allLeaves(layout);
            if (first !== undefined) forget(first);
          }}
        >
          First one vanishes
        </Button>
        <span className="flex-1" />
        <IconButton
          icon="panel-right"
          label="Side panel"
          pressed={panel}
          onClick={() => setPanel(!panel)}
        />
      </div>
      <div className="grid-dev-stage">
        <div className="grid-dev-room" style={{ right: panel ? wide + 6 : 0 }}>
          <DeskGrid
            place={place}
            layout={layout}
            onLayout={setLayout}
            leaf={leaf}
            onSplit={(id, zone) => more({ beside: { leaf: id, zone } })}
            onClose={close}
            onLeave={(id, over) => {
              if (over.closest('.grid-dev-panel') === null) return false;
              setLayout((old) => takeLeaf(old, id));
              setParked(id);
              return true;
            }}
            handle={grid}
          />
        </div>
        <aside
          className="grid-dev-panel"
          data-open={panel ? '' : undefined}
          style={{ width: wide }}
        >
          <Splitter
            className="grid-dev-edge"
            label="Resize the panel"
            pane="after"
            value={wide}
            onValueChange={setWide}
            min={PANEL.min}
            max={PANEL.max}
            defaultValue={PANEL.default}
          />
          <div className="grid-dev-tab" onPointerDown={carryIn}>
            {parked === null ? 'Let a place go here' : `Carry back: ${items.get(parked)?.title}`}
          </div>
        </aside>
      </div>
    </div>
  );
}

function CardBody({
  title,
  active,
  shown,
  settled,
}: {
  readonly title: string;
  readonly active: boolean;
  readonly shown: boolean;
  readonly settled: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState('');
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const watch = new ResizeObserver(() =>
      setSize(`${element.clientWidth} × ${element.clientHeight}`),
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="grid-dev-card">
      <button type="button" data-desk-keys="">
        {title}
      </button>
      <span>{size}</span>
      <span>{`active ${active} · shown ${shown} · settled ${settled}`}</span>
      {FILLER.map((line) => (
        <code key={line}>{line}</code>
      ))}
    </div>
  );
}
