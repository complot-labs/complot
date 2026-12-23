/**
 * The agent's computer, large: which page of which agent fills the room, and
 * the words the room says about what the agent does on it. Looking at a page
 * never moves the agent: this is only what the person looks at.
 */
import type { AgentStatus } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';
import { createStore, useStore } from '../../../lib/store';
import { activityWords } from '../activity';
import type { AgentsStrings } from '../strings';
import { ownCall } from '../tool-words';

export interface StageOpen {
  readonly agentId: string;
  readonly tabId: string;
  /** The person picked this page by hand: it stays in front while the agent moves on. */
  readonly byHand: boolean;
}

/** Where the large view is remembered across a quit, as the agent's tabs are. */
const KEPT_KEY = 'complot.agents.stage';

/** The large view as it was at the last quit: open on that agent's page, or not open. */
export function keptStage(raw: string | null): StageOpen | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<StageOpen> | null;
    return typeof value?.agentId === 'string' && typeof value.tabId === 'string'
      ? { agentId: value.agentId, tabId: value.tabId, byHand: value.byHand === true }
      : null;
  } catch {
    return null;
  }
}

function readKept(): StageOpen | null {
  try {
    return keptStage(window.localStorage.getItem(KEPT_KEY));
  } catch {
    return null;
  }
}

function keep(open: StageOpen | null): void {
  try {
    if (open === null) window.localStorage.removeItem(KEPT_KEY);
    else window.localStorage.setItem(KEPT_KEY, JSON.stringify(open));
  } catch {
    // Without storage the large view lasts as long as the window.
  }
}

// Open at launch as it was at the quit: the page comes back with its tab, and closes the view
// itself if it did not (`AgentStage`).
const stage = createStore<StageOpen | null>(readKept());

/**
 * Opens an agent's page large, in place of its conversation. It follows the
 * agent from page to page, as its card does, unless the person picked the
 * page by hand (`byHand`).
 */
export function openStage(agentId: string, tabId: string, byHand = false): void {
  const before = stage.get();
  if (before?.agentId === agentId && before.tabId === tabId && before.byHand === byHand) return;
  stage.set({ agentId, tabId, byHand });
  keep({ agentId, tabId, byHand });
}

/** A pick of the agent's own page is following it again; any other is the person's. */
export function pickedByHand(tabId: string, agentPage: string | null): boolean {
  return tabId !== agentPage;
}

/** Where the large view goes: the page the agent uses now, unless one was picked by hand. */
export function followedPage(
  open: Pick<StageOpen, 'tabId' | 'byHand'>,
  agentPage: string | null,
): string {
  return open.byHand || agentPage === null ? open.tabId : agentPage;
}

/** Back to the conversation. */
/**
 * Google's own page saying it will not sign anyone in here ("This browser or app may not be
 * secure"): it refuses embedded browsers by its own rule, and the app does not go round it.
 * Gmail is connected the way Google supports instead, from the person's own browser.
 */
