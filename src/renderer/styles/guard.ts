/**
 * The rules of the design guard (`pnpm lint` runs `scripts/design-guard.ts`):
 * outside `src/renderer/styles/` (and the phone page's `src/pocket/styles/`) nothing writes a color, a corner radius or a
 * duration by hand. Those come from tokens, so a mode, a contrast step or
 * reduced motion reaches every screen. And outside the kit nothing draws a
 * find field of its own (`guardFields`).
 *
 * A line that has to break a rule says why, on the same line or the one above:
 * `design-guard: allow <reason>`.
 */
export interface GuardFinding {
  readonly line: number;
  readonly rule: 'color' | 'radius' | 'duration' | 'field';
  readonly text: string;
  readonly hint: string;
}

interface Rule {
  readonly rule: GuardFinding['rule'];
  readonly pattern: RegExp;
  readonly hint: string;
}

const COLOR_HINT = 'use a color token (bg-surface, text-ink-3, var(--line) …)';
const RADIUS_HINT = 'use a radius token (rounded-md, smooth-xl, var(--r-lg) …)';
const DURATION_HINT = 'use a motion token (duration-2, var(--dur-open), MOTION.* …)';

const RULES: readonly Rule[] = [
  // #rgb, #rgba, #rrggbb, #rrggbbaa — as a value, not a route or an anchor.
  {
    rule: 'color',
    pattern: /(?<![\w&/])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i,
    hint: COLOR_HINT,
  },
  {
    rule: 'color',
    pattern: /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/i,
    hint: COLOR_HINT,
  },
  // Tailwind arbitrary radius, or a radius written as a number or a length.
  { rule: 'radius', pattern: /\brounded(?:-[a-z]{1,2})?-\[/, hint: RADIUS_HINT },
  {
    rule: 'radius',
    pattern: /\bborder(?:-[a-z-]+)?-?radius['"]?\s*:\s*['"`]?\s*\d/i,
    hint: RADIUS_HINT,
  },
  // Tailwind bare or arbitrary durations (duration-0 … duration-4 are tokens), CSS and
  // inline-style times, animation options.
  {
    rule: 'duration',
    pattern: /\b(?:duration-(?:[5-9]|\d{2,}|\[)|delay-(?:\d|\[))/,
    hint: DURATION_HINT,
  },
  {
    rule: 'duration',
    pattern:
      /\b(?:transition|animation)(?:-?(?:duration|delay))?['"]?\s*:\s*[^;\n]*?(?<![\w.-])\d*\.?\d+m?s\b/i,
    hint: DURATION_HINT,
  },
  { rule: 'duration', pattern: /\b(?:duration|delay)\s*:\s*\d/, hint: DURATION_HINT },
];

const ALLOW = 'design-guard: allow';

/** Every broken rule in one file's text, in line order. */
export function guardText(text: string): GuardFinding[] {
  const findings: GuardFinding[] = [];
  const lines = text.split('\n');
  lines.forEach((raw, index) => {
    if (raw.includes(ALLOW) || (index > 0 && lines[index - 1]?.includes(ALLOW))) return;
    for (const { rule, pattern, hint } of RULES) {
      if (!pattern.test(raw)) continue;
      findings.push({ line: index + 1, rule, text: raw.trim().slice(0, 120), hint });
      break;
    }
  });
  return findings;
}

const FIELD_HINT = 'use SearchField: one capsule, one height, one glyph inset for every find field';

/** The opening tags of `<Name …>` in a file, each with the line it starts on. */
function openingTags(text: string, name: string): { line: number; tag: string }[] {
  const tags: { line: number; tag: string }[] = [];
  const open = `<${name}`;
  let at = text.indexOf(open);
  while (at >= 0) {
    const after = text[at + open.length] ?? '';
    if (!/\s/.test(after)) {
      at = text.indexOf(open, at + open.length);
      continue;
    }
    let depth = 0;
    let end = at;
    for (; end < text.length; end++) {
      const char = text[end];
      if (char === '{') depth++;
      else if (char === '}') depth--;
      else if (char === '>' && depth === 0 && text[end - 1] !== '=') break;
    }
    tags.push({ line: text.slice(0, at).split('\n').length, tag: text.slice(at, end + 1) });
    at = text.indexOf(open, end);
  }
  return tags;
}

/**
 * A field that searches, finds or filters is the kit's `SearchField`. An `Input` that takes
 * the search glyph or the search type by hand has to be the same drawing (both of them, at
 * 28 px); anything else is a second style of find field.
 */
export function guardFields(text: string): GuardFinding[] {
  const findings: GuardFinding[] = [];
  for (const { line, tag } of openingTags(text, 'Input')) {
    const glyph = /\bicon="search"/.test(tag);
    const type = /\btype="search"/.test(tag);
    if (!glyph && !type) continue;
    if (glyph && type && /\bsize=\{28\}/.test(tag)) continue;
    if (tag.includes(ALLOW)) continue;
    const shown = tag.replace(/\s+/g, ' ').slice(0, 120);
    findings.push({ line, rule: 'field', text: shown, hint: FIELD_HINT });
  }
  return findings;
}

/** Which files the guard reads: code and styles of the window and of the phone's page that are not the token source. */
export function isGuarded(path: string): boolean {
  const file = path.split(String.fromCharCode(92)).join('/');
  if (!/src\/(?:renderer|pocket)\//.test(file)) return false;
  if (/src\/(?:renderer|pocket)\/styles\//.test(file)) return false;
  // The page's connection and its stand-in computer draw nothing.
  if (/src\/pocket\/(?:connection|dev)\//.test(file)) return false;
  if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) return false;
  return /\.(?:tsx?|css|html)$/.test(file);
}
