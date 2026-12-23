/**
 * The rules every visible word of the app follows, as checks: sentence case,
 * no trailing period on a single line, no identifier on screen, no shouting.
 * `src/shared/words-guard.test.ts` runs them over every strings table and
 * the settings schema. The rules themselves are in docs/words.md.
 */

import { PROPER_NAMES, PROPER_PAIRS } from './wording';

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
  // The two views of Code.
  'Chat',
  'Terminals',
  'Terminales',
  'Settings',
  'Configuración',
  'Appearance',
  'Apariencia',
  // A phone's own words: where its icons stand, its browser, and the press that puts one there.
  'Home',
  'Screen',
  'Safari',
  'Share',
  'Compartir',
  // Windows names its own things with a capital.
  'Explorer',
  'Explorador',
  'Start',
  'Inicio',
  // Tailscale's public way, by its own name.
  'Funnel',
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
  // What a failed update names to install: npm comes with it.
  'Node.js',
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
  // The platform's own name for its kit of tools.
  'SDK',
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
  'sub-agent',
  'sub-agents',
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
    // The second word of a two-word name: Expo Go.
    if (PROPER_PAIRS.some(([head, tail]) => head === previous && tail === word)) return;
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

/**
 * Spanish does not address a "tú": actions are infinitives and statements are impersonal
 * (docs/words.md, section 3). What gives a tú away without a dictionary: a command with its
 * pronoun attached ("Ejecútalo", "Reanúdala"), an imperative that is nothing else ("Detén",
 * "Haz"), and the pronouns themselves ("tu cuenta", "te espera"). Returns the word, or null.
 * A message the person sends to a tool is written the way a person writes it and is not
 * checked: the caller knows which those are.
 */
const TU_COMMAND =
  /(?<![\p{L}])\p{L}*[áéíóú]\p{L}*[ae](?:lo|la|los|las|le|les|me|te|nos|selo|sela)(?![\p{L}])/u;
const TU_IMPERATIVE = /(?:^|[.:;!?¿¡]\s*)(Detén|Haz|Pon|Ten|Ven|Sal|Di|Sé|Mantén)(?![\p{L}])/u;
const TU_PRONOUN = /(?<![\p{L}])(tú|tu|tus|te|ti|contigo|tuyo|tuya|tuyos|tuyas)(?![\p{L}])/iu;
/** Nouns that only look like a command with its pronoun. */
const NOT_COMMANDS: ReadonlySet<string> = new Set(['escándalo', 'pétalo', 'óvalo', 'intérvalo']);

export function addressesTu(text: string): string | null {
  const plain = stripSamples(text);
  const command = TU_COMMAND.exec(plain)?.[0];
  if (command !== undefined && !NOT_COMMANDS.has(command.toLowerCase())) return command;
  return TU_IMPERATIVE.exec(plain)?.[1] ?? TU_PRONOUN.exec(plain)?.[0] ?? null;
}

/**
 * Nothing is said twice: a row under a card (or a control inside a row) does not carry the
 * name it already stands under. True when `inner` holds every word of `outer`, in order, as
 * whole words: "Worktrees folder" under "Worktrees", "Browser for Code threads" under
 * "Code threads". One-letter and two-letter names say too little to count.
 */
export function repeatsName(inner: string, outer: string): boolean {
  const words = (text: string): string[] =>
    tokens(stripSamples(text))
      .map((token) => bare(token).toLowerCase())
      .filter((token) => token !== '');
  const outerWords = words(outer);
  if (outerWords.join('').length < 3) return false;
  const innerWords = words(inner);
  for (let start = 0; start + outerWords.length <= innerWords.length; start++) {
    if (outerWords.every((word, index) => innerWords[start + index] === word)) return true;
  }
  return false;
}

/**
 * Three dots at the end of a line mean one thing: something is still working ("Creating
 * worktree…", "Buscando herramientas…"). A command that asks for more before it acts does not
 * take them: what it opens says the rest. Without a dictionary, what tells the two apart is
 * the first word: a line that is still working starts with what is being done, a gerund in
 * both languages ("Looking", "Leyendo"). Returns that first word when a line that ends in
 * three dots starts with anything else, and null otherwise.
 */
const STILL_WORKING = /^\p{L}+(?:ing|ando|iendo|yendo)$/iu;

export function dotsOnACommand(text: string): string | null {
  const plain = stripSamples(text).trim();
  if (!/(?:…|\.\.\.)$/u.test(plain)) return null;
  const first = bare(tokens(plain)[0] ?? '');
  return STILL_WORKING.test(first) ? null : first;
}
