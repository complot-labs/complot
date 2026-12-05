/**
 * Keeping account details and secrets out of logs, errors and recorded fixtures.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const TOKEN_LIKE = /\b(sk|rk|pk|xai|ghp|gho|github_pat|AIza)[-_]?[A-Za-z0-9_-]{16,}\b/g;

/** Masks emails and anything shaped like a token. */
export function maskSecrets(text: string): string {
  return text
    .replace(EMAIL, (email) => `${email[0]}***@***`)
    .replace(BEARER, '$1***')
    .replace(TOKEN_LIKE, '$1-***');
}

export interface FixturePaths {
  /** Real folders, each replaced by the placeholder next to it, inside any string. */
  readonly replace: readonly (readonly [string, string])[];
  /** Real names (account, machine) replaced only as whole words with the same letter case. */
  readonly words?: readonly (readonly [string, string])[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces real folders inside one string, whatever the slash style or letter case. */
export function replacePaths(text: string, paths: FixturePaths): string {
  let out = text;
  const pairs = [...paths.replace].sort((a, b) => b[0].length - a[0].length);
  for (const [real, placeholder] of pairs) {
    if (real === '') continue;
    const variants = new Set([
      real,
      real.replaceAll('\\', '/'),
      real.replaceAll('\\', '\\\\'),
      encodeURIComponent(real),
    ]);
    for (const variant of variants) {
      const needle = variant.toLowerCase();
      let index = out.toLowerCase().indexOf(needle);
      while (index !== -1) {
        out = out.slice(0, index) + placeholder + out.slice(index + variant.length);
        index = out.toLowerCase().indexOf(needle, index + placeholder.length);
      }
    }
  }
  for (const [real, placeholder] of paths.words ?? []) {
    if (real.trim() === '') continue;
    out = out.replace(
      new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(real)}(?![A-Za-z0-9_])`, 'g'),
      placeholder,
    );
  }
  return out;
}

export interface SanitizeRules {
  readonly paths: FixturePaths;
  /** Keys whose values identify the person, the account or the machine: masked wherever they appear. */
  readonly identifying: ReadonlySet<string>;
  /** Keys whose values describe the person's own setup (skills, plugins, servers): emptied. */
  readonly personal: ReadonlySet<string>;
  /** Notification methods that describe the person's setup rather than the session: dropped. */
  readonly droppedMethods: ReadonlySet<string>;
  /** Any other message that describes the person's setup (their hooks, say): dropped when true. */
  readonly drop?: (message: Record<string, unknown>) => boolean;
}

function scrub(value: unknown, rules: SanitizeRules): unknown {
  if (typeof value === 'string') return maskSecrets(replacePaths(value, rules.paths));
  if (Array.isArray(value)) return value.map((inner) => scrub(inner, rules));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (rules.identifying.has(key)) {
      out[key] = inner === null ? null : typeof inner === 'string' ? 'masked' : null;
      continue;
    }
    if (rules.personal.has(key)) {
      out[key] = Array.isArray(inner) ? [] : inner === null ? null : {};
      continue;
    }
    out[replacePaths(key, rules.paths)] = scrub(inner, rules);
  }
  return out;
}

/** The safe form of one recorded message, or `null` when it should not be kept. */
export function sanitizeMessage(message: unknown, rules: SanitizeRules): unknown {
  if (typeof message !== 'object' || message === null) return null;
  const record = message as Record<string, unknown>;
  if (typeof record.method === 'string' && rules.droppedMethods.has(record.method)) return null;
  if (rules.drop?.(record)) return null;
  return scrub(record, rules);
}
