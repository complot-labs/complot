/**
 * Plain words for what an agent does with the app's own tools.
 *
 * A coding tool names a call by its server and tool (`complot-browser.navigate`,
 * or its own spelling of the same). Those identifiers belong in a step's
 * opened detail; the row, the activity line and the roster say what happened:
 * "Opened example.com", "Asked you: Which color?", "Remembered …". A call to
 * anything else (the coding tool's own tools, a connected app) keeps the words
 * its tool gave it.
 */
import { type AgentQuestion, APPROVAL_PASSED, type Delegation } from '../../../shared/agents';
import { approvalAnswered, askedThePerson, PURCHASE_ALLOWED } from '../../../shared/asks';
import { NO_CREDENTIALS, siteName } from '../../../shared/browser';
import type { Item } from '../../../shared/sessions';
import { appServerName } from '../../../shared/tools';
import { actionName } from '../../../shared/wording';
import type { AgentsStrings } from './strings';

export interface OwnCall {
  readonly toolset: string;
  readonly tool: string;
}

const PREFIX = appServerName('');

/** The toolsets the app gives its agents, and the tools whose bare name alone is telling. */
const TOOLSETS: Readonly<Record<string, readonly string[]>> = {
  browser: [
    'tabs',
    'navigate',
    'read',
    'find',
    'text',
    'click',
    'hover',
    'type',
    'press',
    'select',
    'scroll',
    'drag',
    'wait',
    'screenshot',
    'upload',
    'evaluate',
    'ask_person',
  ],
  person: ['ask', 'notify'],
  memory: ['remember', 'recall', 'forget'],
  routines: [
    'list_routines',
    'create_routine',
    'update_routine',
    'pause_routine',
    'delete_routine',
    'suggest_routine',
    'end_routine',
  ],
  // A watch on a page, an address or an app's tool, kept by the agent as it keeps its routines.
  watches: ['list_watches', 'watch_page', 'watch_address', 'watch_app', 'stop_watch'],
  agents: [
    'list_agents',
    'send_message',
    'create_agent',
    'assign',
    'mention',
    'delegations',
    'propose_agent',
    'propose_team',
    'team_status',
    'team_digest',
  ],
  // The chief's plans, and work handed to Code.
  plan: ['plan', 'change_plan'],
  code: ['work_in_code'],
};

/** Names that say which toolset they belong to without the server in front. */
const BARE: ReadonlyMap<string, string> = new Map(
  Object.entries(TOOLSETS).flatMap(([toolset, tools]) =>
    tools
      // Words any tool might use for something of its own stay out.
      .filter(
        (tool) =>
          ![
            'read',
            'find',
            'text',
            'type',
            'wait',
            'select',
            'assign',
            'mention',
            'delegations',
            'plan',
          ].includes(tool),
      )
      .map((tool) => [tool, toolset] as const),
  ),
);

/**
 * The app's own tool a name stands for, in any spelling a coding tool gives it:
 * `<server>.<tool>`, `<server>__<tool>`, `<server>/<tool>`, with or without a
 * prefix of the coding tool's own in front. `null` for anything else.
 */
export function ownCall(name: string): OwnCall | null {
  const at = name.indexOf(PREFIX);
  if (at < 0) return null;
  const rest = name.slice(at + PREFIX.length);
  const cut = rest.search(/[._/:]/);
  if (cut <= 0) return null;
  const toolset = rest.slice(0, cut);
  const tool = rest.slice(cut).replace(/^[._/:]+/, '');
  if (!(toolset in TOOLSETS) || tool === '') return null;
  return { toolset, tool };
}

/**
 * A bare name the browser's own tools use (`wait`, `scroll`): what a page
 * says the agent is doing on it, so it is the browser's even when the word is
 * one any tool might use.
 */
export function browserAction(name: string): OwnCall | null {
  const tool = name.trim();
  return TOOLSETS.browser?.includes(tool) === true ? { toolset: 'browser', tool } : null;
}

