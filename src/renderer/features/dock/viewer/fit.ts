/**
 * The file tab's tool row decides by measure which of its glyphs stand in it
 * and which become rows of More. The path gives way first, down to the end of
 * the file's name; then the glyphs go, one by one (docs/design.md §6).
 */
import { splitMiddle } from '../../../ui/truncate';

/** The glyphs that may step into More, the one kept longest first. */
export const OPTIONAL_GLYPHS = ['preview', 'find', 'wrap'] as const;
export type OptionalGlyph = (typeof OPTIONAL_GLYPHS)[number];

export interface RowRoom {
  /** The row's width inside its padding. */
  readonly room: number;
  /** What stands at every width: the end of the name, its details, Save, Edit, More and their gaps. */
  readonly kept: number;
  /** One more glyph with its gap. */
  readonly glyph: number;
}

/** The glyphs that stand in the row, of those `offered`. Before the row is measured, all of them. */
export function glyphsInRow(
  offered: readonly OptionalGlyph[],
  room: RowRoom | null,
): ReadonlySet<OptionalGlyph> {
  const ordered = OPTIONAL_GLYPHS.filter((glyph) => offered.includes(glyph));
  if (room === null || room.glyph <= 0) return new Set(ordered);
  // Half a pixel of rounding is not a reason to send a glyph away.
  const fit = Math.max(0, Math.floor((room.room - room.kept + 0.5) / room.glyph));
  return new Set(ordered.slice(0, fit));
}

/** What of the name a cut path keeps in view (docs/design.md §5.3). */
const NAME_KEPT = 12;

/** How many characters of its end a path cut in the middle keeps: of the name, never more. */
export function nameKept(path: string): number {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  return Math.min(NAME_KEPT, name.length);
}

/**
 * What of the path stands at every width: the dots and the tail the title keeps
 * (`MiddleTruncate` with `nameKept`), or the whole path when it is too short to
 * be cut in the middle, since cutting its end would cut the file's name.
 */
export function keptOfTitle(path: string): string {
  const [, tail] = splitMiddle(path, nameKept(path));
  return tail === '' ? path : `…${tail}`;
}

/**
 * The width of a line of text set inside `element`: in its own font, features
 * and spacing. The probe is out of the flow and gone before anything paints.
 */
function textWidth(text: string, element: Element): number {
  const probe = document.createElement('span');
  probe.textContent = text;
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;inset-inline-start:0';
  element.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

const px = (value: string): number => {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : 0;
};

/**
 * Measures the tool row as drawn. `title` is the box of `path`: it keeps
 * `keptOfTitle(path)` at every width. Children marked `data-optional` are the
 * glyphs that may go; `more` is the glyph every row keeps.
 */
export function measureRow(
  row: HTMLElement,
  title: HTMLElement,
  more: HTMLElement,
  path: string,
): RowRoom {
  const style = getComputedStyle(row);
  const gap = px(style.columnGap);
  const room = row.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
  const titleStyle = getComputedStyle(title);
  let kept =
    px(titleStyle.paddingLeft) + px(titleStyle.paddingRight) + textWidth(keptOfTitle(path), title);
  // The sign of unsaved edits stands before the path, inside its box.
  for (const child of title.children) {
    if (child instanceof HTMLElement && child.dataset.sign !== undefined) {
      kept += child.getBoundingClientRect().width + px(titleStyle.columnGap);
    }
  }
  for (const child of row.children) {
    if (!(child instanceof HTMLElement) || child === title) continue;
    if (child.dataset.optional !== undefined) continue;
    kept += child.getBoundingClientRect().width + gap;
  }
  return { room, kept, glyph: more.getBoundingClientRect().width + gap };
}
