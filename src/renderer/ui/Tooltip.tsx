import { Tooltip as Base } from '@base-ui/react/tooltip';
import type { ReactElement, ReactNode } from 'react';
import type { ShortcutId } from '../registries/shortcuts';
import { Keycap } from './Keycap';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';

export interface TooltipProps {
  /** What the control does, or the full value of something truncated. Short. */
  readonly label: ReactNode;
  /** The shortcut that does the same, shown as a keycap at the end. */
  readonly shortcut?: ShortcutId;
  readonly keys?: string;
  readonly side?: Side;
  readonly align?: Align;
  /** From the trigger's edge, in px. A row inside a menu clears the menu's own rim. */
  readonly offset?: number;
  /** Where it must stay (the content card for a menu in it); the window when not given. */
  readonly boundary?: Element | null;
  readonly disabled?: boolean;
  /** The element the tooltip describes. It must accept a ref and spread its props. */
  readonly children: ReactElement<Record<string, unknown>>;
}

/**
 * Explanations live here. The first tooltip waits 500 ms; the next ones in the
 * same toolbar are instant (the provider in `UiProvider` holds the window).
 */
export function Tooltip({
  label,
  shortcut,
  keys,
  side = 'bottom',
  align = 'center',
  offset = 6,
  boundary,
  disabled,
  children,
}: TooltipProps) {
  return (
    <Base.Root
      disabled={disabled}
      // An explanation never holds Escape: it goes, and the key goes on to what is under it (a
      // dialog closes on the first Escape whatever has the focus).
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key') details.allowPropagation();
      }}
    >
      <Base.Trigger render={children} />
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          data-layer="tip"
          side={side}
          align={align}
          sideOffset={offset}
          {...(boundary == null ? {} : { collisionBoundary: boundary })}
          // Clear of the card that fills the window, whose edge stands 8 px in: at 8 a tooltip
          // pushed in from the window's edge drew its rim on the card's.
          collisionPadding={12}
        >
          <Base.Popup className="ui-tip ui-glass" data-weight="thick">
            <span>{label}</span>
            {(shortcut !== undefined || keys !== undefined) && (
              <Keycap
                {...(shortcut === undefined ? {} : { shortcut })}
                {...(keys === undefined ? {} : { keys })}
              />
            )}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
