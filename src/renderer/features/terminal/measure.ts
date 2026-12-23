import type { TerminalInfo } from '../../../shared/terminal';

let pen: CanvasRenderingContext2D | null | undefined;

/** How a character of a font measures, the way the terminal library measures it. */
function measureFont(family: string, size: number): { width: number; height: number } | null {
  if (pen === undefined) pen = document.createElement('canvas').getContext('2d');
  if (pen === null) return null;
  pen.font = `${size}px ${family}`;
  const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = pen.measureText('W');
  return { width, height: Math.ceil(fontBoundingBoxAscent + fontBoundingBoxDescent) };
}

/**
 * The library's line height multiplies the measured character height (the font's ascent plus
 * descent), not the font size: this turns the setting's pixels into that factor.
 */
export function lineHeightFactor(family: string, size: number, linePx: number): number {
  const height = measureFont(family, size)?.height ?? 0;
  return height > 0 ? Math.max(1, (linePx + 0.01) / height) : Math.max(1, linePx / size);
}

/** The room the library keeps for its scroll bar. */
const SCROLL_BAR = 14;

export interface CellFont {
  readonly family: string;
  readonly size: number;
  readonly linePx: number;
}

/** The size of one cell, as it is drawn: whole pixels of the screen. */
export function cellOf(
  character: { readonly width: number; readonly height: number },
  factor: number,
  ratio: number,
): { readonly width: number; readonly height: number } {
  const tall = Math.ceil(character.height * ratio);
  return {
    width: Math.floor(character.width * ratio) / ratio,
    height: Math.floor(tall * factor) / ratio,
  };
}

/** The columns and rows that fit a box, by the size of a cell. */
export function gridIn(
  box: { readonly width: number; readonly height: number },
  cell: { readonly width: number; readonly height: number },
): Pick<TerminalInfo, 'cols' | 'rows'> | null {
  if (cell.width <= 0 || cell.height <= 0) return null;
  const cols = Math.floor((Math.floor(box.width) - SCROLL_BAR) / cell.width);
  const rows = Math.floor(Math.floor(box.height) / cell.height);
  if (cols < 2 || rows < 1) return null;
  return { cols: Math.min(1000, cols), rows: Math.min(500, rows) };
}

/**
 * The size a terminal will have in a box before there is one: a program that starts with it draws
 * its screen once. Null when the box or the font say nothing yet.
 */
export function terminalSize(
  box: { readonly width: number; readonly height: number },
  font: CellFont,
): Pick<TerminalInfo, 'cols' | 'rows'> | null {
  const character = measureFont(font.family, font.size);
  if (character === null) return null;
  const factor = lineHeightFactor(font.family, font.size, font.linePx);
  return gridIn(box, cellOf(character, factor, window.devicePixelRatio));
}
