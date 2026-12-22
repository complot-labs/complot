import { type RefObject, useMemo } from 'react';

/** What a floating surface is placed against: anything that says where it stands. */
export interface PlacedAnchor {
  getBoundingClientRect(): DOMRect;
}

/**
 * Where a menu opens from when its trigger sits inside a box the menu must not cover (the message
 * box): over or under the box, as close to it as to any trigger, but in line with the control
 * that was pressed, not with the box's corner. The rectangle is the control's across and the
 * box's down.
 */
export function useClearAnchor(
  trigger: RefObject<Element | null>,
  box: RefObject<Element | null> | undefined,
): PlacedAnchor | undefined {
  return useMemo(() => {
    if (box === undefined) return undefined;
    return {
      getBoundingClientRect() {
        const control = trigger.current?.getBoundingClientRect() ?? new DOMRect();
        const whole = box.current?.getBoundingClientRect() ?? control;
        // A control under the box (the row of project and branch) is cleared as well.
        const top = Math.min(whole.top, control.top);
        const bottom = Math.max(whole.bottom, control.bottom);
        return new DOMRect(control.x, top, control.width, bottom - top);
      },
    };
  }, [trigger, box]);
}

/** A menu's glyphs stand this far from its edge, and a control's this far from its own: in one line. */
export const GLYPH_OFFSET = -6;
