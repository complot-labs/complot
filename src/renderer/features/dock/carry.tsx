import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { coverBrowserViews } from '../browser/views';
import type { ThreadContext } from '../code/workbench';
import type { DeskLanding } from '../desk/grid/props';
import { moveTabToGrid } from './actions';
import { deskDoor } from './door';

/**
 * A tab of a project's panel carried to the terminals. It leaves the strip when the pointer does;
 * from there the screen of terminals shows where it would land (`DeskDoor.over`) and what is
 * drawn here is the tab itself, under the pointer. Let go over a place it stands there, page and
 * all; anywhere else, or with Escape, it is still in the panel.
 */

/** How far from the strip the pointer goes before the tab leaves it: a hand is never level. */
const LEAVES_PX = 14;

export interface Carry {
  /** The pointer moved. True while the tab is carried: it is not being put in order in the strip. */
  move(x: number, y: number): boolean;
  /** The pointer was let go: true when the tab was carried, wherever it ended. */
  drop(): boolean;
  /** It is not carried any more, and nothing happened. */
  cancel(): void;
}

/** `lifted` hears the tab leave the strip and come back to it, or be let go. */
export function startCarry(
  context: ThreadContext,
  tabId: string,
  strip: HTMLElement,
  lifted: (at: { readonly x: number; readonly y: number } | null) => void,
): Carry {
  let carried = false;
  let landing: DeskLanding | null = null;
  let uncover: (() => void) | null = null;

  const end = (): void => {
    if (!carried) return;
    carried = false;
    landing = null;
    deskDoor()?.out();
    uncover?.();
    uncover = null;
    lifted(null);
  };

  return {
    move(x, y) {
      const door = deskDoor();
      if (door === null) {
        end();
        return false;
      }
      const box = strip.getBoundingClientRect();
      const away = carried ? 0 : LEAVES_PX;
      const inStrip =
        x > box.left - away && x < box.right + away && y > box.top - away && y < box.bottom + away;
      if (inStrip) {
        end();
        return false;
      }
      if (!carried) {
        carried = true;
        // No page is drawn over what is being carried.
        uncover = coverBrowserViews();
      }
      landing = door.over(x, y);
      lifted({ x, y });
      return true;
    },
    drop() {
      const was = carried;
      const at = landing;
      end();
      if (was && at !== null) moveTabToGrid(context, tabId, at);
      return was;
    },
    cancel: end,
  };
}

/** What is under the pointer: the tab's glyph and name. It follows without being drawn again. */
export function Carried({
  at,
  children,
}: {
  readonly at: { readonly x: number; readonly y: number };
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    // Beside the pointer; on its other side where the window ends.
    const left = at.x + 12 + element.offsetWidth > window.innerWidth;
    const x = left ? at.x - 12 - element.offsetWidth : at.x + 12;
    element.style.translate = `${Math.round(x)}px ${Math.round(at.y + 10)}px`;
  }, [at]);
  return createPortal(
    <div ref={box} className="dock-carried ui-glass" data-weight="thick" aria-hidden="true">
      {children}
    </div>,
    document.body,
  );
}
