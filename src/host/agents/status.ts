import type {
  ActivityKind,
  Agent,
  AgentAbility,
  AgentQuestion,
  AgentStatus,
  AgentTool,
} from '../../shared/agents';
import type { BrowserTab } from '../../shared/browser';
import type { ItemOp, ProviderLimits, ProviderStatus, Thread } from '../../shared/sessions';

/** The app's words for what an agent cannot use, in the person's language. */
export interface AbilityWords {
  readonly abilityNoTool: string;
  readonly abilityTurnedOff: string;
  readonly abilityBrowserOutside: string;
  readonly abilityNoTools: (tool: string) => string;
  readonly abilityNoInstructions: (tool: string) => string;
}

/**
 * What an agent can really use on its current tool, with the reason for what it cannot: the
 * tool's own reason as the tool gave it, the app's in the person's language otherwise.
 */
export function abilitiesOf(
  agent: Agent,
  provider: ProviderStatus | null,
  browserAvailable: boolean,
  words: AbilityWords,
): AgentAbility[] {
  const has = (capability: 'tools' | 'instructions') =>
    provider?.capabilities.includes(capability) === true;
  const missing = (capability: 'tools' | 'instructions'): string =>
    provider === null
      ? words.abilityNoTool
      : (provider.missing[capability] ??
        provider.reason ??
        (capability === 'tools'
          ? words.abilityNoTools(provider.name)
          : words.abilityNoInstructions(provider.name)));
  const tool = (id: AgentTool, extra: string | null = null): AgentAbility => {
    if (!agent.tools[id]) {
      return { id, available: false, reason: words.abilityTurnedOff };
    }
    if (!has('tools')) return { id, available: false, reason: missing('tools') };
    if (extra !== null) return { id, available: false, reason: extra };
    return { id, available: true, reason: null };
  };
  return [
    {
      id: 'instructions',
      available: has('instructions'),
      reason: has('instructions') ? null : missing('instructions'),
    },
    has('tools')
      ? { id: 'person', available: true, reason: null }
      : { id: 'person', available: false, reason: missing('tools') },
    tool('memory'),
    tool('browser', browserAvailable ? null : words.abilityBrowserOutside),
    tool('routines'),
    tool('agents'),
    tool('apps'),
  ];
}

export interface StatusSources {
  agent(id: string): Agent | null;
  /** The agent's conversations that are not archived. */
  threads(agentId: string): readonly Thread[];
  provider(id: string): ProviderStatus | null;
  limits(providerId: string): ProviderLimits | null;
  /** Questions waiting for the person, oldest first. */
  questions(agentId: string): readonly AgentQuestion[];
  /** Tabs of the agent's browser; empty without a browser. */
  tabs(agentId: string): readonly BrowserTab[];
  browserAvailable(): boolean;
  /** The app's words, in the person's language now. */
  words(): AbilityWords;
  /**
   * Whether a conversation's failed turn (`null`: not known) was a task of the chief of staff's
   * that is no longer this agent's to answer for: its plan follows it, or it was handed on.
   */
  chiefsFailure?(agentId: string, threadId: string, turnId: string | null): boolean;
  /** The failed turn a conversation ends in, read from what is kept: known again after a restart. */
  lastFailure?(threadId: string): TurnFailure | null;
}

/** The failed turn a conversation ends in. */
export interface TurnFailure {
  readonly turnId: string | null;
  /** The end of that turn in the conversation. */
  readonly itemId: string;
  readonly at: number;
  readonly error: string | null;
}

interface Activity {
  readonly kind: ActivityKind;
  readonly text: string | null;
  readonly itemId: string;
}

/**
 * Each agent's one state, by priority: paused, waiting, working, limited,
 * failed, done-unread, idle. A pause and a plan limit carry the failure they
 * stand in front of (`failed`, `error`). Recomputed for one agent when something about
 * it changes; published only when it differs.
 */
export class StatusTracker {
  readonly #sources: StatusSources;
  readonly #emit: (status: AgentStatus) => void;
  readonly #last = new Map<string, string>();
  readonly #activity = new Map<string, Activity>();
  /** The turn a conversation last failed in, while it is the last turn; `null`: none is kept. */
  readonly #failures = new Map<string, TurnFailure | null>();
  /** The conversations whose tool asks the person a question right now, by the request's item. */
  readonly #asks = new Map<string, string>();

  constructor(sources: StatusSources, emit: (status: AgentStatus) => void) {
    this.#sources = sources;
    this.#emit = emit;
  }

