/**
 * What an update printed, made fit to show on the card and to keep in the host log: e-mail
 * addresses and anything shaped like a key or a token masked, and only so much of it kept.
 */
import { maskSecrets } from '../sessions/drivers/acp/sanitize';

/** The most of a failed update's output the host log keeps: its end, where the reason is. */
export const LOG_LIMIT = 16 * 1024;
/** The most of the tool's last line the card shows. */
export const SAID_LIMIT = 240;

/** `key=…`, `token: …`, `Authorization: …` and the like: the name stays, the value goes. */
const NAMED =
  /\b((?:api[_-]?key|access[_-]?key|secret|token|password|passwd|authorization|cookie)s?)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi;
/** A long run of letters and digits with both in it, as keys are; a hash or an id is lost too. */
const OPAQUE = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g;

export function maskOutput(text: string): string {
  return maskSecrets(text).replace(NAMED, '$1$2***').replace(OPAQUE, '***');
}

/** The end of a failed update's output, masked, for the host log. */
export function outputForLog(text: string, limit = LOG_LIMIT): string {
  const end = text.length > limit ? `…${text.slice(text.length - limit)}` : text;
  return maskOutput(end);
}

/** The tool's own last line, masked and cut to fit a line on the card; null when it said nothing. */
export function saidOf(text: string): string | null {
  const lines = text.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = (lines[index] ?? '').trim();
    if (line === '') continue;
    const masked = maskOutput(line);
    return masked.length > SAID_LIMIT ? `${masked.slice(0, SAID_LIMIT - 1).trimEnd()}…` : masked;
  }
  return null;
}
