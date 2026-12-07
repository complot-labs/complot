import { describe, expect, it } from 'vitest';
import type { AgentStatus } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import { agentsStrings } from '../strings';
import { browserToolOf, shownPage, stageWords } from './stage';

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

describe('what the pill over the page says', () => {
  it('names what the agent does on this page in the app’s words', () => {
    const page = tab('a', { agent: acting });
    expect(stageWords(page, [page], working('complot-browser.navigate'), s)).toBe('Navigating…');
    expect(stageWords(page, [page], working('mcp__complot-browser__click'), s)).toBe('Clicking…');
    // A bare name is the browser's only while the agent browses.
    expect(stageWords(page, [page], working('wait'), s)).toBe('Waiting for the page…');
    expect(stageWords(page, [page], working(null), s)).toBe(s.doingBrowser);
    expect(stageWords(page, [page], working('mystery'), s)).toBe(s.doingBrowser);
  });

  it('says when the agent works on another page, or not at all', () => {
    const page = tab('a');
    const other = tab('b', { agent: acting });
    expect(stageWords(page, [page, other], working('complot-browser.scroll'), s)).toBe(
      'On another page',
    );
    expect(stageWords(page, [page], undefined, s)).toBe('Idle');
  });

  it('says who has the page before anything else', () => {
    const held = tab('a', { held: true, agent: acting });
    expect(stageWords(held, [held], working('complot-browser.click'), s)).toBe(
      'You are in control',
    );
    const asks = tab('a', { request: { reason: 'Sign in', at: 1 } });
    expect(stageWords(asks, [asks], working('complot-browser.ask_person'), s)).toBe(s.asksTakeOver);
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
