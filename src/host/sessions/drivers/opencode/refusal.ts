/**
 * OpenCode's own log lines, as `opencode acp --print-logs` writes them to its
 * error stream (checked on 1.19.6):
 *
 *   timestamp=2026-12-14T20:03:00.484Z level=ERROR run=b2b4c091 message="stream error"
 *     providerID=opencode modelID=… session.id=ses_… small=false agent=build mode=primary
 *     error.error="AI_APICallError: Free usage limit reached. Free models work in …"
 *
 * When its gateway refuses a request, this line is all OpenCode says: no update
 * arrives over the agent protocol and the prompt is never answered until it is
 * cancelled. Only lines of exactly this shape are read; everything else the log
 * says is left alone. `small=true` (`agent=title`) is OpenCode naming the
 * conversation on its own, not the turn.
 */

/** One log line's fields (`key=value`, quoted when the value holds spaces); `null` for other lines. */
export function logFields(line: string): Record<string, string> | null {
  const fields: Record<string, string> = {};
  const pattern = /([A-Za-z_][\w.]*)=("((?:[^"\\]|\\.)*)("|$)|\S*)/gy;
  let at = 0;
  while (at < line.length) {
    while (line[at] === ' ') at += 1;
    if (at >= line.length) break;
    pattern.lastIndex = at;
    const match = pattern.exec(line);
    if (match === null) return null;
    const [whole, key, bare, quoted] = match;
    if (key === undefined) return null;
    fields[key] = quoted === undefined ? (bare ?? '') : quoted.replace(/\\(.)/g, '$1');
    at += whole.length;
  }
  return 'level' in fields && 'message' in fields ? fields : null;
}

/**
 * The reason's own sentence from an error OpenCode logged: without the error's
 * class, the retry preamble, any link, or anything after the first sentence
 * (the gateway follows its reason with an offer).
 */
export function reasonSentence(error: string): string {
  const bare = (text: string) => text.replace(/^[A-Za-z_][\w.]*Error:\s*/, '');
  let text = bare(error.trim());
  const retried = /^Failed after \d+ attempts\.\s*Last error:\s*/i.exec(text);
  if (retried !== null) text = bare(text.slice(retried[0].length));
  const first = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  return first
    .replace(/\s*\(?\bhttps?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether a reason says the account reached a usage limit (the app's `limitReached`). */
export function isUsageLimit(reason: string): boolean {
  return /\b(usage|rate|quota|spend(ing)?)\s+limit\b|\blimit\s+(reached|exceeded)\b|\bquota\b/i.test(
    reason,
  );
}

export interface StreamRefusal {
  /** The tool's own sentence. */
  readonly reason: string;
  /** It says a usage limit was reached. */
  readonly limit: boolean;
}

/**
 * The refusal of this session's running turn, from one log line, or `null`.
 * A line stamped before the turn began belongs to an earlier one.
 */
export function streamRefusal(
  line: string,
  sessionId: string,
  turnStartedAt: number | null,
): StreamRefusal | null {
  if (turnStartedAt === null) return null;
  const fields = logFields(line);
  if (
    fields === null ||
    fields.level !== 'ERROR' ||
    fields.message !== 'stream error' ||
    fields['session.id'] !== sessionId ||
    fields.small === 'true' ||
    fields.agent === 'title'
  ) {
    return null;
  }
  const stamped = Date.parse(fields.timestamp ?? '');
  if (Number.isFinite(stamped) && stamped < turnStartedAt) return null;
  const reason = reasonSentence(fields['error.error'] ?? '');
  if (reason === '') return null;
  return { reason, limit: isUsageLimit(reason) };
}

/**
 * What one error-stream line says to the person when the tool stops: a log
 * line's error in its own sentence, nothing for the rest of the log, and any
 * other line as it is.
 */
export function describeLogLine(line: string): string | null {
  const fields = logFields(line);
  if (fields === null) return line;
  if (fields.level !== 'ERROR') return null;
  const said = reasonSentence(fields['error.error'] ?? fields.error ?? '');
  return said !== '' ? said : (fields.message ?? null);
}

/**
 * The kinds OpenCode 2 names a refused prompt with that say a limit was reached
 * (2.5.1, its program text: a free allowance, a rate limit, a quota).
 */
const LIMIT_KINDS = new Set(['provider.free-limit', 'provider.rate-limit', 'provider.quota']);

/**
 * OpenCode 2 does not go quiet when its gateway refuses: it answers the prompt
 * with an error whose message is its sentence (followed by an offer) and whose
 * data names the kind (`errorName`, `provider.free-limit` for a spent free
 * allowance, 2.5.1's program text). The reason in its own first sentence, and
 * whether it is a limit; `null` for an error that is not the provider's.
 */
export function promptRefusal(message: string, data: unknown): StreamRefusal | null {
  const kind =
    typeof data === 'object' && data !== null && 'errorName' in data
      ? (data as { errorName?: unknown }).errorName
      : undefined;
  if (typeof kind !== 'string' || !kind.startsWith('provider.')) return null;
  const reason = reasonSentence(message);
  if (reason === '') return null;
  return { reason, limit: LIMIT_KINDS.has(kind) || isUsageLimit(reason) };
}
