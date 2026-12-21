import { describe, expect, it } from 'vitest';
import type { AgentStatus } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import { agentsStrings } from '../strings';
import {
  actingPage,
  browserToolOf,
  followedPage,
  googleRefused,
  keptStage,
  pickedByHand,
  shownPage,
  stageWords,
  TAB_ROW,
  tabsInRow,
} from './stage';

const s = agentsStrings.en;

function tab(id: string, patch: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id,
    profile: 'agent:writer',
    url: `http://127.0.0.1/${id}`,
    title: id,
    favicon: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    crashed: false,
    asleep: false,
    error: null,
    find: null,
    openerId: null,
    openedBy: 'agent',
    createdAt: 0,
    held: false,
    request: null,
    agent: null,
    ...patch,
  };
}

const acting = {
  sessionKey: 'thread:1',
  label: 'Writer',
  action: 'Scrolling',
  unrestricted: false,
};
const lingering = { ...acting, action: null };

const working = (activity: string | null, kind: AgentStatus['activityKind'] = 'browser') =>
  ({ state: 'working', activity, activityKind: kind }) as unknown as AgentStatus;

describe('the page the large view shows', () => {
  it('is the one asked for while it is open', () => {
    const tabs = [tab('a'), tab('b', { agent: acting }), tab('c')];
    expect(shownPage(tabs, 'a')?.id).toBe('a');
  });

  it('else the one the agent acts on now, else the newest; none without pages', () => {
    expect(shownPage([tab('a'), tab('b', { agent: acting }), tab('c')], 'gone')?.id).toBe('b');
    // An agent that has just finished does not hold the view.
    expect(shownPage([tab('a'), tab('b', { agent: lingering }), tab('c')], 'gone')?.id).toBe('c');
    expect(shownPage([], 'a')).toBeNull();
  });
});

describe('the large view follows the agent', () => {
  it('goes to the page the agent uses now, a page it just opened included', () => {
    expect(followedPage({ tabId: 'a', byHand: false }, 'b')).toBe('b');
    expect(followedPage({ tabId: 'a', byHand: false }, 'a')).toBe('a');
    expect(followedPage({ tabId: 'a', byHand: false }, null)).toBe('a');
  });

  it('stays on a page the person picked by hand', () => {
    expect(followedPage({ tabId: 'a', byHand: true }, 'b')).toBe('a');
  });

  it('follows again once the person goes back to the agent’s page', () => {
    expect(pickedByHand('a', 'b')).toBe(true);
    expect(pickedByHand('b', 'b')).toBe(false);
    // With no page of its own in use, any pick is the person's.
    expect(pickedByHand('a', null)).toBe(true);
  });
});

describe('Google refusing a sign-in in this browser', () => {
  it('is told from Google’s own refusal page, and from nothing else', () => {
    expect(googleRefused('https://accounts.google.com/v3/signin/rejected?rrk=46&hl=en')).toBe(true);
    expect(googleRefused('https://accounts.google.com/signin/rejected')).toBe(true);
    expect(googleRefused('https://accounts.google.com/v3/signin/identifier?hl=en')).toBe(false);
    expect(googleRefused('https://example.com/signin/rejected')).toBe(false);
    expect(googleRefused('not an address')).toBe(false);
  });
});

describe('what the pill over the page says', () => {
  it('names what the agent does on this page in the app’s words', () => {
    const page = tab('a', { agent: acting });
    expect(stageWords(page, 'a', working('complot-browser.navigate'), s)).toBe('Navigating…');
    expect(stageWords(page, 'a', working('mcp__complot-browser__click'), s)).toBe('Clicking…');
    // A bare name is the browser's only while the agent browses.
    expect(stageWords(page, 'a', working('wait'), s)).toBe('Giving the page a moment…');
    expect(stageWords(page, 'a', working(null), s)).toBe(s.doingBrowser);
    expect(stageWords(page, 'a', working('mystery'), s)).toBe(s.doingBrowser);
  });

  it('says when the agent works on another page, or not at all', () => {
    const page = tab('a');
    expect(stageWords(page, 'b', working('complot-browser.scroll'), s)).toBe('On another page');
    expect(stageWords(page, null, undefined, s)).toBe('Idle');
  });

  it('says a watch keeps its own page open, while the agent works elsewhere too', () => {
    const page = tab('w', { openedBy: 'watch' });
    expect(stageWords(page, 'b', working('complot-browser.scroll'), s)).toBe(
      'A watch keeps this page open',
    );
    expect(stageWords(page, null, undefined, s)).toBe('A watch keeps this page open');
  });

  it('says who has the page before anything else', () => {
    const held = tab('a', { held: true, agent: acting });
    expect(stageWords(held, null, working('complot-browser.click'), s)).toBe('You are in control');
    const asks = tab('a', { request: { reason: 'Sign in', at: 1 } });
    expect(stageWords(asks, null, working('complot-browser.ask_person'), s)).toBe(s.asksTakeOver);
  });
});

