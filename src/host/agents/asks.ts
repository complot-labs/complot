/**
 * How an agent's tools ask the person (a site to open, an action on a page,
 * a purchase, an app's acting tool), and what the agent is told meanwhile.
 *
 * One ask for one thing: the same request while one is open joins it. The ask
 * is the person's until they answer or stop the work that asked; a tool call
 * cannot wait that long (a coding tool gives up on a call after about a
 * minute), so after a bounded wait the call returns and the model is told, in
 * plain words, that the person has not answered, that it must not try again,
 * and that the answer will arrive as its next message. When the answer comes,
 * the agent is woken with it and goes on with the same work; a denial reaches
 * it too, so it can say what it will do instead.
 */
import { createHash } from 'node:crypto';
import type { AgentQuestion } from '../../shared/agents';
import { ASK_DENIED, ASK_WAITING, LATE_ALLOWED, LATE_ANSWERED } from '../../shared/asks';
import { siteName } from '../../shared/browser';
import type { PersonRequest, ToolDetail } from '../../shared/sessions';
import { argumentLines } from '../../shared/wording';
import type { ApprovalHandler, ApprovalRequest } from '../tools/types';
import { ToolError } from '../tools/types';
import type { ApproveResult, Questions } from './questions';
import type { agentStrings } from './strings';
import { DEFAULT_WAIT_MS } from './toolsets';

type Words = (typeof agentStrings)['en'];

/** How long a call waits for the person, from the agent toolsets' options (tests shorten it). */
export function waitOf(options: Readonly<Record<string, unknown>>): number {
  const person = options.person as { readonly waitMs?: unknown } | undefined;
  return typeof person?.waitMs === 'number' ? person.waitMs : DEFAULT_WAIT_MS;
}

/** An app's acting tool: its arguments as labelled lines in words, never its raw input. */
export function appDetail(request: ApprovalRequest, words: Words): ToolDetail | null {
  if (request.input !== undefined) {
    const args = argumentLines(
      request.input,
      { yes: words.yes, no: words.no },
      words.argumentLabel,
    );
    return { type: 'fields', fields: args.lines, hidden: args.hidden };
  }
  return request.detail === null ? null : { type: 'generic', input: request.detail, output: null };
}

/**
 * What joins two asks: the tool's own key, or else the title, the site and the input (an app's
 * two different mails are two asks; the same mail asked again is one). All of the input counts:
 * past the first `INPUT_KEPT` characters by its digest, so the key stays short.
 */
export function askKey(request: ApprovalRequest): string {
  if (request.key !== undefined) return request.key;
  const input = JSON.stringify(request.input ?? null);
  const rest =
    input.length > INPUT_KEPT ? `#${createHash('sha256').update(input).digest('hex')}` : '';
  return `${request.title}\n${request.origin ?? ''}\n${input.slice(0, INPUT_KEPT)}${rest}`;
}

const INPUT_KEPT = 2000;

/**
 * The card the person sees: the title, the detail, and Allow · Always allow <site> · Deny. A
 * site is named by its host (`siteName`); its full address is on hover. A purchase moves
 * money: no choice of it is the one Enter takes.
 */
export function approvalCard(
  request: ApprovalRequest,
  words: Words,
  detail: (request: ApprovalRequest) => ToolDetail | null,
): PersonRequest {
  const always =
    request.kind !== 'spend' && request.site !== undefined && request.site !== null
      ? [
          {
            id: 'allowForSite',
            label: words.allowSiteAlways(siteName(request.site)),
            role: 'allowAlways' as const,
          },
        ]
      : [];
  return {
    id: '',
    type: 'approval',
    title: request.title,
    detail: detail(request),
    questions: [],
    choices: [
      { id: 'allow', label: words.allow, role: 'allow' },
      ...always,
      { id: 'deny', label: words.deny, role: 'deny', dismisses: true },
    ],
    state: 'pending',
    answeredWith: null,
    ...(request.address === undefined || request.address === null
      ? {}
      : { address: request.address }),
    ...(request.kind === 'spend' ? { money: true } : {}),
  };
}

/**
 * A purchase's card lines: what the title does not say already (it says the total and the
 * seller once). The item as the agent read it on the page, and the page by its site's name.
 */
export function spendDetail(input: unknown, words: Words): ToolDetail | null {
  if (typeof input !== 'object' || input === null) return null;
  const o = input as Record<string, unknown>;
  const line = (label: string, value: unknown) =>
    typeof value === 'string' && value.trim() !== '' ? [{ label, value: value.trim() }] : [];
  return {
    type: 'fields',
    fields: [
      ...line(words.spendItem, o.item),
      ...line(words.spendPage, typeof o.page === 'string' ? siteName(o.page) : null),
    ],
    hidden: 0,
  };
}