/** The same for a bare tool name (`navigate`, `ask`), where a tool shows only that. */
export function bareCall(name: string): OwnCall | null {
  const toolset = BARE.get(name.trim());
  return toolset === undefined ? null : { toolset, tool: name.trim() };
}

export interface CallWords {
  /** What was done: "Opened", "Asked you". */
  readonly name: string;
  /** What it was done to, when the call says it: a site, the question, a name. */
  readonly target: string | null;
  /** It runs only to wait for the person: no working mark, no seconds. */
  readonly waits?: boolean;
  /** Said at its end in place of its outcome: `null` when the words already say it failed. */
  readonly result?: null;
}

type Input = Readonly<Record<string, unknown>>;

function inputOf(json: string | null | undefined): Input {
  if (json === null || json === undefined || json.trim() === '') return {};
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Input)
      : {};
  } catch {
    return {};
  }
}

const SPACE = /\s+/g;

/** A routine's or a watch's id, as the tools take it: never words for the person. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/iu;

function words(value: unknown, most = 120): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(SPACE, ' ').trim();
  if (line === '') return null;
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

/** A page's address as a person names the place, the same everywhere (`siteName`). */
export function siteOf(address: unknown): string | null {
  const text = words(address, 400);
  return text === null ? null : siteName(text);
}

/** What a toolset's work is called while it happens. */
export function doingWords(call: OwnCall, s: AgentsStrings): string {
  switch (call.toolset) {
    case 'browser':
      return call.tool === 'ask_person' ? s.doingAsk : s.doingBrowser;
    case 'person':
      return call.tool === 'notify' ? s.doingNotify : s.doingAsk;
    case 'memory':
      return call.tool === 'remember' ? s.doingRemember : s.doingMemory;
    case 'routines':
      return call.tool === 'suggest_routine' ? s.doingPropose : s.doingRoutines;
    case 'watches':
      return s.doingWatches;
    case 'agents':
      if (call.tool === 'assign') return s.doingAssign;
      if (call.tool === 'propose_agent' || call.tool === 'propose_team') return s.doingPropose;
      return s.doingAgents;
    case 'plan':
      return s.doingPlan;
    case 'code':
      return s.doingWorkInCode;
    default:
      return s.actWorking;
  }
}

/** "Searched the page for First order", "Buscó «Primer pedido» en la página". */
function found(name: string, alone: string, query: unknown, s: AgentsStrings): CallWords {
  const said = words(query);
  return said === null ? { name: alone, target: null } : { name, target: s.findTarget(said) };
}

/**
 * What a call that failed did not do, in words that never claim it happened: "Could not open
 * shop.test". `null` for an act with no such words: it keeps its own and says Failed.
 */
function failedWords(call: OwnCall, input: Input, s: AgentsStrings): CallWords | null {
  const only = (name: string): CallWords => ({ name, target: null });
  const on = (name: string, target: unknown): CallWords => ({ name, target: words(target) });
  switch (`${call.toolset}.${call.tool}`) {
    case 'browser.navigate':
      if (input.action === 'back') return only(s.failBack);
      if (input.action === 'forward') return only(s.failForward);
      if (input.action === 'reload') return only(s.failReload);
      return siteOf(input.url) === null
        ? only(s.failOpenPage)
        : { name: s.failOpen, target: siteOf(input.url) };
    case 'browser.tabs':
      if (input.action === 'new') return only(s.failTabNew);
      if (input.action === 'close') return only(s.failTabClose);
      if (input.action === 'switch') return only(s.failTabSwitch);
      return only(s.failTabs);
    case 'browser.read':
    case 'browser.text':
      return only(s.failReadPage);
    case 'browser.find':
      return found(s.failFind, s.failFindPage, input.query, s);
    case 'browser.click':
      return only(s.failClick);
    case 'browser.hover':
      return only(s.failHover);
    case 'browser.type':
      return only(s.failType);
    case 'browser.press':
      return on(s.failPress, input.key);
    case 'browser.select':
      return only(s.failSelect);
    case 'browser.scroll':
      return only(s.failScroll);
    case 'browser.drag':
      return only(s.failDrag);
    case 'browser.wait':
      return only(s.failWait);
    case 'browser.screenshot':
      return only(s.failLook);
    case 'browser.upload':
      return only(s.failUpload);
    case 'browser.evaluate':
      return only(s.failScript);
    case 'memory.remember':
      return only(s.failRemember);
    case 'memory.recall':
      return on(s.failRecall, input.query);
    default:
      return null;
  }
}