  /** Follows what a conversation is doing from its item changes. */
  items(threadId: string, ops: readonly ItemOp[]): boolean {
    let changed = false;
    for (const op of ops) {
      if (op.op === 'append') continue;
      const item = op.item;
      const current = this.#activity.get(threadId);
      if (item.kind === 'tool') {
        if (item.tool.status === 'running') {
          this.#activity.set(threadId, {
            kind: item.tool.category,
            text: item.tool.title === '' ? item.tool.name : item.tool.title,
            itemId: item.id,
          });
          changed = true;
        } else if (current?.itemId === item.id) {
          this.#activity.delete(threadId);
          changed = true;
        }
      } else if (item.kind === 'text' || item.kind === 'reasoning') {
        const kind: ActivityKind = item.kind === 'text' ? 'writing' : 'thinking';
        if (item.streaming && current?.kind !== kind) {
          this.#activity.set(threadId, { kind, text: null, itemId: item.id });
          changed = true;
        } else if (!item.streaming && current?.itemId === item.id) {
          this.#activity.delete(threadId);
          changed = true;
        }
      } else if (item.kind === 'request') {
        // A tool's own question is answered; anything else it waits for is allowed or denied.
        const asks = item.request.state === 'pending' && item.request.type === 'question';
        if (asks && this.#asks.get(threadId) !== item.id) {
          this.#asks.set(threadId, item.id);
          changed = true;
        } else if (!asks && this.#asks.get(threadId) === item.id) {
          this.#asks.delete(threadId);
          changed = true;
        }
      } else if (item.kind === 'turnEnd') {
        this.#activity.delete(threadId);
        this.#asks.delete(threadId);
        if (item.summary.status === 'failed') {
          this.#failures.set(threadId, {
            turnId: item.turnId,
            itemId: item.id,
            at: item.at,
            error: item.summary.error,
          });
        } else this.#failures.delete(threadId);
        changed = true;
      }
    }
    return changed;
  }

  forgetThread(threadId: string): void {
    this.#activity.delete(threadId);
    this.#failures.delete(threadId);
    this.#asks.delete(threadId);
  }

  /** The failed turn a conversation ends in, while it is its last. */
  failureOf(threadId: string): TurnFailure | null {
    const known = this.#failures.get(threadId);
    if (known !== undefined) return known;
    const kept = this.#sources.lastFailure?.(threadId) ?? null;
    this.#failures.set(threadId, kept);
    return kept;
  }

  /** What the conversation's last failed turn said, while it is the last turn. */
  errorOf(threadId: string): string | null {
    return this.#failures.get(threadId)?.error ?? null;
  }

  forget(agentId: string): void {
    this.#last.delete(agentId);
  }

  get(agentId: string): AgentStatus | null {
    return this.compute(agentId);
  }

  /** Recomputes and publishes when it changed. */
  update(agentId: string): void {
    const status = this.compute(agentId);
    if (status === null) return;
    const key = JSON.stringify(status);
    if (this.#last.get(agentId) === key) return;
    this.#last.set(agentId, key);
    this.#emit(status);
  }

  compute(agentId: string): AgentStatus | null {
    const s = this.#sources;
    const agent = s.agent(agentId);
    if (agent === null) return null;
    const threads = s.threads(agentId);
    const busy = threads.filter((t) => t.state === 'running' || t.state === 'waiting');
    const tabs = agent.tools.browser ? s.tabs(agentId) : [];
    const takeOver = tabs.find((tab) => tab.request !== null) ?? null;
    const question = s.questions(agentId)[0] ?? null;
    const waitingThread = threads.find((t) => t.state === 'waiting') ?? null;
    // What a tool was asking when the app closed waits for the person as it did.
    const left = threads.find((t) => t.lapsed != null) ?? null;
    const limits = s.limits(agent.providerId);
    const failedThread =
      threads.find(
        (t) =>
          t.state === 'failed' &&
          s.chiefsFailure?.(agentId, t.id, this.failureOf(t.id)?.turnId ?? null) !== true,
      ) ?? null;
    const unread = threads.find((t) => t.unread) ?? null;
    const base: AgentStatus = {
      agentId,
      state: 'idle',
      activity: null,
      activityKind: null,
      waitingFor: null,
      threadId: null,
      questionId: null,
      tabId: null,
      failed: false,
      error: null,
      resetsAt: null,
      browserInUse: tabs.length > 0,
      running: busy.length,
      abilities: abilitiesOf(agent, s.provider(agent.providerId), s.browserAvailable(), s.words()),
    };
    // A pause and a plan limit stand in front of a failed turn; neither hides it.
    const failure =
      failedThread === null
        ? null
        : {
            failed: true,
            threadId: failedThread.id,
            error: this.failureOf(failedThread.id)?.error ?? null,
          };
    if (agent.paused) return { ...base, ...failure, state: 'paused' };
    if (question !== null) {
      return {
        ...base,
        state: 'waiting',
        // An approval is allowed or denied, as a request in a conversation is.
        waitingFor: question.kind === 'approval' ? 'review' : 'answer',
        threadId: question.threadId,
        questionId: question.id,
      };
    }
    if (takeOver !== null) {
      return {
        ...base,
        state: 'waiting',
        waitingFor: 'takeOver',
        tabId: takeOver.id,
        ...(takeOver.request?.lapsed === true ? { lapsed: true } : {}),
      };
    }
    if (waitingThread !== null) {
      return {
        ...base,
        state: 'waiting',
        waitingFor: this.#asks.has(waitingThread.id) ? 'answer' : 'review',
        threadId: waitingThread.id,
      };
    }
    if (left !== null) {
      return {
        ...base,
        state: 'waiting',
        waitingFor: left.lapsed?.type === 'question' ? 'answer' : 'review',
        threadId: left.id,
        lapsed: true,
      };
    }
    const working = busy[0] ?? null;
    if (working !== null) {
      const activity = this.#activity.get(working.id) ?? null;
      const browsing = tabs.find((tab) => tab.agent?.action != null) ?? null;
      return {
        ...base,
        state: 'working',
        threadId: working.id,
        activity: activity?.text ?? browsing?.agent?.action ?? null,
        activityKind: activity?.kind ?? (browsing === null ? null : 'browser'),
      };
    }
    if (limits?.state === 'reached') {
      const resets = limits.windows
        .filter((w) => w.usedPercent >= 100 && w.resetsAt !== null)
        .map((w) => w.resetsAt as number);
      return {
        ...base,
        ...failure,
        state: 'limited',
        resetsAt: resets.length === 0 ? null : Math.max(...resets),
      };
    }
    if (failure !== null) return { ...base, ...failure, state: 'failed' };
    if (unread !== null) return { ...base, state: 'doneUnread', threadId: unread.id };
    return base;
  }
}