export function googleRefused(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'accounts.google.com' && /\/rejected\b/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function closeStage(): void {
  stage.set(null);
  keep(null);
}

/** The page of this agent open large, or `null` while its conversation is shown. */
export function useStagePage(agentId: string): string | null {
  return useStageOpen(agentId)?.tabId ?? null;
}

/** What is open large for this agent, or `null` while its conversation is shown. */
export function useStageOpen(agentId: string): StageOpen | null {
  const open = useStore(stage);
  return open !== null && open.agentId === agentId ? open : null;
}

/**
 * The page the room shows: the one asked for while it is open; else the one
 * the agent acts on now; else the newest. `null` when it has none.
 */
export function shownPage(tabs: readonly BrowserTab[], wanted: string): BrowserTab | null {
  return (
    tabs.find((tab) => tab.id === wanted) ??
    tabs.find((tab) => tab.agent?.action != null) ??
    tabs.at(-1) ??
    null
  );
}

/** The person has the page here, at the computer: on their phone it is only watched from here. */
export const heldHere = (tab: BrowserTab): boolean => tab.held && tab.onPhone !== true;

/** An action of the agent runs on this page right now. */
export const actingOn = (tab: BrowserTab): boolean =>
  tab.agent != null && tab.agent.action !== null;

/**
 * The page the agent acts on in its turn: the one an action runs on now, or,
 * between two actions, the last one that did. It is let go when the turn
 * ends, when the person takes the page, or when the page closes; a page used
 * in an earlier turn is not it.
 */
export function actingPage(
  tabs: readonly BrowserTab[],
  working: boolean,
  previous: string | null,
): string | null {
  if (!working) return null;
  const now = tabs.find((tab) => actingOn(tab) && !tab.held);
  if (now !== undefined) return now.id;
  const kept = tabs.find((tab) => tab.id === previous);
  return kept !== undefined && kept.agent != null && !kept.held ? kept.id : null;
}

type Doing = Extract<keyof AgentsStrings, `doing${string}`>;

const BROWSER_DOING: Readonly<Record<string, Doing>> = {
  navigate: 'doingNavigate',
  click: 'doingClick',
  type: 'doingType',
  scroll: 'doingScroll',
  read: 'doingReadPage',
  text: 'doingReadPage',
  screenshot: 'doingLook',
  wait: 'doingWaitPage',
  tabs: 'doingTabs',
  press: 'doingPress',
  select: 'doingChoose',
  hover: 'doingPoint',
  drag: 'doingDrag',
  upload: 'doingUpload',
  find: 'doingFind',
  evaluate: 'doingScript',
};

/** The browser tool a status names, in any spelling: `null` when it is not one. */
export function browserToolOf(status: AgentStatus | undefined): string | null {
  const activity = status?.activity?.trim() ?? '';
  if (activity === '') return null;
  const own = ownCall(activity);
  if (own !== null) return own.toolset === 'browser' ? own.tool : null;
  // A bare name ("wait", "read") is the browser's only when the status says it browses.
  return status?.activityKind === 'browser' && activity in BROWSER_DOING ? activity : null;
}

/**
 * What the pill over the page says: who has the page, or what the agent is
 * doing right now, in the app's words.
 */
export function stageWords(
  page: BrowserTab,
  acting: string | null,
  status: AgentStatus | undefined,
  s: AgentsStrings,
): string {
  if (page.onPhone === true) return s.controlOnPhone;
  // A sign-in is the person's to make: the page says so while it is theirs.
  if (page.held) return page.signIn === true ? s.signInThenHandBack : s.youAreInControl;
  if (page.request !== null) return page.signIn === true ? s.asksSignIn : s.asksTakeOver;
  // A watch looks at it; the agent does not act there.
  if (page.openedBy === 'watch') return s.watchedPage;
  const tool = browserToolOf(status);
  if (actingOn(page)) {
    const doing = tool === null ? undefined : BROWSER_DOING[tool];
    return doing === undefined ? s.doingBrowser : s[doing];
  }
  if (acting !== null && acting !== page.id) return s.onAnotherPage;
  if (status?.state === 'working') return activityWords(status, s);
  return s.stageIdle;
}

/** A page's tab at its narrowest, and the gap between two tabs (`.ag-cs-tab-wrap` in agents.css). */
export const TAB_ROW = { least: 112, gap: 4, more: 88 } as const;

/**
 * The pages that have a tab in a row `room` px wide, in their order: all of them when they fit,
 * the page shown at its own width (`shownWidth`) and the others at their narrowest; else as many
 * as fit beside the menu of the rest (`more`, its width as drawn once it is there), the page
 * shown always among them. No tab is cut at the row's end: a page with no room is in the menu,
 * whole.
 */
export function tabsInRow(
  ids: readonly string[],
  shown: string,
  shownWidth: number,
  room: number,
  more: number = TAB_ROW.more,
): readonly string[] {
  const { least, gap } = TAB_ROW;
  const others = ids.filter((id) => id !== shown);
  if (shownWidth + others.length * (least + gap) <= room) return ids;
  const fit = Math.max(0, Math.floor((room - more - shownWidth) / (least + gap)));
  const kept = new Set([shown, ...others.slice(0, fit)]);
  return ids.filter((id) => kept.has(id));
}
