import { describe, expect, it } from 'vitest';
import type { Watch } from '../../../../shared/agents';
import type { BrowserTab, SiteRule } from '../../../../shared/browser';
import { appsStrings } from '../catalog/strings';
import { readingStrings } from '../reading/strings';
import { deniedOrigins, partOption, stopAction } from './watch-stops';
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

describe('a watch the app stopped', () => {
  const stopped = (reason: 'signedOut' | 'blocked' | 'gone' | 'failing', url: string | null) =>
    ({
      id: 'w',
      stopped: { reason, at: 1, detail: null },
      target:
        url === null
          ? { kind: 'app', tool: null, args: null }
          : { kind: 'address', url, part: null },
    }) as unknown as Watch;
  const deny = (origin: string) =>
    ({ profile: 'agent:a', origin, rule: 'deny', createdAt: 1 }) as SiteRule;
  const allow = (origin: string) =>
    ({ profile: 'agent:a', origin, rule: 'allow', createdAt: 1 }) as SiteRule;

  it('blocked by the person for this agent: Unblock, which lifts every block of that site', () => {
    const rules = [deny('https://www.scores.example'), allow('https://other.example')];
    const watch = stopped('blocked', 'https://scores.example/live.json');
    expect(deniedOrigins(rules, 'https://scores.example/live.json')).toEqual([
      'https://www.scores.example',
    ]);
    expect(stopAction(watch, rules)).toBe('unblock');
  });

  it('refused by the site itself, or by an app: nothing to do from here', () => {
    expect(stopAction(stopped('blocked', 'https://scores.example/live.json'), [])).toBe('none');
    expect(stopAction(stopped('blocked', null), [])).toBe('none');
    // Another site's block, or a subdomain's, is not this one's.
    expect(
      stopAction(stopped('blocked', 'https://scores.example/x'), [
        deny('https://m.scores.example'),
      ]),
    ).toBe('none');
    // Until the agent's rules are read, nothing is offered.
    expect(stopAction(stopped('blocked', 'https://scores.example/x'), null)).toBeNull();
  });

  it('gone: Remove; signed out on a page: Sign in', () => {
    expect(stopAction(stopped('gone', 'https://scores.example/x'), [])).toBe('remove');
    expect(stopAction(stopped('signedOut', 'https://scores.example/x'), [])).toBe('signIn');
    expect(stopAction(stopped('failing', 'https://scores.example/x'), [])).toBeNull();
  });
});

describe('the parts of an address', () => {
  it('lead with what each holds, where it is in the second words', () => {
    const all = 'Everything';
    expect(
      partOption({ part: 'match.home', label: 'match › home', now: 'Harbor City' }, all),
    ).toEqual({
      value: 'match.home',
      label: 'Harbor City',
      detail: 'match › home',
    });
    // A part with nothing in it yet is named by where it is; all of it, by the word for it.
    expect(partOption({ part: 'match.note', label: 'match › note', now: '' }, all)).toEqual({
      value: 'match.note',
      label: 'match › note',
    });
    expect(partOption({ part: null, label: '', now: '' }, all)).toEqual({ value: '', label: all });
  });
});
