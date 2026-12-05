/**
 * The rules every visible word of the app follows, as checks: sentence case,
 * no trailing period on a single line, no identifier on screen, no shouting.
 * `src/shared/words-guard.test.ts` runs them over every strings table and
 * the settings schema. The rules themselves are in docs/words.md.
 */

import { PROPER_NAMES } from './wording';

export type WordRule =
  | 'lowercase-start'
  | 'trailing-period'
  | 'missing-period'
  | 'all-caps'
  | 'identifier'
  | 'title-case'
  | 'empty';

export interface WordFinding {
  readonly rule: WordRule;
  /** The word or the token that broke the rule. */
  readonly at: string;
}

/**
 * Capitalized words a label may hold after its first: the proper names of
 * `wording.ts`, the app's own places and things it names as names, and the
 * words that are capitalized in Spanish too.
 */
export const CAPITALIZED: ReadonlySet<string> = new Set([
  ...PROPER_NAMES,
  // The app's sections and pages, named as places ("Show Code", "Connect one in Settings").
  'Agents',
  'Agentes',
  'Code',
  'Código',
  'Settings',
  'Configuración',
  'Appearance',
  'Apariencia',
  // Windows names its own things with a capital.
  'Explorer',
  'Explorador',
  'Start',
  // Words that take a capital wherever they stand.
  'I',
  'Wi-Fi',
  // Tool vocabulary quoted inside a sentence.
  'Auto',
  'Auto-review',
  // Key and button names.
  'Backspace',
  'Delete',
  'Down',
  'Left',
  'Right',
  'Space',
  'Up',
  'Win',
  // File formats and units written as names.
  'JPEG',
  'PNG',
]);

/** Words written in capitals on purpose: acronyms, formats, units, key names. */
export const ACRONYMS_ALLOWED: ReadonlySet<string> = new Set([
  'AI',
  'API',
  'CLI',
  'CPU',
  'CSS',
  'CSV',
  'GB',
  'GIF',
  'GPU',
  // Git's own name for where a checkout stands.
  'HEAD',
  'HTML',
  'HTTP',
  'HTTPS',
  'IA',
  'ID',
  'JPEG',
  'JSON',
  'KB',
  'MB',
  'MCP',
  'NAME',
  'OK',
  'OS',
  'PC',
  'PDF',
  'PNG',
  'PR',
  'RAM',
  'SSH',
  'UI',
  'URL',
  'USB',
]);

/** Hyphenated words that are words, not identifiers. */
export const HYPHENATED: ReadonlySet<string> = new Set([
  'built-in',
  'check-in',
  'fine-grained',
  'follow-up',
  'hand-off',
  'in-app',
  'one-shot',
  'one-time',
  'open-source',
  'opt-in',
  'read-only',
  'real-time',
  'run-time',
  'side-by-side',
  'sign-in',
  'sign-ins',
  'sign-out',
  'system-wide',
  'tool-less',
  'up-to-date',
  'word-level',
  'e-mail',
]);

/** What `{value}`-style samples may look like inside a checked text: ignored by every rule. */
const SAMPLE = /^⟦[^⟧]*⟧$/u;

/** The marker the guard wraps around a sample argument, so a rule can skip it. */
export function sample(text: string): string {
  return `⟦${text}⟧`;
}

function stripSamples(text: string): string {
  return text.replace(/⟦[^⟧]*⟧/gu, 'X');
}

function tokens(text: string): string[] {
  return text.split(/\s+/).filter((token) => token !== '');
}