describe('the page the agent acts on in its turn', () => {
  it('is the page an action runs on, kept between two actions', () => {
    const tabs = [tab('a', { agent: lingering }), tab('b', { agent: acting })];
    expect(actingPage(tabs, true, null)).toBe('b');
    // Between two actions nothing runs: the last page acted on stays the one.
    const between = [tab('a', { agent: lingering }), tab('b', { agent: lingering })];
    expect(actingPage(between, true, 'b')).toBe('b');
    // An action on another page moves it there.
    expect(
      actingPage([tab('a', { agent: acting }), tab('b', { agent: lingering })], true, 'b'),
    ).toBe('a');
  });

  it('is let go when the turn ends, the person takes the page, or it closes', () => {
    const between = [tab('a', { agent: lingering }), tab('b', { agent: lingering })];
    expect(actingPage(between, false, 'b')).toBeNull();
    expect(
      actingPage([tab('a'), tab('b', { agent: lingering, held: true })], true, 'b'),
    ).toBeNull();
    expect(actingPage([tab('a', { agent: lingering })], true, 'b')).toBeNull();
    // A page used in an earlier turn is not marked when a new turn starts.
    expect(actingPage(between, true, null)).toBeNull();
  });
});

describe('the browser tool a status names', () => {
  it('reads every spelling of the app’s own browser tools, and nothing else', () => {
    expect(browserToolOf(working('complot-browser.scroll'))).toBe('scroll');
    expect(browserToolOf(working('complot-memory.remember', 'other'))).toBeNull();
    expect(browserToolOf(working('read', 'read'))).toBeNull();
    expect(browserToolOf(working('read'))).toBe('read');
    expect(browserToolOf(undefined)).toBeNull();
  });
});

describe('the large view’s row of pages', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const step = TAB_ROW.least + TAB_ROW.gap;

  it('has a tab for every page when they fit, the page shown at its own width', () => {
    expect(tabsInRow(ids, 'c', 200, 200 + 4 * step)).toEqual(ids);
  });

  it('keeps only whole tabs: the rest go in the menu at its end, the page shown among the tabs', () => {
    const room = 200 + 4 * step - 1;
    // Room for two more beside the menu.
    const two = 200 + TAB_ROW.more + 2 * step;
    expect(tabsInRow(ids, 'a', 200, two)).toEqual(['a', 'b', 'c']);
    // The page shown is late in the list: it keeps its tab, the first others fill the rest.
    expect(tabsInRow(ids, 'e', 200, two)).toEqual(['a', 'b', 'e']);
    expect(tabsInRow(ids, 'e', 200, room).length).toBeLessThan(ids.length);
    // No room at all beside it: the page shown alone.
    expect(tabsInRow(ids, 'd', 200, 120)).toEqual(['d']);
  });

  it('counts the menu at the width it is drawn at', () => {
    const two = 200 + TAB_ROW.more + 2 * step;
    // A wider menu ("12 más") leaves room for one tab fewer.
    expect(tabsInRow(ids, 'a', 200, two, TAB_ROW.more + 1)).toEqual(['a', 'b']);
    expect(tabsInRow(ids, 'a', 200, two, TAB_ROW.more)).toEqual(['a', 'b', 'c']);
  });
});

describe('the large view across a quit', () => {
  it('comes back open on the agent’s page it was on, as the person left it', () => {
    expect(
      keptStage(JSON.stringify({ agentId: 'scout', tabId: 'a1b2c3d4', byHand: true })),
    ).toEqual({ agentId: 'scout', tabId: 'a1b2c3d4', byHand: true });
    expect(keptStage(JSON.stringify({ agentId: 'scout', tabId: 'a1b2c3d4' }))?.byHand).toBe(false);
  });

  it('stays closed when it was closed, or what was kept cannot be read', () => {
    expect(keptStage(null)).toBeNull();
    expect(keptStage('not json')).toBeNull();
    expect(keptStage(JSON.stringify({ agentId: 'scout' }))).toBeNull();
  });
});