/** What a finished call did, in a few words and its target. Typed text is never shown. */
function didWords(call: OwnCall, input: Input, s: AgentsStrings): CallWords {
  const only = (name: string): CallWords => ({ name, target: null });
  // Words that lead to their target ("Ended a routine ·") lose the dot when there is none.
  const on = (name: string, target: unknown): CallWords => {
    const said = words(target);
    return { name: said === null ? unmarked(name) : name, target: said };
  };
  switch (`${call.toolset}.${call.tool}`) {
    case 'browser.navigate':
      if (input.action === 'back') return only(s.didBack);
      if (input.action === 'forward') return only(s.didForward);
      if (input.action === 'reload') return only(s.didReload);
      return { name: s.didOpen, target: siteOf(input.url) };
    case 'browser.tabs':
      if (input.action === 'new') return only(s.didTabNew);
      if (input.action === 'close') return only(s.didTabClose);
      if (input.action === 'switch') return only(s.didTabSwitch);
      return only(s.didTabs);
    case 'browser.read':
    case 'browser.text':
      return only(s.didReadPage);
    case 'browser.find':
      return found(s.didFind, s.didFindPage, input.query, s);
    case 'browser.click':
      return only(s.didClick);
    case 'browser.hover':
      return only(s.didHover);
    case 'browser.type':
      return only(s.didType);
    case 'browser.press':
      return on(s.didPress, input.key);
    case 'browser.select':
      return only(s.didSelect);
    case 'browser.scroll':
      return only(s.didScroll);
    case 'browser.drag':
      return only(s.didDrag);
    case 'browser.wait':
      return only(s.didWait);
    case 'browser.screenshot':
      return only(s.didLook);
    case 'browser.upload':
      return only(s.didUpload);
    case 'browser.evaluate':
      return only(s.didScript);
    case 'browser.request_purchase':
      return on(s.didPay, input.total);
    case 'browser.ask_person':
      return on(s.didAskTakeOver, input.reason ?? input.text);
    case 'person.ask':
      return on(s.didAsk, input.question);
    case 'person.notify':
      return on(s.didNotify, input.text);
    case 'memory.remember':
      return on(s.didRemember, input.text);
    case 'memory.recall':
      return on(s.didRecall, input.query);
    case 'memory.forget':
      return only(s.didForget);
    case 'routines.list_routines':
      return only(s.didRoutines);
    case 'routines.create_routine':
      return on(s.didRoutineCreate, input.name);
    case 'routines.update_routine':
      return on(s.didRoutineUpdate, input.name);
    case 'routines.pause_routine':
      return only(s.didRoutinePause);
    case 'routines.delete_routine':
      return only(s.didRoutineDelete);
    case 'agents.list_agents':
      return only(s.didAgents);
    case 'agents.send_message':
      return on(s.didMessage, input.to);
    case 'agents.create_agent':
      return on(s.didAgentCreate, input.name);
    case 'agents.assign':
      return on(input.follow_up === true ? s.didFollowUp : s.didAssign, input.agent);
    case 'agents.answer_question':
      return on(s.didAnswerFor, input.agent);
    case 'agents.read_agent':
      return on(s.didReadAgent, input.agent);
    case 'agents.mention':
      return on(s.didMention, input.agent);
    case 'agents.delegations':
      return only(s.didDelegations);
    case 'agents.propose_agent':
      return on(s.didProposeAgent, input.name);
    case 'agents.propose_team':
      return only(s.didProposeTeam);
    case 'routines.suggest_routine':
      return on(s.didSuggestRoutine, input.name);
    case 'routines.end_routine':
      // Its id or its name; an id is never shown.
      return on(s.didRoutineEnd, ID.test(String(input.id ?? '')) ? null : (input.id ?? input.name));
    case 'plan.plan':
      return on(s.didPlan, input.goal);
    case 'plan.change_plan':
      return only(s.didChangePlan);
    case 'code.work_in_code':
      return on(s.didWorkInCode, input.title ?? input.project);
    case 'agents.team_status':
      return only(s.didTeamStatus);
    case 'agents.team_digest':
      return only(s.didTeamDigest);
    case 'watches.watch_page':
    case 'watches.watch_app':
      return on(s.didWatchStart, input.name ?? input.app);
    case 'watches.watch_address':
      return { name: s.didWatchStart, target: words(input.name) ?? siteOf(input.url) };
    case 'watches.list_watches':
      return only(s.didWatches);
    case 'watches.stop_watch':
      return on(s.didWatchEnd, input.id);
    default:
      return only(doingWords(call, s));
  }
}

