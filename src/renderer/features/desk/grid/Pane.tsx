import { memo, type PointerEvent, type ReactNode, useLayoutEffect, useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { IconButton, Menu, MenuItem, MenuSeparator, MenuSub, useAsked } from '../../../ui';
import type { Mover, Parts } from './mover';
import type { DeskLeaf, DeskZone } from './props';
import { gridStrings } from './strings';

/** What a place asks of the grid. One object for the life of the grid. */
export interface Hands {
  /** Pressed anywhere: it takes the keys. */
  readonly take: (id: string) => void;
  /** Its head was pressed: it may be carried from here. */
  readonly press: (id: string, event: PointerEvent<HTMLElement>) => void;
  /** The keys back inside it, after a press on its head. */
  readonly keysIn: (id: string) => void;
  readonly split: (id: string, zone: DeskZone) => void;
  readonly fullSize: (id: string) => void;
  readonly toPage: (id: string, page: number) => void;
  readonly close: (id: string) => void;
  readonly hide: (id: string) => void;
  /** What its menu says, as it opens. */
  readonly items: (id: string) => ReactNode;
}

export interface PaneProps {
  readonly id: string;
  readonly leaf: DeskLeaf;
  readonly mover: Mover;
  readonly hands: Hands;
  /** It is the one of its page that has the keys. */
  readonly focused: boolean;
  /** Others stand on its page. */
  readonly many: boolean;
  /** It has the full size of its page. */
  readonly whole: boolean;
  readonly lifted: boolean;
}

export const paneId = (id: string): string => `desk-leaf-${id}`;

/** What is pressed there is not the head itself. */
const ITS_OWN = 'button, a, input, textarea, select, [contenteditable], .desk-field';
const onHead = (target: EventTarget): boolean => !(target as Element).closest(ITS_OWN);

/** One place of the screen: its head, what is inside, and the line around it. */
export const Pane = memo(function Pane({
  id,
  leaf,
  mover,
  hands,
  focused,
  many,
  whole,
  lifted,
}: PaneProps) {
  const head = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLElement>(null);
  const corner = useRef<HTMLElement>(null);
  // Its buttons are plain ones until someone comes to it: a page of six is made at once.
  const { made, line } = useAsked<HTMLDivElement>();
  const pane = line.ref;

  useLayoutEffect(() => {
    const parts = {
      pane: pane.current,
      head: head.current,
      end: end.current,
      body: body.current,
      edge: edge.current,
      corner: corner.current,
    };
    if (Object.values(parts).some((part) => part === null)) return;
    return mover.attach(id, parts as Parts);
  }, [id, mover, pane]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a place among others, not a set of fields
    <div
      ref={pane}
      id={paneId(id)}
      role="group"
      aria-label={leaf.place === undefined ? leaf.title : `${leaf.title}, ${leaf.place}`}
      tabIndex={-1}
      className="desk-pane"
      data-leaf={id}
      data-focused={focused && many ? '' : undefined}
      data-active={focused ? '' : undefined}
      data-needs={leaf.needs === true && many && !focused ? '' : undefined}
      data-lifted={lifted ? '' : undefined}
      onPointerEnter={line.onPointerEnter}
      onPointerLeave={line.onPointerLeave}
      onPointerDownCapture={(event) => {
        line.onPointerDownCapture();
        if (event.button === 0 && !(event.target as Element).closest('button')) hands.take(id);
      }}
      onFocusCapture={(event) => {
        line.onFocusCapture(event);
        if (body.current?.contains(event.target) === true) hands.take(id);
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the head is the handle it is carried by; the menu and the shortcuts do the same */}
      <div
        ref={head}
        className="desk-head"
        onPointerDown={(event) => {
          if (onHead(event.target)) hands.press(id, event);
        }}
        onMouseDown={(event) => {
          // A press on the head takes the keys from nobody: they go into the terminal it heads.
          if (!onHead(event.target)) return;
          event.preventDefault();
          if (event.button === 0) hands.keysIn(id);
        }}
        onDoubleClick={(event) => {
          if (many && onHead(event.target)) hands.fullSize(id);
        }}
      >
        <span className="desk-lead">{leaf.lead}</span>
        {leaf.field != null ? (
          <span className="desk-field">{leaf.field}</span>
        ) : leaf.name != null ? (
          <span className="desk-name">{leaf.name}</span>
        ) : (
          <span className="desk-title">{leaf.title}</span>
        )}
        {leaf.place !== undefined && <span className="desk-place">{leaf.place}</span>}
        <span ref={end} className="desk-end">
          {leaf.state != null && <span className="desk-state">{leaf.state}</span>}
          <PaneActs
            id={id}
            hands={hands}
            many={many}
            whole={whole}
            closable={leaf.closable !== false}
            hides={leaf.hides === true}
            made={made}
            own={leaf.acts}
          />
        </span>
      </div>
      <div ref={body} className="desk-body">
        <PaneBody leaf={leaf} mover={mover} id={id} active={focused} />
      </div>
      <i ref={edge} className="desk-edge" aria-hidden="true" />
      <i ref={corner} className="desk-edge" data-corner="" aria-hidden="true" />
    </div>
  );
});

/** The glyphs at the end of the head. Nothing of the leaf is in them, so its news draw none again. */
const PaneActs = memo(function PaneActs({
  id,
  hands,
  many,
  whole,
  closable,
  hides,
  made,
  own,
}: Pick<PaneProps, 'id' | 'hands' | 'many' | 'whole'> & {
  readonly closable: boolean;
  readonly hides: boolean;
  readonly made: boolean;
  readonly own?: ReactNode;
}) {
  const s = useStrings(gridStrings);
  return (
    <span className="desk-acts">
      <span className="desk-wide">
        {own}
        {closable && own === undefined && (
          <>
            <IconButton
              size={24}
              icon="columns"
              label={s.splitRight}
              shortcut="desk.splitRight"
              tip={made}
              data-later="right"
              onClick={() => hands.split(id, 'right')}
            />
            <IconButton
              size={24}
              icon="rows"
              label={s.splitDown}
              shortcut="desk.splitDown"
              tip={made}
              data-later="down"
              onClick={() => hands.split(id, 'bottom')}
            />
          </>
        )}
        {many && (
          <IconButton
            size={24}
            icon={whole ? 'minimize' : 'maximize'}
            label={whole ? s.backToAll : s.fullSize}
            shortcut="desk.fullSize"
            tip={made}
            data-later="full"
            onClick={() => hands.fullSize(id)}
          />
        )}
        {hides && (
          <IconButton
            size={24}
            icon="eye-off"
            label={s.hide}
            shortcut="desk.hide"
            tip={made}
            data-later="hide"
            onClick={() => hands.hide(id)}
          />
        )}
      </span>
      <span className="desk-narrow">
        {made ? (
          <Menu
            align="end"
            trigger={<IconButton size={24} icon="ellipsis" label={s.more} data-later="more" />}
          >
            <Asked items={() => hands.items(id)} />
          </Menu>
        ) : (
          <IconButton size={24} icon="ellipsis" label={s.more} tip={false} data-later="more" />
        )}
      </span>
      {closable && (
        <IconButton
          size={24}
          icon="x"
          label={s.close}
          shortcut="desk.close"
          tip={made}
          data-later="close"
          onClick={() => hands.close(id)}
        />
      )}
    </span>
  );
});

/** Items worked out as the menu that holds them opens. */
function Asked({ items }: { readonly items: () => ReactNode }): ReactNode {
  return items();
}

/** What is inside: made when it is first on screen, and drawn again as it comes, goes or settles. */
function PaneBody({
  id,
  leaf,
  mover,
  active,
}: Pick<PaneProps, 'id' | 'leaf' | 'mover'> & { readonly active: boolean }): ReactNode {
  const { shown, settled } = useStore(mover.look(id));
  const made = useRef(false);
  if (shown) made.current = true;
  return made.current ? leaf.body({ active: active && shown, shown, settled }) : null;
}

export interface PaneItemsProps {
  readonly id: string;
  readonly leaf: DeskLeaf;
  readonly hands: Hands;
  readonly many: boolean;
  readonly whole: boolean;
  /** Its page, and how many there are. */
  readonly page: number;
  readonly pages: number;
}

/** What can be done with one: the menu of its head, and of the glyph there where it is narrow. */
export function PaneItems({ id, leaf, hands, many, whole, page, pages }: PaneItemsProps) {
  const s = useStrings(gridStrings);
  const closable = leaf.closable !== false;
  return (
    <>
      {closable && (
        <>
          <MenuItem
            icon="columns"
            shortcut="desk.splitRight"
            onSelect={() => hands.split(id, 'right')}
          >
            {s.splitRight}
          </MenuItem>
          <MenuItem
            icon="rows"
            shortcut="desk.splitDown"
            onSelect={() => hands.split(id, 'bottom')}
          >
            {s.splitDown}
          </MenuItem>
        </>
      )}
      {many && (
        <MenuItem
          icon={whole ? 'minimize' : 'maximize'}
          shortcut="desk.fullSize"
          onSelect={() => hands.fullSize(id)}
        >
          {whole ? s.backToAll : s.fullSize}
        </MenuItem>
      )}
      {leaf.hides === true && (
        <MenuItem icon="eye-off" shortcut="desk.hide" onSelect={() => hands.hide(id)}>
          {s.hide}
        </MenuItem>
      )}
      {pages > 1 ? (
        <MenuSub icon="file-plus" label={s.toPage}>
          {Array.from({ length: pages }, (_, index) => index)
            .filter((index) => index !== page)
            .map((index) => (
              <MenuItem key={index} onSelect={() => hands.toPage(id, index)}>
                {s.page(index + 1)}
              </MenuItem>
            ))}
          {many && <MenuItem onSelect={() => hands.toPage(id, pages)}>{s.newPage}</MenuItem>}
        </MenuSub>
      ) : (
        many && (
          <MenuItem icon="file-plus" onSelect={() => hands.toPage(id, pages)}>
            {s.toNewPage}
          </MenuItem>
        )
      )}
      {leaf.menu != null && (
        <>
          <MenuSeparator />
          {leaf.menu}
        </>
      )}
      {closable && (
        <>
          <MenuSeparator />
          <MenuItem icon="x" tone="danger" shortcut="desk.close" onSelect={() => hands.close(id)}>
            {s.close}
          </MenuItem>
        </>
      )}
    </>
  );
}
