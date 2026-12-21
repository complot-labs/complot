/**
 * Reads `tokens.css` the way the browser would, far enough to say how well
 * each ink level reads on each surface: it resolves `var()`, `color-mix()` and
 * the small math (`calc`, `min`, `max`, `clamp`) for one mode, one accent and
 * one contrast step, and gives the contrast ratio of a text token on a
 * surface (WCAG 2). No DOM: the stylesheet is plain text here, so the ratios
 * are unit-tested (`src/shared/token-contrast.test.ts`) and printed for review
 * (`scripts/contrast-table.ts`).
 */

export type ThemeName = 'dark' | 'light';

export const ACCENT_PRESETS = [
  'mono',
  'blue',
  'violet',
  'green',
  'amber',
  'coral',
  'rose',
  'teal',
] as const;
export type AccentName = (typeof ACCENT_PRESETS)[number];

export const CONTRAST_STEPS = [-2, -1, 0, 1, 2] as const;

/** A color as straight (not premultiplied) sRGB, channels 0 – 255, alpha 0 – 1. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

interface Rule {
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
}

function parseRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  // Top-level rules and the ones inside one level of at-rule (`@media`, `@supports`) alike.
  const pattern = /([^{}@;]+)\{([^{}]*)\}/g;
  for (const match of text.matchAll(pattern)) {
    const selector = (match[1] ?? '').trim().replace(/\s+/g, ' ');
    const declarations = new Map<string, string>();
    for (const part of (match[2] ?? '').split(';')) {
      const colon = part.indexOf(':');
      if (colon < 0) continue;
      const name = part.slice(0, colon).trim();
      if (!name.startsWith('--')) continue;
      declarations.set(
        name,
        part
          .slice(colon + 1)
          .trim()
          .replace(/\s+/g, ' '),
      );
    }
    if (declarations.size > 0) rules.push({ selector, declarations });
  }
  return rules;
}

/**
 * The custom properties in force on `<html>` for a mode: plain `:root` first,
 * then the rules that need the mode's attributes (they are more specific, so
 * they win wherever they stand in the file).
 */
export function tokensFor(
  css: string,
  theme: ThemeName,
  accent: AccentName,
  contrastStep: number,
): ReadonlyMap<string, string> {
  const base = new Map<string, string>();
  const specific = new Map<string, string>();
  const applies = (selector: string): 'base' | 'specific' | null => {
    if (selector === ':root') return 'base';
    if (selector === `:root[data-theme="${theme}"]`) return 'specific';
    if (selector === `:root[data-accent="${accent}"]`) return 'specific';
    if (selector === ':root[data-accent]:not([data-accent="mono"])' && accent !== 'mono') {
      return 'specific';
    }
    return null;
  };
  for (const rule of parseRules(css)) {
    for (const selector of rule.selector.split(',').map((entry) => entry.trim())) {
      const kind = applies(selector);
      if (kind === null) continue;
      const target = kind === 'base' ? base : specific;
      for (const [name, value] of rule.declarations) target.set(name, value);
    }
  }
  const tokens = new Map([...base, ...specific]);
  // The theme runtime writes the knob on <html>: 1.12 to the power of the step.
  tokens.set('--contrast-k', String(1.12 ** contrastStep));
  return tokens;
}

// --------------------------------------------------------------- evaluation

function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

function substitute(value: string, tokens: ReadonlyMap<string, string>, depth = 0): string {
  if (depth > 40) throw new Error(`var() nesting too deep in "${value}"`);
  let out = value;
  for (;;) {
    const at = out.indexOf('var(');
    if (at < 0) return out;
    let level = 0;
    let end = -1;
    for (let index = at + 3; index < out.length; index += 1) {
      if (out[index] === '(') level += 1;
      else if (out[index] === ')') {
        level -= 1;
        if (level === 0) {
          end = index;
          break;
        }
      }
    }
    if (end < 0) throw new Error(`Unclosed var() in "${value}"`);
    const [name = '', ...fallback] = splitTop(out.slice(at + 4, end), ',');
    const found = tokens.get(name);
    const replacement = found ?? (fallback.length > 0 ? fallback.join(', ') : undefined);
    if (replacement === undefined) throw new Error(`Unknown token ${name}`);
    out = out.slice(0, at) + substitute(replacement, tokens, depth + 1) + out.slice(end + 1);
  }
}

