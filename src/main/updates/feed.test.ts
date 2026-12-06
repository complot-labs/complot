import { describe, expect, it } from 'vitest';
import { feedUrl, installerUrl, parseFeed } from './feed';

const SHA = `${'A'.repeat(86)}==`;

describe('the update feed', () => {
  it('reads what the installer build writes', () => {
    const release = parseFeed(
      [
        'version: 0.4.0',
        'files:',
        '  - url: Complot-Setup-0.4.0.exe',
        `    sha512: ${SHA}`,
        '    size: 104857600',
        '  - url: Complot-Setup-0.4.0.exe.blockmap',
        `    sha512: ${`B${SHA.slice(1)}`}`,
        'path: Complot-Setup-0.4.0.exe',
        `sha512: ${SHA}`,
        "releaseDate: '2026-12-05T10:00:00.000Z'",
      ].join('\n'),
    );
    expect(release).toEqual({
      version: '0.4.0',
      file: 'Complot-Setup-0.4.0.exe',
      sha512: SHA,
      size: 104857600,
    });
  });

  it('refuses a file that is not a plain installer name, or a missing checksum', () => {
    expect(parseFeed(`version: 0.4.0\npath: ../evil.exe\nsha512: ${SHA}`)).toBeNull();
    expect(parseFeed(`version: 0.4.0\npath: https://elsewhere/x.exe\nsha512: ${SHA}`)).toBeNull();
    expect(parseFeed(`version: 0.4.0\npath: setup.msi\nsha512: ${SHA}`)).toBeNull();
    expect(parseFeed('version: 0.4.0\npath: setup.exe')).toBeNull();
    expect(parseFeed(`version: latest\npath: setup.exe\nsha512: ${SHA}`)).toBeNull();
  });

  it('takes https, and plain http to this computer only in development builds', () => {
    expect(feedUrl('https://updates.example.test/win', true)?.href).toBe(
      'https://updates.example.test/win/',
    );
    expect(feedUrl('http://127.0.0.1:8123/feed/', false)?.href).toBe('http://127.0.0.1:8123/feed/');
    expect(feedUrl('http://127.0.0.1:8123/feed/', true)).toBeNull();
    expect(feedUrl('http://updates.example.test/', false)).toBeNull();
    expect(feedUrl('https://user:pass@updates.example.test/', true)).toBeNull();
    expect(feedUrl('', true)).toBeNull();
    expect(feedUrl(undefined, true)).toBeNull();
  });

  it('names where a release’s installer is, so a failed update can point at it', () => {
    const feed = feedUrl('https://updates.example.test/win', true);
    if (feed === null) throw new Error('the feed was refused');
    const release = { version: '0.4.0', file: 'Complot-Setup-0.4.0.exe', sha512: SHA, size: null };
    expect(installerUrl(feed, release)).toBe(
      'https://updates.example.test/win/Complot-Setup-0.4.0.exe',
    );
    // No release read from the feed: there is no installer to point at.
    expect(installerUrl(feed, null)).toBeNull();
  });
});
