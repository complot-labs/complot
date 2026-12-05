/**
 * Small glob matcher for "files to copy into a new worktree" patterns.
 *
 *  - `*` matches within one path segment, `?` one character, `**` any number
 *    of segments.
 *  - A pattern without `/` matches a file name at any depth (`.env*` matches
 *    `.env` and `apps/web/.env.local`); a pattern with `/` matches the whole
 *    path from the project root (`config/*.local.json`).
 *  - Matching is case-insensitive on Windows.
 */

export function globToRegExp(pattern: string): RegExp {
  const clean = pattern.trim().replaceAll('\\', '/').replace(/^\/+/, '');
  let source = '';
  for (let i = 0; i < clean.length; i++) {
    const char = clean[i] ?? '';
    if (char === '*') {
      if (clean[i + 1] === '*') {
        const slashAfter = clean[i + 2] === '/';
        source += slashAfter ? '(?:.*/)?' : '.*';
        i += slashAfter ? 2 : 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  const anchored = clean.includes('/');
  const flags = process.platform === 'win32' ? 'i' : '';
  return new RegExp(anchored ? `^${source}$` : `(?:^|/)${source}$`, flags);
}

export function matchesAny(path: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(path));
}

/** The literal folder a pattern starts with (`config/` for `config/*.json`), or `null`. */
export function literalPrefix(pattern: string): string | null {
  const clean = pattern.trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!clean.includes('/')) return null;
  const wildcard = clean.search(/[*?]/);
  const literal = wildcard < 0 ? clean : clean.slice(0, wildcard);
  const slash = literal.lastIndexOf('/');
  return slash < 0 ? null : literal.slice(0, slash + 1);
}
