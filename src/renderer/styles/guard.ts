/**
 * The rules of the design guard (`pnpm lint` runs `scripts/design-guard.ts`):
 * outside `src/renderer/styles/` nothing writes a color, a corner radius or a
 * duration by hand. Those come from tokens, so a mode, a contrast step or
 * reduced motion reaches every screen.
 *
 * A line that has to break a rule says why, on the same line or the one above:
 * `design-guard: allow <reason>`.
 */
export interface GuardFinding {
  readonly line: number;
  readonly rule: 'color' | 'radius' | 'duration';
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

/** Which files the guard reads: renderer code and styles that are not the token source. */
export function isGuarded(path: string): boolean {
  const file = path.split(String.fromCharCode(92)).join('/');
  if (!file.includes('src/renderer/')) return false;
  if (file.includes('src/renderer/styles/')) return false;
  if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) return false;
  return /\.(?:tsx?|css|html)$/.test(file);
}
