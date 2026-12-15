import { describe, expect, it } from 'vitest';
import { parseFeed } from '../../src/main/updates/feed';
import { feedFileText } from './feed-file';

const SHA = `${'Q'.repeat(86)}==`;

describe('the feed file the build writes', () => {
  it('is read by the app as the release it names', () => {
    const text = feedFileText({
      version: '0.2.4',
      file: 'ComplotDesktop-Setup-0.2.4.exe',
      sha512: SHA,
      size: 98_765_432,
      date: new Date('2026-12-15T12:00:00.000Z'),
    });
    expect(parseFeed(text)).toEqual({
      version: '0.2.4',
      file: 'ComplotDesktop-Setup-0.2.4.exe',
      sha512: SHA,
      size: 98_765_432,
    });
  });
});
