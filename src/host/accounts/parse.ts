/**
 * Reading what a tool's sign-in prints, as plain text (control codes already out): the page it
 * sends the person to, a code to enter there, and a question it waits on. The tools' real
 * sign-ins were recorded on 2026-12-15 (`plans.ts`, `scripts/lib/signin-shapes.json`) and are
 * read here as the app reads them (`runner.test.ts`, "what the tools really print"); the other
 * shapes come from the tools' help and installed files.
 */

import type { SignInChoice, SignInQuestion } from '../../shared/accounts';
import { maskAddress } from '../../shared/accounts';

/** An address in the text, up to the first space or quote. */
const URL = /https?:\/\/[^\s"'<>`]+/g;
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** The last `https` page the tool named for the person; its own loopback addresses are not one. */
export function pageIn(text: string): string | null {
  let found: string | null = null;
  for (const match of text.matchAll(URL)) {
    const raw = match[0].replace(/[.,;:!?)\]}>]+$/, '');
    let url: URL;
    try {
      url = new globalThis.URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:') continue;
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) continue;
    found = url.href;
  }
  return found;
}

/** A one-time code as tools print them: `ABCD-EFGH`, `WDJB-MJHT`, or letters and digits mixed. */
function looksLikeCode(token: string): boolean {
  if (/^[A-Z0-9]{3,}(?:-[A-Z0-9]{3,})+$/.test(token)) return true;
  return /^[A-Z0-9]{6,10}$/.test(token) && /[A-Z]/.test(token) && /\d/.test(token);
}

/**
 * The code the tool asks the person to enter on its page: on a line that speaks of a code,
 * after a colon, or alone on one of the next two lines.
 */
export function codeIn(text: string): string | null {
  const lines = text.split('\n').map((line) => line.trim());
  let found: string | null = null;
  lines.forEach((line, index) => {
    if (!/\bcode\b/i.test(line)) return;
    const after = /:\s*([A-Z0-9-]+)\s*$/.exec(line)?.[1];
    if (after !== undefined && looksLikeCode(after)) {
      found = after;
      return;
    }
    for (const next of lines.slice(index + 1, index + 3)) {
      if (next === '') continue;
      if (looksLikeCode(next)) found = next;
      break;
    }
  });
  return found;
}

/** Words that say the tool can only be answered in a terminal of its own. */
export function needsTerminal(text: string): boolean {
  return /not a tty|is not a terminal|requires? an? (?:interactive )?(?:tty|terminal)|raw mode|setRawMode/i.test(
    text,
  );
}

/** A line that waits for an answer. */
export function asks(line: string): boolean {
  const text = line.trim();
  if (text === '') return false;
  return (
    // A question, perhaps with its choices after it: `Continue? (y/N)`.
    /\?\s*(?:[([][^)\]]{0,24}[)\]])?\s*:?\s*$/.test(text) ||
    /[([]\s*(?:y|yes)\s*\/\s*(?:n|no)\s*[)\]]/i.test(text) ||
    /\bpress (?:enter|return|any key)\b/i.test(text) ||
    // `Select login method:`, `Paste the code:`, `API key:`.
    /\b(?:select|choose|pick|enter|paste|type|provide)\b[^:]*:\s*$/i.test(text) ||
    /\b(?:code|key|token|password)\s*:\s*$/i.test(text) ||
    // `Paste code here if prompted >`.
    /\b(?:paste|enter|code)\b[^>]*>\s*$/i.test(text)
  );
}

/** A numbered choice: `1. Claude account`, `2) Console`, `[3] SSO`. */
const NUMBERED = /^(?:\[(\d{1,2})\]|(\d{1,2})[.)])\s+(.+)$/;
/** A choice of a list moved with the arrows: the one under the pointer is marked. */
const POINTED = /^(?:[>❯›▸●◉]\s*)(.+)$/;
const PLAIN_OPTION = /^(?:[○◯◦·-]\s*)?([^\s].{0,60})$/;

function secretAsked(text: string): boolean {
  return /\b(?:password|passphrase|api key|key|token|secret)\b/i.test(text);
}

/**
 * The question the output ends on, when it ends on one: the asking line itself, or the asking
 * line followed by the list it offers. `null` when the output ends on anything else.
 */
export function questionIn(text: string): SignInQuestion | null {
  const lines = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  if (lines.length === 0) return null;
  const last = lines[lines.length - 1]?.trim() ?? '';

  // A list after its question (`Select login method:` then the options, one under the pointer).
  for (let at = lines.length - 2; at >= Math.max(0, lines.length - 10); at--) {
    const head = lines[at]?.trim() ?? '';
    if (!asks(head)) continue;
    const options = lines.slice(at + 1).map((line) => line.trim());
    const numbered = options.map((line) => NUMBERED.exec(line));
    if (numbered.every((match) => match !== null)) {
      return {
        text: head,
        choices: numbered.map((match) => ({
          label: (match?.[3] ?? '').trim(),
          answer: match?.[1] ?? match?.[2] ?? '',
        })),
        secret: false,
        enter: false,
      };
    }
    const pointer = options.findIndex((line) => POINTED.test(line));
    if (pointer >= 0 && options.every((line) => PLAIN_OPTION.test(line) || POINTED.test(line))) {
      const labels = options.map((line) =>
        (POINTED.exec(line)?.[1] ?? PLAIN_OPTION.exec(line)?.[1] ?? line).trim(),
      );
      return {
        text: head,
        choices: labels.map((label, index) => ({ label, answer: arrows(index - pointer) })),
        secret: false,
        enter: false,
      };
    }
    break;
  }

  if (!asks(last)) return null;
  // Its numbered choices stand above it.
  const choices: SignInChoice[] = [];
  for (let at = lines.length - 2; at >= 0; at--) {
    const match = NUMBERED.exec(lines[at]?.trim() ?? '');
    if (match === null) break;
    choices.unshift({ label: (match[3] ?? '').trim(), answer: match[1] ?? match[2] ?? '' });
  }
  if (/[([]\s*(?:y|yes)\s*\/\s*(?:n|no)\s*[)\]]/i.test(last)) {
    return {
      text: last,
      choices: [
        { label: 'y', answer: 'y' },
        { label: 'n', answer: 'n' },
      ],
      secret: false,
      enter: false,
    };
  }
  const enter = choices.length === 0 && /\bpress (?:enter|return|any key)\b/i.test(last);
  return {
    text: last,
    choices,
    secret: choices.length === 0 && !enter && secretAsked(last),
    enter,
  };
}

/** What moves the pointer of a list by `steps` and picks: the arrows, then Enter. */
function arrows(steps: number): string {
  const ESC = String.fromCharCode(27);
  const key = steps < 0 ? `${ESC}[A` : `${ESC}[B`;
  return `${key.repeat(Math.abs(steps))}\r`;
}

/** The output as it may be shown behind Details: addresses half hidden, at most `limit` lines. */
export function shownDetail(text: string, limit = 12): string | null {
  const lines = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  if (lines.length === 0) return null;
  return lines
    .slice(-limit)
    .join('\n')
    .replace(ADDRESS, (address) => maskAddress(address));
}