/** A number or a percentage with `calc`, `min`, `max`, `clamp`, `+ - * /` and parentheses. */
export function evaluateMath(expression: string): number {
  const source = expression.replace(/\s+/g, '');
  let at = 0;
  const peek = (): string => source[at] ?? '';
  const primary = (): number => {
    const call = /^(calc|min|max|clamp)\(/.exec(source.slice(at));
    if (call) {
      at += call[0].length;
      const args: number[] = [sum()];
      while (peek() === ',') {
        at += 1;
        args.push(sum());
      }
      if (peek() !== ')') throw new Error(`Expected ) in "${expression}"`);
      at += 1;
      const [first = 0, second = 0, third = 0] = args;
      if (call[1] === 'min') return Math.min(...args);
      if (call[1] === 'max') return Math.max(...args);
      if (call[1] === 'clamp') return Math.min(Math.max(second, first), third);
      return first;
    }
    if (peek() === '(') {
      at += 1;
      const inner = sum();
      if (peek() !== ')') throw new Error(`Expected ) in "${expression}"`);
      at += 1;
      return inner;
    }
    const number = /^-?\d*\.?\d+%?/.exec(source.slice(at));
    if (!number) throw new Error(`Cannot read "${expression}" at ${at}`);
    at += number[0].length;
    return Number.parseFloat(number[0]);
  };
  const product = (): number => {
    let value = primary();
    while (peek() === '*' || peek() === '/') {
      const operator = peek();
      at += 1;
      const next = primary();
      value = operator === '*' ? value * next : value / next;
    }
    return value;
  };
  function sum(): number {
    let value = product();
    while (peek() === '+' || (peek() === '-' && at > 0)) {
      const operator = peek();
      at += 1;
      const next = product();
      value = operator === '+' ? value + next : value - next;
    }
    return value;
  }
  const result = sum();
  if (at !== source.length) throw new Error(`Cannot read "${expression}" at ${at}`);
  return result;
}

const NAMED: Readonly<Record<string, Rgba>> = {
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
};

function parseHex(hex: string): Rgba {
  const digits = hex.slice(1);
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
  const channel = (offset: number): number => Number.parseInt(full.slice(offset, offset + 2), 16);
  return {
    r: channel(0),
    g: channel(2),
    b: channel(4),
    a: full.length === 8 ? channel(6) / 255 : 1,
  };
}

/** `color-mix(in srgb, a p, b q)` as the specification mixes: premultiplied, percentages normalized. */
function mix(first: Rgba, firstShare: number | null, second: Rgba, secondShare: number | null) {
  let p1 = firstShare;
  let p2 = secondShare;
  if (p1 === null && p2 === null) {
    p1 = 50;
    p2 = 50;
  } else if (p1 === null) p1 = 100 - (p2 as number);
  else if (p2 === null) p2 = 100 - p1;
  const one = p1 as number;
  const two = p2 as number;
  if (one < 0 || two < 0 || one > 100 || two > 100) {
    throw new Error(`color-mix() share out of range: ${one}% and ${two}%`);
  }
  const total = one + two;
  if (total === 0) throw new Error('color-mix() shares add up to zero');
  const w1 = one / total;
  const w2 = two / total;
  const scale = total < 100 ? total / 100 : 1;
  const alpha = first.a * w1 + second.a * w2;
  const blend = (x: number, y: number): number =>
    alpha === 0 ? 0 : (x * first.a * w1 + y * second.a * w2) / alpha;
  return {
    r: blend(first.r, second.r),
    g: blend(first.g, second.g),
    b: blend(first.b, second.b),
    a: alpha * scale,
  };
}

function colorWithShare(text: string): { color: Rgba; share: number | null } {
  // The share is the last top-level word when it is a percentage or a math function.
  const trimmed = text.trim();
  let depth = 0;
  let cut = -1;
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ' ' && depth === 0) cut = index;
  }
  if (cut >= 0) {
    const tail = trimmed.slice(cut + 1);
    if (/%$|^(calc|min|max|clamp)\(/.test(tail)) {
      return { color: parseColor(trimmed.slice(0, cut)), share: evaluateMath(tail) };
    }
  }
  return { color: parseColor(trimmed), share: null };
}

/**
 * `oklch(L C H)` in sRGB, channels 0 – 255 (CSS Color 4's matrices). Not clipped: a color
 * outside the sRGB gamut has a channel under 0 or over 255, so a test can tell.
 */
export function oklchToRgba(lightness: number, chroma: number, hue: number, alpha = 1): Rgba {
  const angle = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const encode = (linear: number): number =>
    255 *
    (Math.abs(linear) <= 0.0031308
      ? 12.92 * linear
      : Math.sign(linear) * (1.055 * Math.abs(linear) ** (1 / 2.4) - 0.055));
  return {
    r: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  };
}