/** A token without the punctuation around it. */
function bare(token: string): string {
  return token.replace(/^[^\p{L}\p{N}/@#$-]+|[^\p{L}\p{N}%]+$/gu, '');
}

function firstLetter(text: string): string | null {
  const match = /[\p{L}\p{N}]/u.exec(text);
  return match ? match[0] : null;
}

/** A token that is something to type or a place, not a word of the sentence. */
function isLiteral(token: string): boolean {
  return (
    SAMPLE.test(token) ||
    token.includes('://') ||
    token.includes('\\') ||
    /^[/~.@#$]/.test(token) ||
    token.startsWith('--') ||
    /^[\w.-]+\.[a-z0-9]{1,5}$/i.test(token) ||
    /=/.test(token)
  );
}

const SNAKE = /^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+$/u;
const CAMEL = /^\p{Ll}+(?:\p{Lu}\p{Ll}+)+$/u;
const KEBAB = /^\p{Ll}+(?:-\p{Ll}+)+$/u;

function isSentenceEnd(token: string): boolean {
  return /[.!?:…]["'”»)]?$/u.test(token);
}

export interface CheckOptions {
  /** A piece that is only ever drawn after other words ("in 5 min"): it may start in lowercase. */
  readonly fragment?: boolean;
  /** Hyphenated words that are plain words in this language, added to the shared list. */
  readonly hyphenated?: ReadonlySet<string>;
}

/**
 * Checks one visible text. Samples (see `sample`) stand for values filled in
 * at run time and are skipped: what a tool or a person named is theirs.
 */
export function checkWords(text: string, options: CheckOptions = {}): WordFinding[] {
  const findings: WordFinding[] = [];
  if (text.trim() === '') return [{ rule: 'empty', at: '' }];
  const visible = stripSamples(text).trim();

  // 1. Sentence case starts with a capital (or a digit, a symbol, a sample).
  const startsWithSample = /^[^\p{L}\p{N}]*⟦/u.test(text.trim());
  const first = firstLetter(visible);
  if (!options.fragment && !startsWithSample && first !== null && /\p{Ll}/u.test(first)) {
    findings.push({ rule: 'lowercase-start', at: tokens(visible)[0] ?? '' });
  }

  // 2. One sentence takes no final period. Two or more keep theirs.
  if (/[^.]\.$/.test(visible)) {
    const body = visible.slice(0, -1);
    const sentences = /[.!?…]["'”»)]?\s+\S/u.test(body);
    const abbreviation = /\b(?:p|a)\. ?m\.$|\betc\.$/i.test(visible);
    if (!sentences && !abbreviation) findings.push({ rule: 'trailing-period', at: '.' });
  } else if (
    /[\p{L}\p{N}"'”»)]$/u.test(visible) &&
    /[\p{Ll}\p{N}"'”»)][.!?]["'”»)]?\s+[¿¡]?\p{Lu}/u.test(visible)
  ) {
    // Two sentences keep both periods: the last one too.
    findings.push({ rule: 'missing-period', at: tokens(visible).at(-1) ?? '' });
  }

  const list = tokens(text.trim());
  list.forEach((token, index) => {
    if (isLiteral(token)) return;
    const word = bare(stripSamples(token));
    if (word === '' || SAMPLE.test(token)) return;
    // Samples joined by punctuation alone ("3/5") are values, not words.
    if (!/\p{L}/u.test(token.replace(/⟦[^⟧]*⟧/gu, ''))) return;
    const letters = word.replace(/[^\p{L}]/gu, '');

    // 3. No shouting: capitals are for acronyms.
    if (
      letters.length >= 2 &&
      letters === letters.toUpperCase() &&
      letters !== letters.toLowerCase() &&
      !/\d/.test(word) &&
      !word.split(/[-/+]/).every((part) => part === '' || ACRONYMS_ALLOWED.has(part))
    ) {
      findings.push({ rule: 'all-caps', at: word });
      return;
    }

    // 4. No identifier on screen.
    const lower = word.toLowerCase();
    if (SNAKE.test(word) || CAMEL.test(word)) {
      findings.push({ rule: 'identifier', at: word });
      return;
    }
    if (KEBAB.test(word) && !HYPHENATED.has(lower) && !options.hyphenated?.has(lower)) {
      findings.push({ rule: 'identifier', at: word });
      return;
    }

    // 5. Sentence case: after the first word, only names take a capital.
    if (index === 0) return;
    const previous = list[index - 1] ?? '';
    if (isSentenceEnd(previous) || /^[·•—–|/(«“"']$/u.test(previous)) return;
    if (/^["'“«(¿¡]/u.test(token)) return;
    if (!/^\p{Lu}\p{Ll}/u.test(word)) return;
    if (CAPITALIZED.has(word) || CAPITALIZED.has(word.replace(/[’']s$/u, ''))) return;
    // A proper name that leads a compound: Windows-protected.
    if (word.includes('-') && CAPITALIZED.has(word.split('-')[0] ?? '')) return;
    // A chord of keys: Ctrl+Shift+P.
    if (
      word.includes('+') &&
      word.split('+').every((key) => key.length <= 1 || CAPITALIZED.has(key))
    ) {
      return;
    }
    // A name with a capital inside it, or with a digit, is a proper name.
    if (/\p{Ll}\p{Lu}/u.test(word) || /\d/.test(word)) return;
    findings.push({ rule: 'title-case', at: word });
  });

  return findings;
}

/** How many words a label has: a name is short. */
export function wordCount(text: string): number {
  return tokens(stripSamples(text)).length;
}
