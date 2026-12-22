import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { useStrings } from '../../lib/i18n';
import { Anchored } from '../../ui/Anchored';
import { Icon } from '../../ui/Icon';
import { useOpenSide } from '../../ui/open-side';
import { MiddleTruncate } from '../../ui/Row';
import { Tooltip } from '../../ui/Tooltip';
import { folderOf } from './attachments';
import { WorkingMark } from './motif';
import { composerStrings } from './strings';
import type { ComposerCommand, FileHit } from './types';

export type TriggerItems =
  | { readonly kind: 'mention'; readonly hits: readonly FileHit[]; readonly searching: boolean }
  | { readonly kind: 'command'; readonly commands: readonly ComposerCommand[] };

export interface TriggerMenuProps {
  readonly id: string;
  /** The composer's card: the menu opens above it, as wide as it is (up to the popover width). */
  readonly anchor: RefObject<Element | null>;
  readonly items: TriggerItems | null;
  /** The thread's tool: its own commands carry its mark. */
  readonly providerId: string;
  readonly active: number;
  readonly onActive: (index: number) => void;
  readonly onAccept: (index: number) => void;
  readonly onClose: () => void;
}

export const rowId = (menuId: string, index: number): string => `${menuId}-${index}`;

/** A row's tooltip stands this far from the menu's rim, as a tooltip does from its control. */
const TIP_GAP = 6;

export function itemCount(items: TriggerItems | null): number {
  if (items === null) return 0;
  return items.kind === 'mention' ? items.hits.length : items.commands.length;
}

function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}

/**
 * The list itself. The surface mounts it a step after the menu that draws it, so what is measured
 * of it is measured here, as it arrives: from the menu there would be nothing to measure yet, and
 * the list would take its height once it was already on the screen, moving under the pointer.
 */
function Rows({
  id,
  label,
  items,
  active,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly items: TriggerItems | null;
  readonly active: number;
  readonly children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const count = itemCount(items);

  // The list ends on a whole row: where the menu's height would cut one (a separator moves them
  // off the grid), the list stops at the last row that fits and the rest scrolls into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `items` is the trigger: new rows, new fit
  useLayoutEffect(() => {
    const box = list.current;
    if (box === null) return;
    box.style.removeProperty('max-height');
    if (box.scrollHeight <= box.clientHeight + 0.5) return;
    const top = box.getBoundingClientRect().top;
    const limit = top + box.clientHeight + 0.5;
    let end = top;
    for (const option of box.querySelectorAll('[role="option"]')) {
      const bottom = option.getBoundingClientRect().bottom;
      if (bottom > limit) break;
      end = bottom;
    }
    if (end > top) box.style.maxHeight = `${Math.floor(end - top)}px`;
  }, [items]);

  useLayoutEffect(() => {
    if (count === 0) return;
    list.current?.querySelector(`#${CSS.escape(rowId(id, active))}`)?.scrollIntoView({
      block: 'nearest',
    });
  }, [id, active, count]);

  return (
    <div ref={list} id={id} role="listbox" aria-label={label} className="ui-menu-list">
      {children}
    </div>
  );
}

/**
 * The list the text opens with `@` or `/`. The editor keeps the caret and the
 * keyboard: this only draws the rows, marks the active one and takes clicks.
 */
export function TriggerMenu({
  id,
  anchor,
  items,
  providerId,
  active,
  onActive,
  onAccept,
  onClose,
}: TriggerMenuProps) {
  const s = useStrings(composerStrings);
  const side = useOpenSide('top');
  // A row's tooltip is placed from the row: past the menu's padding and its scroll bar's room,
  // measured as the pointer comes in (the bar is there only once the menu has its height), so it
  // clears the menu's rim and not only the row.
  const [tipOffset, setTipOffset] = useState(TIP_GAP);
  const measureTip = (event: React.PointerEvent<HTMLElement>) => {
    const rim = event.currentTarget.closest('.ui-menu');
    if (rim === null) return;
    const inside =
      rim.getBoundingClientRect().right - event.currentTarget.getBoundingClientRect().right;
    setTipOffset(Math.max(0, Math.round(inside)) + TIP_GAP);
  };

  const row = (index: number, body: ReactNode, key: string, tip?: string) => {
    const option = (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the editor holds the keyboard and accepts the active row with Enter
      <div
        key={tip === undefined ? key : undefined}
        id={rowId(id, index)}
        role="option"
        tabIndex={-1}
        aria-selected={index === active}
        className="ui-menu-item"
        data-highlighted={index === active ? '' : undefined}
        onMouseDown={keepFocus}
        onPointerEnter={tip === undefined ? undefined : measureTip}
        onMouseMove={index === active ? undefined : () => onActive(index)}
        onClick={() => onAccept(index)}
      >
        {body}
      </div>
    );
    // A tool's own description of its command: on hover, never a second line in the row. It
    // clears the menu's rim and stays in the content card: with no room beside the menu there,
    // it goes under the row instead of over the sidebar.
    return tip === undefined ? (
      option
    ) : (
      <Tooltip
        key={key}
        label={tip}
        side="right"
        offset={tipOffset}
        boundary={anchor.current?.closest('.shell-main') ?? null}
      >
        {option}
      </Tooltip>
    );
  };

  return (
    <Anchored
      open={items !== null}
      anchor={anchor}
      side={side}
      onClose={onClose}
      className="composer-trigger"
    >
      <Rows
        id={id}
        label={items?.kind === 'command' ? s.commands : s.files}
        items={items}
        active={active}
      >
        {items?.kind === 'mention' &&
          items.hits.map((hit, index) =>
            row(
              index,
              <>
                {hit.lead ?? <Icon name={hit.folder ? 'folder' : 'file'} />}
                <span className="composer-trigger-name">{hit.name}</span>
                {/* A folder keeps both its ends; a sentence about the row is cut at its end. */}
                {hit.note === undefined ? (
                  <MiddleTruncate text={folderOf(hit.path)} className="composer-trigger-folder" />
                ) : (
                  <span className="composer-trigger-folder" data-said="">
                    {hit.note}
                  </span>
                )}
              </>,
              hit.path,
            ),
          )}
        {items?.kind === 'mention' && items.hits.length === 0 && (
          <div className="composer-trigger-note">
            {items.searching ? (
              <>
                <WorkingMark size={14} />
                {s.searching}
              </>
            ) : (
              s.noFiles
            )}
          </div>
        )}
        {items?.kind === 'command' &&
          items.commands.map((command, index) => {
            // A hairline where the tool's own commands meet the app's.
            const before = index > 0 ? items.commands[index - 1] : undefined;
            const first =
              before !== undefined && (before.source === 'tool') !== (command.source === 'tool');
            const item = row(
              index,
              <>
                {command.source === 'tool' && command.icon === undefined ? (
                  <ProviderMark id={providerId} size={14} />
                ) : (
                  <Icon name={command.icon ?? 'command'} />
                )}
                <span className="ui-label">
                  {command.source === 'tool' ? `/${command.name}` : (command.title ?? command.name)}
                </span>
              </>,
              `${command.source}:${command.id}`,
              command.source === 'tool' ? command.description : undefined,
            );
            return first
              ? [<div key="sep" className="ui-menu-sep" aria-hidden="true" />, item]
              : item;
          })}
        {items?.kind === 'command' && items.commands.length === 0 && (
          <div className="composer-trigger-note">{s.noCommands}</div>
        )}
      </Rows>
    </Anchored>
  );
}