/** A color value with every `var()` already substituted. */
export function parseColor(value: string): Rgba {
  const text = value.trim();
  const named = NAMED[text];
  if (named !== undefined) return named;
  if (text.startsWith('#')) return parseHex(text);
  const oklch = /^oklch\(([^)]+)\)$/.exec(text);
  if (oklch) {
    const [channels = '', alpha] = (oklch[1] ?? '').split('/');
    const [l = '0', c = '0', h = '0'] = channels.trim().split(/\s+/);
    const lightness = l.endsWith('%') ? Number.parseFloat(l) / 100 : Number.parseFloat(l);
    return oklchToRgba(
      lightness,
      Number.parseFloat(c),
      Number.parseFloat(h),
      alpha === undefined ? 1 : Number.parseFloat(alpha),
    );
  }
  if (text.startsWith('color-mix(')) {
    const [space = '', first = '', second = ''] = splitTop(text.slice(10, -1), ',');
    if (space !== 'in srgb') throw new Error(`Only "in srgb" is read: ${text}`);
    const one = colorWithShare(first);
    const two = colorWithShare(second);
    return mix(one.color, one.share, two.color, two.share);
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  if (rgb) {
    const [channels = '', alpha] = (rgb[1] ?? '').split('/');
    const [r = 0, g = 0, b = 0] = channels
      .trim()
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part));
    return { r, g, b, a: alpha === undefined ? 1 : Number.parseFloat(alpha) };
  }
  throw new Error(`Cannot read the color "${value}"`);
}

