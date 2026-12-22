/**
 * How many columns the catalogue's grid has at the width and text size there
 * are, so a kind shows as many apps as fill whole rows and none ends in a row
 * with one app alone.
 */
import { useCallback, useRef, useState } from 'react';

/** Read from the grid itself, before it is painted, and again when its width changes. */
export function useColumns(): readonly [number, (node: HTMLElement | null) => void] {
  const [columns, setColumns] = useState(3);
  const watching = useRef<ResizeObserver | null>(null);
  const grid = useCallback((node: HTMLElement | null) => {
    watching.current?.disconnect();
    watching.current = null;
    if (node === null) return;
    const read = (): void => {
      const count = getComputedStyle(node).gridTemplateColumns.split(' ').filter(Boolean).length;
      if (count > 0) setColumns(count);
    };
    read();
    watching.current = new ResizeObserver(read);
    watching.current.observe(node);
  }, []);
  return [columns, grid];
}

/** How many of a kind show before "See all": whole rows, about eight apps. */
export function firstOf(columns: number): number {
  return columns * Math.ceil(8 / columns);
}

/** How many of `length` apps to begin with show: two whole rows (three when they are short). */
export function startersOf(columns: number, length: number): number {
  const wanted = columns * (columns < 3 ? 3 : 2);
  return Math.min(wanted, Math.floor(length / columns) * columns || length);
}
