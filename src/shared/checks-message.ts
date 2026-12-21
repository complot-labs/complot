import { defineStrings, LANGUAGES } from './i18n';

/**
 * The message that hands a turn's failed checks to the thread's agent, written by the host and
 * read back by the thread, which draws it as a card instead of its text. The tool gets the text
 * as it is: plain words, each failed command, its output in a fenced block.
 *
 * The words below are the one source of the format: the reader matches them in every language,
 * so a message written in Spanish is read with the app in English. A message of an older build
 * does not match and is drawn as the text it is.
 */
export const checksMessageStrings = defineStrings({
  en: {
    intro: (count: number) =>
      count === 1
        ? 'A check of the project fails after the last changes. Fix it without running it again: the app runs it when your turn ends.'
        : `${count} checks of the project fail after the last changes. Fix them without running them again: the app runs them when your turn ends.`,
    failed: (name: string, command: string, code: number | null) =>
      code === null
        ? `${name}: \`${command}\` failed:`
        : `${name}: \`${command}\` failed (exit code ${code}):`,
    slow: (name: string, command: string, minutes: number) =>
      `${name}: \`${command}\` did not finish in ${minutes} min and was stopped. What it printed:`,
    noOutput: 'It printed nothing',
    moreLines: (count: number) => (count === 1 ? '… 1 more line' : `… ${count} more lines`),
  },
  es: {
    intro: (count: number) =>
      count === 1
        ? 'Una verificación del proyecto falla después de los últimos cambios. Hay que corregirla sin volver a ejecutarla: la app la ejecuta al terminar el turno.'
        : `${count} verificaciones del proyecto fallan después de los últimos cambios. Hay que corregirlas sin volver a ejecutarlas: la app las ejecuta al terminar el turno.`,
    failed: (name: string, command: string, code: number | null) =>
      code === null
        ? `${name}: \`${command}\` falló:`
        : `${name}: \`${command}\` falló (código de salida ${code}):`,
    slow: (name: string, command: string, minutes: number) =>
      `${name}: \`${command}\` no terminó en ${minutes} min y se detuvo. Lo que mostró:`,
    noOutput: 'No mostró nada',
    moreLines: (count: number) => (count === 1 ? '… 1 línea más' : `… ${count} líneas más`),
  },
});

export type ChecksMessageWords = (typeof checksMessageStrings)['en'];

/** One failed check as the message carries it. */
export interface MessageCheck {
  /** The check's own name (a script's name). */
  readonly name: string;
  readonly command: string;
  /** Null for a check stopped at its time limit, or one that ended without a code. */
  readonly exitCode: number | null;
  /** Set for a check stopped at its time limit: the limit, in minutes. */
  readonly slowMinutes: number | null;
  /** What it printed, as plain lines (already cut to the message's share). */
  readonly output: string;
}