const quoted = (title: string): string => `"${title.replace(/\s+/g, ' ').trim().slice(0, 200)}"`;

/** For the model, when its call cannot wait longer: plain, short, and final. */
export function waitingText(title: string): string {
  return `${ASK_WAITING} they have not answered ${quoted(title)} yet. It was not done. Do not call this again and do not try another way. Their answer will arrive as your next message. End your turn now with one short sentence that tells them what you are waiting for.`;
}

/** For the model, when the person said no. */
export function deniedText(title: string, note: string | null): string {
  const said = note === null || note.trim() === '' ? '' : ` They said: "${note.trim()}".`;
  return `${ASK_DENIED} ${quoted(title)}. It was not done.${said} Do not try it again or another way. Tell them in one short sentence what you will do instead.`;
}

/** What the agent is told when the person answered after its call had returned. */
export function lateAnswerText(
  question: AgentQuestion,
  choiceId: string,
  note: string | null,
): string {
  const title = quoted(question.text);
  if (choiceId === 'deny')
    return `${LATE_ANSWERED} ${title} was answered. ${deniedText(question.text, note)}`;
  const always = choiceId === 'allowForSite' ? ' They allowed it always on that site.' : '';
  if (question.request?.money === true) {
    return `${LATE_ALLOWED} ${title}. Make the one final action that places it on that page now, within two minutes; do not ask for it again.`;
  }
  return `${LATE_ALLOWED} ${title}.${always} Go on with the work you were doing: do that now; it will not be asked again.`;
}

/** Tasks whose answers are kept at once; the oldest is let go past it. */
const TASKS_KEPT = 200;

/**
 * What the person allowed within one task, shared by every conversation working on it: the
 * one it started in and the agents it was handed to (`taskOf`). Only a `repeatable` request
 * is kept, so the same question is never asked twice in a task; acting for the person asks
 * each time.
 */
export class TaskAllowances {
  readonly #byTask = new Map<string, Set<string>>();

  has(task: string, key: string): boolean {
    return this.#byTask.get(task)?.has(key) === true;
  }

  add(task: string, key: string): void {
    const keys = this.#byTask.get(task) ?? new Set<string>();
    keys.add(key);
    this.#byTask.delete(task);
    this.#byTask.set(task, keys);
    const oldest = this.#byTask.keys().next().value;
    if (this.#byTask.size > TASKS_KEPT && oldest !== undefined) this.#byTask.delete(oldest);
  }
}

export interface AgentApprovals {
  readonly questions: Pick<Questions, 'approve'>;
  readonly words: () => Words;
  /** How long a call waits for the person before it returns (well under a tool's own limit). */
  readonly waitMs: () => number;
  /** The card's detail for a request that is not a purchase (an app's labelled arguments). */
  readonly detail: (request: ApprovalRequest) => ToolDetail | null;
  /** The answers kept per task, and the task a conversation works on (its own id when none). */
  readonly allowances?: TaskAllowances;
  readonly taskOf?: (threadId: string) => string;
}

/**
 * The approval handler of one agent conversation: every ask goes through the
 * agent's waiting asks. A pending ask and a denial are refusals the model
 * reads; an allow lets the call go on. What the person already allowed in the
 * same task passes without a card (`TaskAllowances`).
 */
export function agentApprovals(
  deps: AgentApprovals,
  agentId: string,
  threadId: string,
): ApprovalHandler {
  return async (request, signal) => {
    const task = deps.taskOf?.(threadId) ?? threadId;
    const kept = request.repeatable === true ? deps.allowances : undefined;
    if (kept?.has(task, askKey(request)) === true) return 'allow';
    const words = deps.words();
    const detail =
      request.kind === 'spend'
        ? (_: ApprovalRequest) => spendDetail(request.input, words)
        : deps.detail;
    const result: ApproveResult = await deps.questions.approve({
      agentId,
      threadId,
      key: askKey(request),
      request: approvalCard(request, words, detail),
      origin: request.origin,
      waitMs: deps.waitMs(),
      signal,
    });
    const target = request.origin ?? null;
    if (result.state === 'pending') {
      throw new ToolError(waitingText(request.title), { denied: true, target });
    }
    if (result.choiceId === 'allow' || result.choiceId === 'allowForSite') {
      kept?.add(task, askKey(request));
      return result.choiceId;
    }
    throw new ToolError(deniedText(request.title, result.note), { denied: true, target });
  };
}