/** The color a token resolves to. */
export function tokenColor(tokens: ReadonlyMap<string, string>, name: string): Rgba {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Unknown token ${name}`);
  return parseColor(substitute(value, tokens));
}

/** A translucent color laid over an opaque one. */
export function over(top: Rgba, under: Rgba): Rgba {
  return {
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  };
}

export function luminanceOf(color: Rgba): number {
  const channel = (value: number): number => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

/** WCAG 2 contrast of a text color on a background, both opaque. */
export function ratio(text: Rgba, background: Rgba): number {
  const [high, low] = [luminanceOf(text), luminanceOf(background)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (high + 0.05) / (low + 0.05);
}

export function hexOf(color: Rgba): string {
  const part = (value: number): string => Math.round(value).toString(16).padStart(2, '0');
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

// ------------------------------------------------------------------ surfaces

/** The four opaque layers text sits on. */
export const BASES = ['window', 'surface', 'raised', 'inset'] as const;
export type BaseName = (typeof BASES)[number];

const BASE_TOKEN: Readonly<Record<BaseName, string>> = {
  window: '--bg-window',
  surface: '--bg-surface',
  raised: '--bg-raised',
  inset: '--bg-inset',
};

export interface Surface {
  /** `surface`, `raised + hover`, `window + selected`… */
  readonly name: string;
  readonly color: Rgba;
}

/**
 * Every background text is read on: the four layers, and each layer under the
 * hover fill and under the selected fill (a row keeps its secondary text while
 * it is hovered or selected). Wells take no fill.
 */
export function surfaces(tokens: ReadonlyMap<string, string>): Surface[] {
  const list: Surface[] = [];
  for (const base of BASES) {
    const color = tokenColor(tokens, BASE_TOKEN[base]);
    list.push({ name: base, color });
    if (base === 'inset') continue;
    list.push({ name: `${base} + hover`, color: over(tokenColor(tokens, '--fill-1'), color) });
    list.push({ name: `${base} + selected`, color: over(tokenColor(tokens, '--fill-2'), color) });
  }
  return list;
}

/** The layers alone, without the fills. */
export function baseSurfaces(tokens: ReadonlyMap<string, string>): Surface[] {
  return BASES.map((base) => ({ name: base, color: tokenColor(tokens, BASE_TOKEN[base]) }));
}

export interface Measurement {
  readonly ink: string;
  readonly surface: string;
  readonly ratio: number;
  readonly inkHex: string;
  readonly surfaceHex: string;
}

/** One ink token on each of the given surfaces. A translucent ink is laid over the surface first. */
export function measure(
  tokens: ReadonlyMap<string, string>,
  ink: string,
  on: readonly Surface[],
): Measurement[] {
  const color = tokenColor(tokens, ink);
  return on.map((surface) => {
    const solid = color.a < 1 ? over(color, surface.color) : color;
    return {
      ink,
      surface: surface.name,
      ratio: ratio(solid, surface.color),
      inkHex: hexOf(solid),
      surfaceHex: hexOf(surface.color),
    };
  });
}

/** The lowest ratio of an ink over a set of surfaces. */
export function worst(measurements: readonly Measurement[]): Measurement {
  const first = measurements[0];
  if (first === undefined) throw new Error('Nothing was measured');
  return measurements.reduce((low, entry) => (entry.ratio < low.ratio ? entry : low), first);
}

// --------------------------------------------------------------------- glass

/**
 * The weights of the glass material (docs/design.md §2.6), and the frosted sidebar of the
 * translucent window (§7.2), which is the same material tinted with the window color.
 */
export const GLASS_WEIGHTS = ['regular', 'thick', 'dialog', 'bar', 'frost'] as const;
export type GlassWeight = (typeof GLASS_WEIGHTS)[number];

const GLASS_BODY: Readonly<
  Record<GlassWeight, { readonly layer: string; readonly tint: string; readonly sheen: boolean }>
> = {
  regular: { layer: '--bg-raised', tint: '--glass-tint', sheen: true },
  thick: { layer: '--bg-raised', tint: '--glass-tint-thick', sheen: true },
  dialog: { layer: '--bg-raised', tint: '--glass-tint-dialog', sheen: true },
  bar: { layer: '--bg-surface', tint: '--glass-tint-bar', sheen: false },
  frost: { layer: '--bg-window-solid', tint: '--frost-tint', sheen: true },
};

export const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
export const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** How much of a glass body is its own layer, 0 to 1; the rest is whatever is behind it. */
export function glassTint(tokens: ReadonlyMap<string, string>, weight: GlassWeight): number {
  const value = tokens.get(GLASS_BODY[weight].tint);
  const share = Number.parseFloat(value ?? '');
  if (!Number.isFinite(share)) throw new Error(`No tint for the ${weight} glass`);
  return share / 100;
}

/**
 * The backdrop as the glass filter hands it to the body. The blur and the
 * saturation move no extreme (white stays white, black stays black); the clamp
 * that ends the filter does, and it is what keeps a harsh picture from taking
 * the text: `brightness()` and `contrast()` as CSS applies them, on sRGB values.
 */
export function clampBackdrop(tokens: ReadonlyMap<string, string>, backdrop: Rgba): Rgba {
  const value = tokens.get('--glass-clamp');
  if (value === undefined) return backdrop;
  let { r, g, b } = backdrop;
  for (const piece of substitute(value, tokens).split(')')) {
    const [name, amount] = piece.trim().split('(');
    if (name === undefined || name === '') continue;
    const by = Number.parseFloat(amount ?? '');
    if (!Number.isFinite(by)) throw new Error(`Cannot read the glass clamp "${value}"`);
    if (name !== 'brightness' && name !== 'contrast') {
      throw new Error(`The glass clamp uses "${name}", which is not modelled`);
    }
    const step = (channel: number): number =>
      Math.min(
        255,
        Math.max(0, name === 'brightness' ? channel * by : (channel - 127.5) * by + 127.5),
      );
    r = step(r);
    g = step(g);
    b = step(b);
  }
  return { r, g, b, a: backdrop.a };
}

/**
 * What text is read on when a glass surface floats over `backdrop`, with the
 * material on: the tinted body, the body under the sheen of its top edge, and
 * the body under the hover and the selected fill. The backdrop reaches the body
 * through the filter's clamp; white and black, clamped, bound every picture and
 * every page.
 */
export function glassSurfaces(
  tokens: ReadonlyMap<string, string>,
  weight: GlassWeight,
  backdrop: Rgba,
): Surface[] {
  const { layer, sheen } = GLASS_BODY[weight];
  const body = over(
    { ...tokenColor(tokens, layer), a: glassTint(tokens, weight) },
    clampBackdrop(tokens, backdrop),
  );
  const list: Surface[] = [{ name: weight, color: body }];
  if (sheen) {
    const top = tokens.get('--glass-sheen-top');
    if (top === undefined) throw new Error('Unknown token --glass-sheen-top');
    list.push({
      name: `${weight} + sheen`,
      color: over(parseColor(substitute(top, tokens)), body),
    });
  }
  list.push({ name: `${weight} + hover`, color: over(tokenColor(tokens, '--fill-1'), body) });
  list.push({ name: `${weight} + selected`, color: over(tokenColor(tokens, '--fill-2'), body) });
  return list;
}

/** The backdrop that takes the most from the mode's text: light behind dark glass, dark behind light. */
export function harshestBackdrop(theme: ThemeName): Rgba {
  return theme === 'dark' ? WHITE : BLACK;
}

/**
 * The share of its own layer a glass body needs for `ink` to keep `floor`
 * over the harshest backdrop, on the body alone: the tint that would hold it.
 */
export function tintToHold(
  tokens: ReadonlyMap<string, string>,
  theme: ThemeName,
  weight: GlassWeight,
  ink: string,
  floor: number,
): number {
  const layer = tokenColor(tokens, GLASS_BODY[weight].layer);
  const color = tokenColor(tokens, ink);
  const backdrop = clampBackdrop(tokens, harshestBackdrop(theme));
  for (let percent = 0; percent <= 100; percent += 1) {
    const body = over({ ...layer, a: percent / 100 }, backdrop);
    if (ratio(color.a < 1 ? over(color, body) : color, body) >= floor) return percent / 100;
  }
  return Number.NaN;
}