/** The part of a tool call these words are made from. */
export interface CallLike {
  readonly name: string;
  readonly status: 'running' | 'done' | 'failed' | 'denied';
  readonly detail: {
    readonly type: string;
    readonly input?: string;
    readonly output?: string | null;
  } | null;
}

/** One line of an opened step: what it is, and the words. */
export interface SaidLine {
  readonly label: string;
  readonly text: string;
}

/** The field of a call's input that says what was sent, by tool. What is typed into a page never is. */
const SENT: Readonly<Record<string, string>> = {
  'agents.send_message': 'text',
  'agents.assign': 'task',
  'agents.create_agent': 'role',
  'memory.remember': 'text',
  'memory.recall': 'query',
  'person.ask': 'question',
  'person.notify': 'text',
  'browser.navigate': 'url',
  'browser.find': 'query',
  'browser.press': 'key',
  'browser.ask_person': 'reason',
};

/**
 * The tools whose result is written for the person to read as well, and how it is made
 * plain: a memory found comes with an id to forget it by, which is the tool's business.
 * The rest return sentences for the model ("do not wait for it", a delegation's id) or
 * what their card under the step already says (a message's reply).
 */
const CAME_BACK: Readonly<Record<string, (text: string) => string>> = {
  'agents.list_agents': (text) => text,
  'agents.team_status': (text) => text,
  'memory.recall': (text) =>
    text
      .split('\n')
      .map((line) => line.replace(/^\[[^\]]*\]\s*(\([^)]*\)\s*)?/, ''))
      .join('\n'),
  'person.ask': (text) => text,
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Text a person can read as it is: no braces of a data format, no identifier of a tool or a record. */
function readable(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed !== '' &&
    !/^[[{]/.test(trimmed) &&
    !trimmed.includes('mcp__') &&
    !trimmed.includes(appServerName('')) &&
    !UUID.test(trimmed)
  );
}

/**
 * What a step of the app's own tools says when it is opened: what was sent and what came
 * back, in words, each under its label. Empty when there is nothing more to say than the
 * row: the step then does not open. Never the tool's identifier, never its input as data.
 */
export function callSaid(call: CallLike, s: AgentsStrings): readonly SaidLine[] {
  const own = ownCall(call.name);
  if (own === null || call.detail?.type !== 'generic') return [];
  const key = `${own.toolset}.${own.tool}`;
  const lines: SaidLine[] = [];
  const field = SENT[key];
  const sent = field === undefined ? null : inputOf(call.detail.input)[field];
  if (typeof sent === 'string' && sent.trim() !== '') {
    lines.push({ label: s.saidSent, text: sent.trim() });
  }
  const output = call.detail.output ?? null;
  if (output !== null && call.status !== 'running') {
    const plain = call.status === 'failed' ? output : (CAME_BACK[key]?.(output) ?? null);
    if (plain !== null && readable(plain)) lines.push({ label: s.saidBack, text: plain.trim() });
  }
  return lines;
}

/**
 * The words of a step's row when the call is to one of the app's own tools;
 * `null` leaves the row as the coding tool wrote it.
 */
export function callWords(call: CallLike, s: AgentsStrings): CallWords | null {
  const own = ownCall(call.name);
  if (own === null) return null;
  const input = inputOf(call.detail?.type === 'generic' ? call.detail.input : null);
  // An approval the chief was asked to give goes to the person: said as that, never as a failure.
  const output = call.detail?.type === 'generic' ? (call.detail.output ?? '') : '';
  if (
    own.toolset === 'agents' &&
    own.tool === 'answer_question' &&
    call.status === 'done' &&
    output.includes(APPROVAL_PASSED)
  ) {
    return { name: s.didPassApproval(words(input.agent) ?? ''), target: null };
  }
  const did = didWords(own, input, s);
  // Failed, it did not happen: the row says what it could not do, and nothing says Failed
  // beside that. An act with no such words keeps its own and its Failed.
  const failed = call.status === 'failed' ? failedWords(own, input, s) : null;
  if (failed !== null) return { ...failed, result: null };
  // While it runs it has not happened yet: the row says what is being done, and to what.
  const said = call.status === 'running' ? { name: doingWords(own, s), target: did.target } : did;
  // What these are about stands right under the row, in the card or the line the call
  // leaves (the question, what was remembered, the offer): the row says the act alone.
  const row = SAID_BELOW.has(`${own.toolset}.${own.tool}`)
    ? { name: unmarked(said.name), target: null }
    : said;
  // A call that waits for the person works on nothing while it waits.
  return call.status === 'running' && WAITS_FOR_PERSON.has(`${own.toolset}.${own.tool}`)
    ? { ...row, waits: true }
    : row;
}

const WAITS_FOR_PERSON: ReadonlySet<string> = new Set(['person.ask', 'browser.ask_person']);

const SAID_BELOW: ReadonlySet<string> = new Set([
  'person.ask',
  'memory.remember',
  'agents.propose_agent',
  'agents.propose_team',
  'routines.suggest_routine',
]);

/** The notice a call leaves right under itself, by the subject it carries. */
const LEAVES: Readonly<Record<string, string>> = {
  'memory.remember': 'memory',
  'agents.propose_agent': 'proposal',
  'agents.propose_team': 'proposal',
  'routines.suggest_routine': 'proposal',
  'agents.send_message': 'message',
  'agents.assign': 'delegation',
  'agents.create_agent': 'agentMade',
  'plan.plan': 'goal',
  'code.work_in_code': 'codeWork',
};

/**
 * Calls whose card stands under them from the moment they start, whatever happens next: a
 * message to another agent is that card (to whom, the words, the reply or why there is
 * none), never a step folded among the others.
 */
const CARD_FROM_THE_START: ReadonlySet<string> = new Set(['agents.send_message']);

/**
 * Calls whose event stands under them once they end, refused too: a task handed over is its
 * event, which says "Not taken · …" when the other agent could not take it.
 */
const EVENT_ONCE_ENDED: ReadonlySet<string> = new Set(['agents.assign']);

/**
 * A call that left its own line or card right under itself is drawn once, as that: "Saved to
 * its memory" above "Remembered: …", or "Proposed an agent" above the card "Proposed agent",
 * is one act said twice. The step stays while it runs, when it failed (nothing stands under
 * it then, save a refused task's event) and whenever what follows it is not what it left; a
 * message's card is there in every state.
 */
export function withoutSaidTwice(items: readonly Item[]): readonly Item[] {
  const twice = (item: Item, index: number): boolean => {
    if (item.kind !== 'tool') return false;
    const own = ownCall(item.tool.name);
    if (own === null) return false;
    const key = `${own.toolset}.${own.tool}`;
    const ended =
      item.tool.status === 'done' || (item.tool.status === 'failed' && EVENT_ONCE_ENDED.has(key));
    if (!ended && !CARD_FROM_THE_START.has(key)) return false;
    const subject = LEAVES[key];
    const next = items[index + 1];
    return (
      subject !== undefined && next?.kind === 'notice' && next.notice.subject?.kind === subject
    );
  };
  return items.some(twice) ? items.filter((item, index) => !twice(item, index)) : items;
}

/**
 * An ask is said once, by its card and then its settled line. A call waiting for the
 * person's answer is drawn once, as its request card: the step still
 * running right before a pending approval is that card's act, and is not drawn above it.
 * A try of the app's own tools that asked the person (and returned before their answer,
 * or was told no) is that ask too: its card says what was asked and how it ended, so the
 * try is not drawn as a failure beside it, however often the agent tried.
 */
export function withoutAskedStep(items: readonly Item[]): readonly Item[] {
  const hidden = new Set<number>();
  items.forEach((item, at) => {
    // A settled approval is one line: the answer that woke the agent after it is not said
    // again as a bubble, nor the purchase step that answer let through.
    if (item.kind === 'user' && item.origin?.kind === 'answer' && approvalAnswered(item.text)) {
      hidden.add(at);
      return;
    }
    if (
      item.kind === 'tool' &&
      item.tool.status === 'done' &&
      ownCall(item.tool.name)?.tool === 'request_purchase' &&
      (item.tool.detail?.type === 'generic' ? (item.tool.detail.output ?? '') : '')
        .trimStart()
        .startsWith(PURCHASE_ALLOWED)
    ) {
      hidden.add(at);
      return;
    }
    if (
      item.kind === 'tool' &&
      item.tool.status === 'failed' &&
      (ownCall(item.tool.name) !== null || item.tool.name.includes(appServerName(''))) &&
      askedThePerson(item.tool.detail?.type === 'generic' ? item.tool.detail.output : null)
    ) {
      hidden.add(at);
      return;
    }
    if (item.kind !== 'request') return;
    if (item.request.type !== 'approval' || item.request.state !== 'pending') return;
    for (let before = at - 1; before >= 0; before--) {
      const earlier = items[before];
      if (earlier?.kind === 'request') break;
      if (earlier?.kind === 'tool') {
        if (earlier.tool.status === 'running') hidden.add(before);
        break;
      }
    }
  });
  return hidden.size === 0 ? items : items.filter((_, at) => !hidden.has(at));
}

/**
 * A step of the app's own browser is not drawn while it runs where the page itself is in
 * sight (the conversation beside the agent's page, large: the pill under the page says what it
 * does there) or in the person's hands (its turn waits on them: nothing should count). It is
 * drawn as soon as it is done.
 */
export function withoutRunningPageSteps(items: readonly Item[]): readonly Item[] {
  const running = (item: Item): boolean =>
    item.kind === 'tool' &&
    item.tool.status === 'running' &&
    ownCall(item.tool.name)?.toolset === 'browser';
  return items.some(running) ? items.filter((item) => !running(item)) : items;
}

/**
 * A browser call refused because it would have typed a password or a sign-in code: nothing
 * was typed, and it is not the agent's failure. Matched on the toolset's own answer, which
 * the app writes, never on a model's words.
 */
export function refusedCredential(call: CallLike): boolean {
  const own = ownCall(call.name);
  if (own === null || own.toolset !== 'browser') return false;
  if (own.tool !== 'type' && own.tool !== 'press') return false;
  return call.status !== 'running' && (call.detail?.output ?? '').includes(NO_CREDENTIALS);
}

/**
 * A request to take over a page is one act, drawn once: while it stands, its card (in the
 * dock, or the banner beside the page while the agent's computer is open) says who asks,
 * why and the one thing to do, so the step still asking ("Asking you · Please sign in…") is
 * not drawn above it as well. Once the request ended (handed back, refused) the step is the
 * record of it, "Asked you to take over".
 */
export function withoutStandingRequest(items: readonly Item[], standing: boolean): readonly Item[] {
  if (!standing) return items;
  const asking = (item: Item): boolean =>
    asksPerson(item) && item.kind === 'tool' && item.tool.status === 'running';
  return items.some(asking) ? items.filter((item) => !asking(item)) : items;
}

/** The step with which the agent asks the person to take over a page. */
function asksPerson(item: Item): boolean {
  if (item.kind !== 'tool') return false;
  const own = ownCall(item.tool.name);
  return own !== null && own.toolset === 'browser' && own.tool === 'ask_person';
}

/**
 * The same for a page asked for before the app was closed: its turn ended with the app and the
 * ask came back, so neither the step cut short nor "Stopped" under it is drawn while its card
 * stands. The last turn alone: what came after it moved the conversation on.
 */
export function withoutLapsedPage(items: readonly Item[], lapsed: boolean): readonly Item[] {
  if (!lapsed) return items;
  const step = items.findLast(asksPerson);
  const last = items.findLast((item) => item.turnId !== null)?.turnId ?? null;
  if (step === undefined || last === null || step.turnId !== last) return items;
  return items.filter(
    (item) =>
      item.turnId !== last ||
      (item !== step &&
        item.kind !== 'turnEnd' &&
        !(item.kind === 'notice' && item.notice.code === 'interrupted')),
  );
}

/** Words without the mark that leads to a target ("Asked you:" → "Asked you"). */
function unmarked(name: string): string {
  const text = name.trim();
  return text.endsWith('·') || text.endsWith(':') ? text.slice(0, -1).trimEnd() : text;
}

/**
 * A tool as a list of what was done names it: its words without the mark that
 * leads to a target, since a list keeps the target in a column of its own. A
 * tool that is not the app's is named as a step row names it: never as an identifier.
 */
export function actionWords(tool: string, s: AgentsStrings): string {
  const own = ownCall(tool) ?? bareCall(tool);
  if (own === null) return actionName(tool);
  return unmarked(didWords(own, {}, s).name);
}

/** A call with the times it ran between, as the thread holds it. */
export interface TimedCall extends CallLike {
  readonly startedAt: number;
  readonly endedAt: number | null;
}

/**
 * A call that ended as failed and whose outcome the conversation draws itself, right under
 * its row: a task the engine did not hand over (the event says "Not taken" and why), a
 * question whose wait ended while it stays open for the person (its card stands under it).
 * The row then says nothing at its end: a red "Failed" above the real reason is the wrong
 * word said twice. Matched on what the call carried and when it ran, never on a sentence.
 */
export function outcomeIsDrawn(
  call: TimedCall,
  threadId: string | null,
  delegations: Readonly<Record<string, Delegation>>,
  questions: Readonly<Record<string, AgentQuestion>>,
): boolean {
  if (call.status !== 'failed' || threadId === null) return false;
  const own = ownCall(call.name);
  if (own === null) return false;
  const input = inputOf(call.detail?.type === 'generic' ? call.detail.input : null);
  const from = call.startedAt - 1000;
  const until = (call.endedAt ?? Number.POSITIVE_INFINITY) + 1000;
  const within = (at: number): boolean => at >= from && at <= until;
  const same = (text: string, value: unknown): boolean =>
    typeof value === 'string' && value.trim() === text.trim();
  switch (`${own.toolset}.${own.tool}`) {
    case 'agents.assign':
      return Object.values(delegations).some(
        (entry) =>
          entry.state === 'refused' &&
          entry.fromThreadId === threadId &&
          same(entry.task, input.task) &&
          within(entry.createdAt),
      );
    case 'person.ask':
      return Object.values(questions).some(
        (entry) =>
          entry.threadId === threadId &&
          entry.state !== 'cancelled' &&
          same(entry.text, input.question) &&
          within(entry.askedAt),
      );
    default:
      return false;
  }
}
