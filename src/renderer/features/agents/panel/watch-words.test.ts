import { describe, expect, it } from 'vitest';
import type { Watch } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import { appsStrings } from '../catalog/strings';
import { readingStrings } from '../reading/strings';
import { watchOfTab } from './watch-tab';

describe('the words of a watch', () => {
  it('Start again reads the same in the Watches section and on the ended line', () => {
    for (const language of ['en', 'es'] as const) {
      expect(appsStrings[language].watchStartAgain).toBe(readingStrings[language].startAgain);
    }
  });
});

describe('a watch’s own page', () => {
  const page = (id: string, url: string, name: string) =>
    ({
      id,
      name,
      kind: 'page',
      target: { kind: 'page', url, part: null, reload: false },
      ended: null,
    }) as unknown as Watch;
  const tab = (url: string, openedBy: BrowserTab['openedBy'] = 'watch') =>
    ({ id: 't', url, openedBy }) as unknown as BrowserTab;

  it('is named after the watch whose address it shows', () => {
    const watches = [
      page('a', 'https://board.test/match/1', 'Harbor City v Rovers'),
      page('b', 'https://board.test/match/2', 'Rovers v Mill Town'),
    ];
    expect(watchOfTab(tab('https://board.test/match/2#live'), watches)?.name).toBe(
      'Rovers v Mill Town',
    );
    // A page that moved on (a redirect, a sign-in) still belongs to the one page watch there is.
    expect(watchOfTab(tab('https://board.test/login'), watches.slice(0, 1))?.name).toBe(
      'Harbor City v Rovers',
    );
    expect(watchOfTab(tab('https://board.test/login'), watches)).toBeNull();
    // The agent's own pages are never a watch's.
    expect(watchOfTab(tab('https://board.test/match/1', 'agent'), watches)).toBeNull();
  });
});
