import {
  Ban,
  Blend,
  BookOpen,
  Bug,
  CaseSensitive,
  ChartNoAxesColumn,
  Circle,
  CirclePlay,
  CirclePlus,
  CircleStop,
  Cloud,
  Compass,
  Contrast,
  Cpu,
  Crosshair,
  Flag,
  Hammer,
  HardDrive,
  Headphones,
  House,
  Languages,
  Lightbulb,
  type LucideIcon,
  MousePointer2,
  Network,
  Package,
  Puzzle,
  QrCode,
  Quote,
  Regex,
  Repeat,
  Rocket,
  Scan,
  Scissors,
  Server,
  Share,
  SkipForward,
  Slash,
  Split,
  SquareCheck,
  SquareDashed,
  SquareSlash,
  Star,
  SunMoon,
  Tag,
  ThumbsDown,
  ThumbsUp,
  Unplug,
  Volume1,
  Volume2,
  VolumeX,
  WandSparkles,
  Waypoints,
  WholeWord,
  Wifi,
  WifiOff,
  Workflow,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import { cx } from './cx';
import { DRAWN } from './glyphs';
import { FRAME, type Glyph, type Picture, picture, type Size } from './glyphs/draw';

/**
 * The one icon set (docs/design.md §3). The app's glyphs are drawn by hand on their own pixel grid
 * in `glyphs/`, by the grammar at the top of `glyphs/draw.ts`; add the one you need there, in the
 * file of its family.
 *
 * What nothing in the app shows yet still comes from the package, in the same line weight. Draw a
 * glyph when you first show it, and take its line out of here. Only this file imports the package.
 */
const PACKAGE = {
  ban: Ban,
  blend: Blend,
  'book-open': BookOpen,
  bug: Bug,
  'case-sensitive': CaseSensitive,
  chart: ChartNoAxesColumn,
  circle: Circle,
  'circle-play': CirclePlay,
  'circle-plus': CirclePlus,
  'circle-stop': CircleStop,
  cloud: Cloud,
  compass: Compass,
  contrast: Contrast,
  cpu: Cpu,
  crosshair: Crosshair,
  flag: Flag,
  hammer: Hammer,
  'hard-drive': HardDrive,
  headphones: Headphones,
  house: House,
  languages: Languages,
  lightbulb: Lightbulb,
  'mouse-pointer': MousePointer2,
  network: Network,
  package: Package,
  puzzle: Puzzle,
  'qr-code': QrCode,
  quote: Quote,
  regex: Regex,
  repeat: Repeat,
  rocket: Rocket,
  scan: Scan,
  scissors: Scissors,
  server: Server,
  share: Share,
  'skip-forward': SkipForward,
  slash: Slash,
  split: Split,
  'square-check': SquareCheck,
  'square-dashed': SquareDashed,
  'square-slash': SquareSlash,
  star: Star,
  'sun-moon': SunMoon,
  tag: Tag,
  'thumbs-down': ThumbsDown,
  'thumbs-up': ThumbsUp,
  unplug: Unplug,
  volume: Volume2,
  'volume-1': Volume1,
  'volume-off': VolumeX,
  wand: WandSparkles,
  waypoints: Waypoints,
  'whole-word': WholeWord,
  wifi: Wifi,
  'wifi-off': WifiOff,
  workflow: Workflow,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof DRAWN | keyof typeof PACKAGE;

export const ICON_NAMES = [...Object.keys(DRAWN), ...Object.keys(PACKAGE)].sort() as IconName[];

const isDrawn = (name: IconName): name is keyof typeof DRAWN => name in DRAWN;

/** The line: a whole pixel in full ink and a breath on each side, the weight of the text beside it. */
const LINE = 1.2;
/** The quiet layer inside the line. */
const TONE = 0.18;

/** Path data is worked out once for each picture that is shown. */
const pictures = new Map<string, Picture>();

function pictureOf(name: keyof typeof DRAWN, size: Size, filled: boolean): Picture {
  const key = `${name} ${size}${filled ? ' filled' : ''}`;
  const known = pictures.get(key);
  if (known !== undefined) return known;
  const made = picture(DRAWN[name], size, filled);
  pictures.set(key, made);
  return made;
}

/** Whether a glyph has a filled form of its own. */
export function hasFilled(name: IconName): boolean {
  return isDrawn(name) && (DRAWN[name] as Glyph).solid !== undefined;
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

export function Icon({ name, size = 16, filled = false, className, style }: IconProps) {
  const classes = cx('ui-icon', className);
  if (!isDrawn(name)) {
    const Glyph = PACKAGE[name];
    return (
      <Glyph
        size={size}
        strokeWidth={size < 16 ? 24 / size : 1.5}
        aria-hidden="true"
        focusable={false}
        className={classes}
        style={style}
      />
    );
  }
  const drawn: Size = size === 14 || size === 12 ? size : 16;
  const { line, tone, ink } = pictureOf(name, drawn, filled);
  return (
    <svg
      width={size}
      height={size}
      viewBox={FRAME[drawn]}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={classes}
      style={style}
    >
      {tone !== '' && <path d={tone} fill="currentColor" fillOpacity={TONE} />}
      {ink !== '' && <path d={ink} fill="currentColor" fillRule="evenodd" />}
      {line !== '' && (
        <path
          d={line}
          stroke="currentColor"
          strokeWidth={LINE}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
