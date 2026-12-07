import { describe, expect, it } from 'vitest';
import { feedUrl, readLatest, versionOf } from './feeds';
import { antigravityManifest, CLAUDE_LATEST, CURSOR_INSTALL, type Feed } from './plans';

/** A stand-in feed: answers from this table, records what was asked. Nothing leaves the test. */
function standInFeed(replies: Record<string, { status?: number; body: string }>) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    const reply = replies[url];
    if (reply === undefined) return new Response('', { status: 404 });
    return new Response(reply.body, { status: reply.status ?? 200 });
  };
  return { asked, fetcher };
}

const never = new AbortController().signal;

describe('tool feeds', () => {
  it('reads each kind of feed the way its maker writes it', () => {
    expect(
      versionOf({ kind: 'npm', package: 'x' }, '{"latest":"0.174.0","alpha":"0.175.0-alpha.1"}'),
    ).toBe('0.174.0');
    expect(versionOf({ kind: 'text', url: CLAUDE_LATEST }, '2.1.337\n')).toBe('2.1.337');
    expect(
      versionOf(
        { kind: 'json', url: antigravityManifest() },
        '{"version":"1.5.25","url":"https://example.invalid/x.exe","sha512":"00"}',
      ),
    ).toBe('1.5.25');
    expect(
      versionOf(
        { kind: 'script', url: CURSOR_INSTALL },
        "$downloadUrl = 'https://example.invalid/lab/2026.12.04-3564be9/'\n$version = '2026.12.04-3564be9'\n",
      ),
    ).toBe('2026.12.04-3564be9');
  });

  it('takes nothing that is not one version', () => {
    expect(versionOf({ kind: 'text', url: CLAUDE_LATEST }, '<html>not found</html>')).toBeNull();
    expect(versionOf({ kind: 'text', url: CLAUDE_LATEST }, '2.1.337 and more')).toBeNull();
    expect(versionOf({ kind: 'npm', package: 'x' }, '{"next":"1.0.0"}')).toBeNull();
    expect(versionOf({ kind: 'script', url: CURSOR_INSTALL }, 'Write-Host hello')).toBeNull();
  });

  it('asks the npm registry for the tags only, scoped names escaped', () => {
    expect(feedUrl({ kind: 'npm', package: '@openai/codex' })).toBe(
      'https://registry.npmjs.org/-/package/@openai%2Fcodex/dist-tags',
    );
    expect(feedUrl({ kind: 'npm', package: 'opencode-ai' })).toBe(
      'https://registry.npmjs.org/-/package/opencode-ai/dist-tags',
    );
  });

  it('fails in words on a bad answer, and never guesses', async () => {
    const feed: Feed = { kind: 'text', url: 'http://127.0.0.1:9/latest' };
    const { asked, fetcher } = standInFeed({
      'http://127.0.0.1:9/latest': { status: 503, body: '' },
    });
    await expect(readLatest(feed, fetcher, never)).rejects.toThrow('127.0.0.1:9 answered 503');
    expect(asked).toEqual(['http://127.0.0.1:9/latest']);
    const garbled = standInFeed({ 'http://127.0.0.1:9/latest': { body: 'soon' } });
    await expect(readLatest(feed, garbled.fetcher, never)).rejects.toThrow('named no version');
    const good = standInFeed({ 'http://127.0.0.1:9/latest': { body: '2.4.5' } });
    await expect(readLatest(feed, good.fetcher, never)).resolves.toBe('2.4.5');
  });

  it('gives up on a feed that does not answer', async () => {
    const feed: Feed = { kind: 'text', url: 'http://127.0.0.1:9/latest' };
    const hanging = (_url: string, init: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    await expect(readLatest(feed, hanging, never, 50)).rejects.toThrow();
  });
});