/** A fence longer than any run of backticks in the body, so the body can never close it. */
export function fenceFor(body: string): string {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** A check's line above its output. */
export function checkHead(check: MessageCheck, words: ChecksMessageWords): string {
  return check.slowMinutes !== null
    ? words.slow(check.name, check.command, check.slowMinutes)
    : words.failed(check.name, check.command, check.exitCode);
}

/** The message for these failures (at least one). */
export function writeChecksMessage(
  checks: readonly MessageCheck[],
  words: ChecksMessageWords,
): string {
  const parts = [words.intro(checks.length)];
  for (const check of checks) {
    const body = check.output === '' ? words.noOutput : check.output;
    const fence = fenceFor(body);
    parts.push(`${checkHead(check, words)}\n${fence}\n${body}\n${fence}`);
  }
  return parts.join('\n\n');
}

// ------------------------------------------------------------------ reading

/** Stand-ins handed to the words to learn their shape; nothing a message holds looks like them. */
const NAME = '\u0001name\u0001';
const COMMAND = '\u0001command\u0001';
const NUMBER = 987_654_321;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern for what `write` gives, its stand-ins captured in the order they appear. */
function shape(written: string): { pattern: RegExp; order: ('name' | 'command' | 'number')[] } {
  const marks: [string, 'name' | 'command' | 'number', string][] = [
    [NAME, 'name', '(.+?)'],
    [COMMAND, 'command', '(.*)'],
    [String(NUMBER), 'number', '(-?\\d+)'],
  ];
  const found = marks
    .map(([mark, key, group]) => ({ at: written.indexOf(mark), mark, key, group }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => a.at - b.at);
  let source = '';
  let from = 0;
  for (const entry of found) {
    source += escapeRegExp(written.slice(from, entry.at)) + entry.group;
    from = entry.at + entry.mark.length;
  }
  source += escapeRegExp(written.slice(from));
  return { pattern: new RegExp(`^${source}$`), order: found.map((entry) => entry.key) };
}

interface Reader {
  readonly words: ChecksMessageWords;
  readonly intro: ReturnType<typeof shape>;
  readonly failed: ReturnType<typeof shape>;
  readonly failedBare: ReturnType<typeof shape>;
  readonly slow: ReturnType<typeof shape>;
}

let readers: Reader[] | null = null;

function readersOf(): Reader[] {
  readers ??= LANGUAGES.map((language) => {
    const words = checksMessageStrings[language];
    return {
      words,
      intro: shape(words.intro(NUMBER)),
      failed: shape(words.failed(NAME, COMMAND, NUMBER)),
      failedBare: shape(words.failed(NAME, COMMAND, null)),
      slow: shape(words.slow(NAME, COMMAND, NUMBER)),
    };
  });
  return readers;
}

function captured(
  found: RegExpExecArray,
  order: readonly ('name' | 'command' | 'number')[],
): { name: string; command: string; number: number | null } {
  const values: { name: string; command: string; number: number | null } = {
    name: '',
    command: '',
    number: null,
  };
  order.forEach((key, index) => {
    const value = found[index + 1] ?? '';
    if (key === 'number') values.number = Number(value);
    else values[key] = value;
  });
  return values;
}

function readHead(line: string, reader: Reader): Omit<MessageCheck, 'output'> | null {
  for (const [kind, form] of [
    ['failed', reader.failed],
    ['failedBare', reader.failedBare],
    ['slow', reader.slow],
  ] as const) {
    const found = form.pattern.exec(line);
    if (found === null) continue;
    const { name, command, number } = captured(found, form.order);
    if (name === '') return null;
    return kind === 'slow'
      ? { name, command, exitCode: null, slowMinutes: number }
      : { name, command, exitCode: kind === 'failed' ? number : null, slowMinutes: null };
  }
  return null;
}

function readWith(lines: readonly string[], reader: Reader): MessageCheck[] | null {
  const first = lines[0] ?? '';
  const count =
    first === reader.words.intro(1)
      ? 1
      : (() => {
          const found = reader.intro.pattern.exec(first);
          const value = found === null ? Number.NaN : Number(found[1]);
          return Number.isInteger(value) && value > 1 && first === reader.words.intro(value)
            ? value
            : null;
        })();
  if (count === null) return null;
  const checks: MessageCheck[] = [];
  let at = 1;
  while (checks.length < count) {
    if (lines[at] !== '') return null;
    const head = readHead(lines[at + 1] ?? '', reader);
    const fence = lines[at + 2] ?? '';
    if (head === null || !/^`{3,}$/.test(fence)) return null;
    const end = lines.indexOf(fence, at + 3);
    if (end < 0) return null;
    const body = lines.slice(at + 3, end).join('\n');
    checks.push({ ...head, output: body === reader.words.noOutput ? '' : body });
    at = end + 1;
  }
  // Nothing may follow the last check: a message that goes on is the person's own.
  return lines.slice(at).every((line) => line.trim() === '') ? checks : null;
}

/** The failures a checks message carries, in whichever language it was written; null for any other text. */
export function readChecksMessage(text: string): readonly MessageCheck[] | null {
  if (!text.includes('`')) return null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (const reader of readersOf()) {
    const checks = readWith(lines, reader);
    if (checks !== null) return checks;
  }
  return null;
}
