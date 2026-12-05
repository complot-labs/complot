import { type KeyboardEvent, type PointerEvent, useRef } from 'react';
import { cx } from './cx';
import { resolveSize, type SizeRules } from './splitter-size';

export interface SplitterProps extends SizeRules {
  /** The size of the pane this handle resizes, in pixels. */
  readonly value: number;
  /** Called on every move of a drag and on every key step. Nothing animates. */
  readonly onValueChange: (value: number) => void;
  /** Called once when a drag ends, after a key step and after a reset: the moment to persist. */
  readonly onCommit?: (value: number) => void;
  /** Double-click (or Enter) returns to this size. */
  readonly defaultValue: number;
  /** A vertical bar resizes widths (default); a horizontal one resizes heights. */
  readonly orientation?: 'vertical' | 'horizontal';
  /** Which side the pane is on: `before` the handle (dragging toward the end grows it) or `after` it. */
  readonly pane?: 'before' | 'after';
  /** Dragging this far past the minimum asks to collapse the pane instead. */
  readonly collapseAfter?: number;
  readonly onCollapse?: () => void;
  /** Names the handle: "Resize the sidebar". */
  readonly label: string;
  /** Draw the hairline at rest (a divider between panes of the same surface). */
  readonly line?: boolean;
  readonly className?: string;
}

const STEP = 16;

/**
 * The handle between two panes. Drag it (no animation), double-click to
 * reset, or focus it and use the arrow keys (Shift for single pixels), Home
 * and End for the limits, Enter to reset.
 */
export function Splitter({
  value,
  onValueChange,
  onCommit,
  defaultValue,
  orientation = 'vertical',
  pane = 'before',
  collapseAfter,
  onCollapse,
  label,
  line,
  className,
  ...rules
}: SplitterProps) {
  const drag = useRef<{ pointer: number; origin: number; start: number; last: number } | null>(
    null,
  );
  const vertical = orientation === 'vertical';
  const sign = pane === 'before' ? 1 : -1;
  const root = document.documentElement;

  const end = (element: HTMLElement, commit: boolean): void => {
    const state = drag.current;
    if (state === null) return;
    drag.current = null;
    if (element.hasPointerCapture(state.pointer)) element.releasePointerCapture(state.pointer);
    delete element.dataset.dragging;
    delete root.dataset.resizing;
    root.style.removeProperty('--resizing-cursor');
    if (commit) onCommit?.(state.last);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    element.dataset.dragging = '';
    root.dataset.resizing = '';
    root.style.setProperty('--resizing-cursor', vertical ? 'col-resize' : 'row-resize');
    drag.current = {
      pointer: event.pointerId,
      origin: vertical ? event.clientX : event.clientY,
      start: value,
      last: value,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current;
    if (state === null || event.pointerId !== state.pointer) return;
    const raw = state.start + ((vertical ? event.clientX : event.clientY) - state.origin) * sign;
    if (
      onCollapse !== undefined &&
      collapseAfter !== undefined &&
      raw < rules.min - collapseAfter
    ) {
      end(event.currentTarget, false);
      onCollapse();
      return;
    }
    const next = resolveSize(raw, rules);
    if (next === state.last) return;
    state.last = next;
    onValueChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const grow = vertical ? 'ArrowRight' : 'ArrowDown';
    const shrink = vertical ? 'ArrowLeft' : 'ArrowUp';
    const step = event.shiftKey ? 1 : STEP;
    let next: number;
    if (event.key === grow) next = value + step * sign;
    else if (event.key === shrink) next = value - step * sign;
    else if (event.key === 'Home') next = rules.min;
    else if (event.key === 'End') next = rules.max;
    else if (event.key === 'Enter') next = defaultValue;
    else return;
    event.preventDefault();
    // Keys move freely: snapping would trap single-pixel steps.
    const resolved = resolveSize(next, { min: rules.min, max: rules.max });
    if (resolved === value) return;
    onValueChange(resolved);
    onCommit?.(resolved);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the resize handle pattern; <hr> cannot hold a value
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={rules.min}
      aria-valuemax={rules.max}
      className={cx('ui-splitter', className)}
      data-line={line ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => end(event.currentTarget, true)}
      onPointerCancel={(event) => end(event.currentTarget, true)}
      onLostPointerCapture={(event) => end(event.currentTarget, true)}
      onDoubleClick={() => {
        if (value === defaultValue) return;
        onValueChange(defaultValue);
        onCommit?.(defaultValue);
      }}
      onKeyDown={onKeyDown}
    />
  );
}
