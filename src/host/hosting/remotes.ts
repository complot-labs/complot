import type { RepoRef } from '../../shared/hosting';

/**
 * Recognizes the hosted repository a git remote URL points at.
 *
 * Test hook: when `COMPLOT_TEST_GITHUB_API` is set (never in a packaged build),
 * a local path or `file://` remote ending in `<owner>/<name>.git` is treated as
 * that GitHub repository, so the whole ship flow runs against a local bare
 * repository and a fake API server.
 */

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const GITHUB_HOST = /^(www\.)?github\.com(-[A-Za-z0-9_.-]+)?$/i;

function ref(owner: string, rawName: string): RepoRef | null {
  const name = rawName.replace(/\.git$/i, '');
  if (!NAME.test(owner) || !NAME.test(name) || name === '.' || name === '..') return null;
  return { host: 'github', owner, name };
}

export function testHostingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.COMPLOT_TEST_GITHUB_API;
  return value !== undefined && value !== '';
}

export function parseRemoteUrl(url: string, env: NodeJS.ProcessEnv = process.env): RepoRef | null {
  const trimmed = url.trim();
  // scp-like: git@github.com:owner/name.git
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^/\s]+)\/([^/\s]+?)\/?$/.exec(trimmed);
  if (scp && !/^[A-Za-z]$/.test(scp[1] ?? '') && !trimmed.includes('://')) {
    const [, host = '', owner = '', name = ''] = scp;
    return GITHUB_HOST.test(host) ? ref(owner, name) : null;
  }
  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    parsed = null;
  }
  if (
    parsed !== null &&
    ['https:', 'http:', 'ssh:', 'git:', 'git+ssh:'].includes(parsed.protocol)
  ) {
    if (!GITHUB_HOST.test(parsed.hostname)) return null;
    const parts = parsed.pathname.split('/').filter((part) => part !== '');
    if (parts.length !== 2) return null;
    return ref(decodeURIComponent(parts[0] ?? ''), decodeURIComponent(parts[1] ?? ''));
  }
  if (testHostingEnabled(env)) {
    const path = trimmed.replace(/^file:\/\/\/?/i, '').replaceAll('\\', '/');
    const parts = path.split('/').filter((part) => part !== '');
    if (parts.length >= 2 && /\.git$/i.test(parts.at(-1) ?? '')) {
      return ref(parts.at(-2) ?? '', parts.at(-1) ?? '');
    }
  }
  return null;
}

export function repoKey(repo: RepoRef): string {
  return `${repo.host}:${repo.owner}/${repo.name}`.toLowerCase();
}

export function repoSlug(repo: RepoRef): string {
  return `${repo.owner}/${repo.name}`;
}
