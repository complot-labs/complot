import type { CSSProperties } from 'react';
import { cx } from './cx';
import { DRAWN } from './glyphs';
import { FRAME, type Glyph, type Picture, picture, type Size } from './glyphs/draw';

/**
 * The one icon set (docs/design.md §3), drawn by hand on its own pixel grid. The glyphs live in
 * `glyphs/`, a file to a family; the grammar is at the top of `glyphs/draw.ts`. Add the one you
 * need there, and look at it at 16, 14 and 12 px in the gallery (`#/dev/gallery/icons`).
 */
export type IconName = keyof typeof DRAWN;

export const ICON_NAMES = (Object.keys(DRAWN) as IconName[]).sort();

/** The line: a whole pixel in full ink and a breath on each side, the weight of the text beside it. */
const LINE: Readonly<Record<Size, number>> = { 20: 1.4, 16: 1.2, 14: 1.2, 12: 1.2 };
/** The quiet layer inside the line. */
const TONE = 0.18;

/** Path data is worked out once for each picture that is shown. */
const pictures = new Map<string, Picture>();

function pictureOf(name: IconName, size: Size, filled: boolean): Picture {
  const key = `${name} ${size}${filled ? ' filled' : ''}`;
  const known = pictures.get(key);
  if (known !== undefined) return known;
  const made = picture(DRAWN[name], size, filled);
  pictures.set(key, made);
  return made;
}

/** Whether a glyph has a filled form of its own. */
export function hasFilled(name: IconName): boolean {
  return (DRAWN[name] as Glyph).solid !== undefined;
}

export interface IconProps {
  readonly name: IconName;
  /** 16 in rows, menus and toolbars; 14 in dense chips; 12 for chevrons; 20 only in empty states. */
  readonly size?: number;
  /** The filled form: what this stands for is on (a selected tab, a pressed toggle). */
  readonly filled?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * An `svg` element of its own stands on whole pixels wherever its text puts it (a line at a text
 * size of 85 % does not): the engine moves the box to the nearest one before it draws. A CSS
 * `translate` or `transform` is not moved, so a glyph is never nudged by a part of a pixel here:
 * its optical centre is in the drawing.
 */
export function Icon({ name, size = 16, filled = false, className, style }: IconProps) {
  const drawn: Size = size === 14 || size === 12 || size === 20 ? size : 16;
  const { line, tone, ink } = pictureOf(name, drawn, filled);
  return (
    <svg
      width={size}
      height={size}
      viewBox={FRAME[drawn]}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cx('ui-icon', className)}
      style={style}
    >
      {tone !== '' && <path d={tone} fill="currentColor" fillOpacity={TONE} />}
      {ink !== '' && <path d={ink} fill="currentColor" fillRule="evenodd" />}
      {line !== '' && (
        <path
          d={line}
          stroke="currentColor"
          strokeWidth={LINE[drawn]}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
