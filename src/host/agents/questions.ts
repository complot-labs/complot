import type { AgentQuestion } from '../../shared/agents';
import type {
  AnswerVia,
  MessageOrigin,
  Notice,
  PersonRequest,
  RequestAnswer,
} from '../../shared/sessions';
import type { Database } from '../kernel/database';
import { ANSWER_AUDIT, type AnswerAudit, answeredByOf } from '../sessions/engine/audit';
import { chiefAnsweredForModel } from './framing';

/** What the questions need from the rest of the host. */
export interface QuestionsHost {
  /** Asks inside the thread's running turn (`sessions.ask`), and says how the answer arrived. */
  ask(
    threadId: string,
    request: PersonRequest,
    signal: AbortSignal,
  ): Promise<RequestAnswer & { readonly via?: AnswerVia }>;
  /** Sends the answer as the agent's next message. */
  deliver(threadId: string, text: string, origin: MessageOrigin): Promise<void>;
  note(threadId: string, notice: Notice, replace: string | null): string;
  /** How the thread's last turn ended, to tell a stopped turn from a finished one. */
  lastTurn(threadId: string): 'completed' | 'interrupted' | 'failed' | 'cancelled' | null;
  /**
   * Whether a turn still runs in the thread (a request can end before its
   * turn does: the person stopped it). Optional: without it, the last turn decides.
   */
  turnRunning?(threadId: string): boolean;
  emit(question: AgentQuestion): void;
  now(): number;
  readonly words: {
    open(text: string): string;
    answered(text: string, answer: string): string;
    dismissed(text: string): string;
    /** A plain question the chief of staff answered for the person. */
    answeredBy?(chief: string, text: string, answer: string): string;
  };
  /**
   * A new ask (a question or an approval, not one joined): the person hears of it once,
   * wherever they are. Optional: tests of the questions alone leave it out.
   */
  asked?(question: AgentQuestion): void;
  /** An approval answered after its call returned: what the agent is told as its next message. */
  approvalMessage?(question: AgentQuestion, choiceId: string, note: string | null): string;
  /** "Always allow" answered after its call returned: the rule is kept for the agent's browser. */
  allowSite?(agentId: string, origin: string): void;
  /**
   * A purchase allowed after its call returned: its one final action may go on that site, in
   * that conversation, without asking for it again.
   */
  allowSpend?(agentId: string, threadId: string, origin: string): void;
  /**
   * The host log, for the line every answer given outside a running turn leaves (its open
   * notice, the chief of staff); one answered inside the turn is the engine's to write.
   */
  log?(message: string, fields: Readonly<Record<string, unknown>>): void;
}

export type AskResult =
  | {
      readonly state: 'answered';
      readonly id: string;
      readonly answer: string;
      /** The chief, when it answered for the person; null when the person did. */
      readonly by: AnsweredBy | null;
    }
  | { readonly state: 'pending'; readonly id: string }
  | { readonly state: 'cancelled'; readonly id: string };

/** How an approval ended for the call that asked: a choice, or still waiting for the person. */
export type ApproveResult =
  | {
      readonly state: 'decided';
      readonly id: string;
      readonly choiceId: string;
      readonly note: string | null;
    }
  | { readonly state: 'pending'; readonly id: string };

interface Row {
  id: string;
  agent_id: string;
  thread_id: string;
  text: string;
  options: string;
  allow_text: number;
  state: string;
  answer: string | null;
  notice_item_id: string | null;
  asked_at: number;
  answered_at: number | null;
  kind: string | null;
  ask_key: string | null;
  request: string | null;
  note: string | null;
  answered_by?: string | null;
}

/** Who answered a question when it was not the person: the agent that leads the others. */
export interface AnsweredBy {
  readonly id: string;
  readonly name: string;
}

/** What an approval keeps beside its card: the site an "always" covers. */
interface Stored {
  readonly card: PersonRequest;
  readonly origin: string | null;
}

function stored(row: Row): Stored | null {
  if (row.request === null) return null;
  try {
    return JSON.parse(row.request) as Stored;
  } catch {
    return null;
  }
}

function toQuestion(row: Row): AgentQuestion {
  const kind = row.kind === 'approval' ? 'approval' : 'question';
  return {
    id: row.id,
    agentId: row.agent_id,
    threadId: row.thread_id,
    text: row.text,
    options: JSON.parse(row.options) as string[],
    allowText: row.allow_text === 1,
    state: row.state as AgentQuestion['state'],
    answer: row.answer,
    askedAt: row.asked_at,
    answeredAt: row.answered_at,
    kind,
    request: kind === 'approval' ? (stored(row)?.card ?? null) : null,
    note: row.note,
    answeredBy: row.answered_by ?? null,
  };
}

/** How an ask ended for a call still waiting on it. */
type Settled =
  | { readonly kind: 'answered'; readonly answer: string; readonly by: AnsweredBy | null }
  /** Dismissed, or the work that asked was stopped. */
  | { readonly kind: 'closed' }
  /** Its request left the turn; the ask stays open for the person. */
  | { readonly kind: 'moved' };

interface Live {
  readonly settle: (settled: Settled) => void;
  readonly answered: Promise<Settled>;
  readonly controller: AbortController;
}

/** Text the agent receives as its next message when its asking call had already ended. */
export function answerMessage(question: string, answer: string): string {
  return `The person replied to what you asked earlier ("${question}"): ${answer}`;
}

/** An "Allow" given after the call that asked had returned holds this long for the agent's retry. */
export const PASS_MS = 30 * 60_000;

/**
 * Questions an agent asks the person with `ask`, and approvals its tools ask
 * for (open a site, place an order). The asking call waits a bounded time
 * (well under a coding tool's own call timeout) while the ask is a request in
 * the running turn. When the call returns first, the ask stays: as a request
 * while the turn runs, then as an open notice in the conversation. One ask
 * for one thing: asking the same again joins the open one. Its answer goes to
 * the agent as its next message, marked as the answer it was.
 */
export class Questions {
  readonly #db: Database;
  readonly #host: QuestionsHost;
  readonly #live = new Map<string, Live>();
  /** "Allow" given late, by agent and key: the agent's next try of that thing passes once. */
  readonly #passes = new Map<string, number>();
  /** Asks whose request ended while their turn still ran, by thread: the turn's end decides. */
  readonly #parked = new Map<string, Set<string>>();
  #stopped = false;

  constructor(db: Database, host: QuestionsHost) {
    this.#db = db;
    this.#host = host;
  }

  get(id: string): AgentQuestion | null {
    const row = this.#row(id);
    return row === null ? null : toQuestion(row);
  }

  list(agentId: string | null): AgentQuestion[] {
    const rows = (agentId === null
      ? this.#db.prepare('SELECT * FROM agents_questions ORDER BY asked_at DESC LIMIT 200').all()
      : this.#db
          .prepare(
            'SELECT * FROM agents_questions WHERE agent_id = ? ORDER BY asked_at DESC LIMIT 200',
          )
          .all(agentId)) as unknown as Row[];
    return rows.map(toQuestion);
  }

  /** Questions waiting for the person, oldest first. */
  pending(agentId: string): AgentQuestion[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_questions WHERE agent_id = ? AND state IN ('waiting', 'open')
         ORDER BY asked_at`,
      )
      .all(agentId) as unknown as Row[];
    return rows.map(toQuestion);
  }

  /** Every agent's questions waiting for the person, oldest first. */
  allPending(): AgentQuestion[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM agents_questions WHERE state IN ('waiting', 'open') ORDER BY asked_at",
      )
      .all() as unknown as Row[];
    return rows.map(toQuestion);
  }

  /** The notice of a question that outlived its call, once there is one. */
  noticeItem(id: string): string | null {
    return this.#noticeItem(id);
  }

  async ask(input: {
    readonly agentId: string;
    readonly threadId: string;
    readonly text: string;
    readonly options: readonly string[];
    readonly allowText: boolean;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<AskResult> {
    // Asking the same thing again (a retry after a timeout) waits on the same question.
    const same = this.#db
      .prepare(
        `SELECT * FROM agents_questions WHERE thread_id = ? AND text = ? AND kind = 'question'
           AND state IN ('waiting', 'open')
         ORDER BY asked_at DESC LIMIT 1`,
      )
      .get(input.threadId, input.text) as Row | undefined;
    if (same !== undefined) {
      const live = this.#live.get(same.id);
      if (live === undefined) return { state: 'pending', id: same.id };
      return this.#wait(same.id, live, input.waitMs, input.signal);
    }
    const allowText = input.allowText || input.options.length === 0;
    const id = this.#insert({
      agentId: input.agentId,
      threadId: input.threadId,
      text: input.text,
      options: input.options,
      allowText,
      kind: 'question',
      key: null,
      request: null,
    });
    const request: PersonRequest = {
      id: '',
      type: 'question',
      title: input.text,
      detail: null,
      questions: [
        {
          id: 'answer',
          prompt: input.text,
          options: input.options.map((label, index) => ({ id: `o${index}`, label, hint: null })),
          multiple: false,
          allowText,
        },
      ],
      choices: [],
      state: 'pending',
      answeredWith: null,
    };
    const live = this.#start(id, input.threadId, request, (answer) => {
      const picked = answer.picks.answer?.[0];
      const label = picked === undefined ? null : (input.options[Number(picked.slice(1))] ?? null);
      const text = (answer.texts?.answer ?? label ?? answer.text ?? '').trim();
      // Nothing picked and nothing typed is no answer: the question closes unanswered.
      if (text === '') this.#close(id, 'cancelled', null);
      else this.#answered(id, text, false, null, answer.via ?? 'interface');
    });
    return this.#wait(id, live, input.waitMs, input.signal);
  }

  /**
   * Asks the person to allow something (a tool's approval). One ask for one
   * thing: while an approval with the same `key` is open for this agent, this
   * call joins it instead of asking again. The ask is the person's until they
   * answer or stop the work that asked: a call that cannot wait longer returns
   * `pending`, and the answer reaches the agent as its next message.
   */
  async approve(input: {
    readonly agentId: string;
    readonly threadId: string;
    readonly key: string;
    /** The card: title, detail and choices (its id and state are the engine's). */
    readonly request: PersonRequest;
    /** The site an "Always allow" answered late is kept for. */
    readonly origin: string | null;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<ApproveResult> {
    const pass = `${input.agentId}\n${input.key}`;
    const until = this.#passes.get(pass);
    if (until !== undefined) {
      this.#passes.delete(pass);
      if (until > this.#host.now())
        return { state: 'decided', id: '', choiceId: 'allow', note: null };
    }
    const same = this.#db
      .prepare(
        `SELECT * FROM agents_questions WHERE agent_id = ? AND ask_key = ? AND kind = 'approval'
           AND state IN ('waiting', 'open')
         ORDER BY asked_at DESC LIMIT 1`,
      )
      .get(input.agentId, input.key) as Row | undefined;
    if (same !== undefined) {
      const live = this.#live.get(same.id);
      if (live === undefined) return { state: 'pending', id: same.id };
      return this.#waitApproval(same.id, live, input.waitMs, input.signal);
    }
    const card: PersonRequest = { ...input.request, id: '', state: 'pending', answeredWith: null };
    const id = this.#insert({
      agentId: input.agentId,
      threadId: input.threadId,
      text: input.request.title,
      options: [],
      allowText: false,
      kind: 'approval',
      key: input.key,
      request: { card, origin: input.origin },
    });
    const live = this.#start(id, input.threadId, card, (answer) =>
      this.#decided(
        id,
        answer.choiceId ?? 'deny',
        answer.note ?? answer.text ?? null,
        false,
        answer.via ?? 'interface',
      ),
    );
    return this.#waitApproval(id, live, input.waitMs, input.signal);
  }

  /**
   * The person answers a question (from its open notice, or while its request shows); or,
   * `by`, the chief of staff answers a plain question for them. An approval is never an
   * agent's to give.
   */
  answer(
    id: string,
    answer: string,
    by: AnsweredBy | null = null,
    via: AnswerVia = by === null ? 'interface' : 'chief',
  ): AgentQuestion {
    const question = this.#require(id);
    if (question.state !== 'waiting' && question.state !== 'open') return question;
    if (question.kind === 'approval') {
      if (by !== null) throw new Error('An approval is the person’s to answer');
      return this.answerApproval(id, answer, null, via);
    }
    if (answer.trim() === '') throw new Error('An answer says something');
    this.#answered(id, answer.trim(), true, by, by === null ? via : 'chief');
    return this.#require(id);
  }

  /** The person takes one of an open approval's choices (from its card after the call returned). */
  answerApproval(
    id: string,
    choiceId: string,
    note: string | null,
    via: AnswerVia = 'interface',
  ): AgentQuestion {
    const question = this.#require(id);
    if (question.kind !== 'approval') throw new Error(`${id} is not an approval`);
    if (question.state !== 'waiting' && question.state !== 'open') return question;
    const choices = question.request?.choices ?? [];
    if (!choices.some((choice) => choice.id === choiceId)) {
      throw new Error(`${choiceId} is not one of this request's choices`);
    }
    this.#decided(id, choiceId, note, true, via);
    return this.#require(id);
  }

  dismiss(id: string): AgentQuestion {
    const question = this.#require(id);
    if (question.state !== 'waiting' && question.state !== 'open') return question;
    this.#close(id, 'cancelled', null);
    return this.#require(id);
  }

  /** The agent was paused or deleted: nothing it asked waits any more. */
  cancelAll(agentId: string): void {
    for (const question of this.pending(agentId)) this.#close(question.id, 'cancelled', null);
    for (const key of [...this.#passes.keys()]) {
      if (key.startsWith(`${agentId}\n`)) this.#passes.delete(key);
    }
  }

  /** The host stops: nothing settles after this (the database closes next). */
  stop(): void {
    this.#stopped = true;
    this.#parked.clear();
  }

  /** At startup: requests of a previous host are gone, so its waiting questions are open now. */
  recover(): void {
    const rows = this.#db
      .prepare("SELECT * FROM agents_questions WHERE state = 'waiting'")
      .all() as unknown as Row[];
    for (const row of rows) this.#open(row.id);
  }

  /**
   * The latest question of this conversation answered since `since` by the person or by an
   * agent for them; never one a test hook or a tool answered.
   */
  answeredSince(threadId: string, since: number): AgentQuestion | null {
    const row = this.#db
      .prepare(
        `SELECT * FROM agents_questions WHERE thread_id = ? AND kind = 'question'
           AND state = 'answered' AND answered_at >= ?
           AND (answered_by IS NULL OR answered_by NOT IN ('test', 'tool'))
         ORDER BY answered_at DESC LIMIT 1`,
      )
      .get(threadId, since) as Row | undefined;
    return row === undefined ? null : toQuestion(row);
  }

  /** Whether an agent's ask raised in this conversation since `since` still waits for the person. */
  waitingIn(threadId: string, since: number): AgentQuestion | null {
    const row = this.#db
      .prepare(
        `SELECT * FROM agents_questions WHERE thread_id = ? AND asked_at >= ?
           AND state IN ('waiting', 'open') ORDER BY asked_at LIMIT 1`,
      )
      .get(threadId, since) as Row | undefined;
    return row === undefined ? null : toQuestion(row);
  }

  // ------------------------------------------------------------ internals

  #row(id: string): Row | null {
    const row = this.#db.prepare('SELECT * FROM agents_questions WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ?? null;
  }

  #insert(input: {
    agentId: string;
    threadId: string;
    text: string;
    options: readonly string[];
    allowText: boolean;
    kind: 'question' | 'approval';
    key: string | null;
    request: Stored | null;
  }): string {
    const id = crypto.randomUUID();
    this.#db
      .prepare(
        `INSERT INTO agents_questions (id, agent_id, thread_id, text, options, allow_text, state,
           answer, notice_item_id, asked_at, answered_at, kind, ask_key, request, note)
         VALUES (?, ?, ?, ?, ?, ?, 'waiting', NULL, NULL, ?, NULL, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        input.agentId,
        input.threadId,
        input.text,
        JSON.stringify(input.options),
        input.allowText ? 1 : 0,
        this.#host.now(),
        input.kind,
        input.key,
        input.request === null ? null : JSON.stringify(input.request),
      );
    this.#changed(id);
    const question = this.get(id);
    if (question !== null) this.#host.asked?.(question);
    return id;
  }

  /**
   * Shows the ask as a request in the running turn. Its signal is the ask's
   * own, never the call's: a call the tool gave up on leaves the card standing.
   */
  #start(
    id: string,
    threadId: string,
    request: PersonRequest,
    onAnswer: (answer: RequestAnswer & { readonly via?: AnswerVia }) => void,
  ): Live {
    const controller = new AbortController();
    let settle: (settled: Settled) => void = () => undefined;
    const answered = new Promise<Settled>((resolve) => {
      settle = resolve;
    });
    const live: Live = { settle, answered, controller };
    this.#live.set(id, live);
    // The ask is this table's, and it comes back by itself after a restart (`recover`).
    this.#host.ask(threadId, { ...request, kept: true }, controller.signal).then(onAnswer, () =>
      // After the turn-ended event, so a stopped turn is told from a finished one.
      setTimeout(() => this.#requestEnded(id), 0),
    );
    return live;
  }

  async #race(live: Live, waitMs: number, signal: AbortSignal): Promise<Settled | 'timeout'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (resolve: (value: 'timeout') => void) => () => resolve('timeout');
    let off = (): void => undefined;
    const outcome = await Promise.race([
      live.answered,
      new Promise<'timeout'>((resolve) => {
        if (signal.aborted) {
          resolve('timeout');
          return;
        }
        timer = setTimeout(() => resolve('timeout'), waitMs);
        const listener = onAbort(resolve);
        signal.addEventListener('abort', listener, { once: true });
        off = () => signal.removeEventListener('abort', listener);
      }),
    ]);
    clearTimeout(timer);
    off();
    return outcome;
  }

  async #wait(id: string, live: Live, waitMs: number, signal: AbortSignal): Promise<AskResult> {
    const outcome = await this.#race(live, waitMs, signal);
    if (outcome === 'timeout' || outcome.kind === 'moved') return { state: 'pending', id };
    if (outcome.kind === 'closed') return { state: 'cancelled', id };
    // Answered while the call waited: the call carries it, no message needed.
    this.#inline.add(id);
    return { state: 'answered', id, answer: outcome.answer, by: outcome.by };
  }

  async #waitApproval(
    id: string,
    live: Live,
    waitMs: number,
    signal: AbortSignal,
  ): Promise<ApproveResult> {
    const outcome = await this.#race(live, waitMs, signal);
    if (outcome === 'timeout' || outcome.kind === 'moved') return { state: 'pending', id };
    // Closed without a choice: the person stopped the work, or dismissed it.
    if (outcome.kind === 'closed') return { state: 'decided', id, choiceId: 'deny', note: null };
    this.#inline.add(id);
    return { state: 'decided', id, choiceId: outcome.answer, note: this.#row(id)?.note ?? null };
  }

  readonly #inline = new Set<string>();

  #answered(
    id: string,
    answer: string,
    fromApp: boolean,
    by: AnsweredBy | null,
    via: AnswerVia,
  ): void {
    const question = this.get(id);
    if (question === null || (question.state !== 'waiting' && question.state !== 'open')) return;
    const live = this.#live.get(id);
    const who = by?.id ?? answeredByOf(via);
    this.#close(id, 'answered', answer, by, who);
    if (fromApp) {
      const option = question.options.indexOf(answer);
      this.#audit(question, {
        choice: option >= 0 ? `answer:o${option}` : 'typed',
        typed: option >= 0 ? null : answer.length,
        via,
        by: who,
      });
    }
    if (fromApp) live?.controller.abort();
    // Let a waiting call take the answer first; deliver it as a message otherwise.
    queueMicrotask(() =>
      setTimeout(() => {
        if (this.#inline.delete(id) || this.#stopped) return;
        const text =
          by === null
            ? answerMessage(question.text, answer)
            : chiefAnsweredForModel(by.name, question.text, answer);
        void this.#host
          .deliver(question.threadId, text, {
            kind: 'answer',
            questionId: id,
            said: answer,
          })
          .catch(() => undefined);
      }, 0),
    );
  }

  /** An approval's choice: the waiting call takes it, or the agent hears it as its next message. */
  #decided(
    id: string,
    choiceId: string,
    note: string | null,
    fromApp: boolean,
    via: AnswerVia,
  ): void {
    const row = this.#row(id);
    if (row === null || (row.state !== 'waiting' && row.state !== 'open')) return;
    const question = toQuestion(row);
    const said = note !== null && note.trim() !== '' ? note.trim() : null;
    this.#db.prepare('UPDATE agents_questions SET note = ? WHERE id = ?').run(said, id);
    const live = this.#live.get(id);
    const who = answeredByOf(via);
    this.#close(id, 'answered', choiceId, null, who);
    if (fromApp) {
      this.#audit(question, { choice: choiceId, typed: said?.length ?? null, via, by: who });
    }
    if (fromApp) live?.controller.abort();
    queueMicrotask(() =>
      setTimeout(() => {
        if (this.#inline.delete(id) || this.#stopped) return;
        // Late: the agent's next try of this thing passes, and it hears the answer.
        if (choiceId === 'allow') {
          this.#passes.set(`${question.agentId}\n${row.ask_key ?? ''}`, this.#host.now() + PASS_MS);
          const spent = stored(row)?.origin ?? null;
          if (question.request?.money === true && spent !== null) {
            this.#host.allowSpend?.(question.agentId, question.threadId, spent);
          }
        }
        const origin = stored(row)?.origin ?? null;
        if (choiceId === 'allowForSite' && origin !== null) {
          this.#host.allowSite?.(question.agentId, origin);
        }
        const text =
          this.#host.approvalMessage?.(question, choiceId, said) ??
          answerMessage(question.text, choiceId);
        // What the person did, in their words: what they wrote, else the choice they took.
        const label = question.request?.choices.find((c) => c.id === choiceId)?.label ?? null;
        void this.#host
          .deliver(question.threadId, text, {
            kind: 'answer',
            questionId: id,
            said: said ?? label,
          })
          .catch(() => undefined);
      }, 0),
    );
  }

  /** A turn ended: the asks whose request it took with it are settled by how it ended. */
  turnEnded(threadId: string): void {
    const parked = this.#parked.get(threadId);
    if (parked === undefined) return;
    this.#parked.delete(threadId);
    for (const id of parked) this.#requestEnded(id);
  }

  /** The request left the conversation: the turn ended, or the app removed it. */
  #requestEnded(id: string): void {
    if (this.#stopped) return;
    const question = this.get(id);
    if (question === null || question.state !== 'waiting') return;
    if (this.#host.turnRunning?.(question.threadId) === true) {
      // Stopped by the person, or ending: the turn's outcome decides (`turnEnded`).
      const parked = this.#parked.get(question.threadId) ?? new Set<string>();
      parked.add(id);
      this.#parked.set(question.threadId, parked);
      // The call that waits returns now, so the turn can end.
      this.#live.get(id)?.settle({ kind: 'moved' });
      this.#live.delete(id);
      return;
    }
    const last = this.#host.lastTurn(question.threadId);
    if (last === 'interrupted' || last === 'cancelled') {
      // The person stopped the turn: the question goes with it.
      this.#close(id, 'cancelled', null);
      return;
    }
    this.#open(id);
  }

  /** The question outlives its request: an open notice in the conversation. */
  #open(id: string): void {
    const question = this.get(id);
    if (question === null) return;
    this.#live.get(id)?.settle({ kind: 'moved' });
    this.#live.delete(id);
    const itemId = this.#note(question, this.#host.words.open(question.text), 'warn', null);
    this.#db
      .prepare("UPDATE agents_questions SET state = 'open', notice_item_id = ? WHERE id = ?")
      .run(itemId, id);
    this.#changed(id);
  }

  /** The audit line of an answer given outside the running turn (see `QuestionsHost.log`). */
  #audit(
    question: AgentQuestion,
    shape: Pick<AnswerAudit, 'choice' | 'typed' | 'via' | 'by'>,
  ): void {
    const line: AnswerAudit = {
      thread: question.threadId,
      request: question.id,
      kind: question.kind === 'approval' ? 'approval' : 'question',
      ...shape,
    };
    this.#host.log?.(ANSWER_AUDIT, { ...line });
  }

  /**
   * Settles a question. `who` is what `answered_by` keeps for an answer: `person`, `test`,
   * `tool`, or the id of the agent that answered for the person.
   */
  #close(
    id: string,
    state: 'answered' | 'cancelled',
    answer: string | null,
    by: AnsweredBy | null = null,
    who: string | null = null,
  ): void {
    const question = this.get(id);
    if (question === null) return;
    const notice = this.#noticeItem(id);
    this.#db
      .prepare(
        'UPDATE agents_questions SET state = ?, answer = ?, answered_at = ?, answered_by = ? WHERE id = ?',
      )
      .run(state, answer, this.#host.now(), state === 'answered' ? (by?.id ?? who) : null, id);
    const live = this.#live.get(id);
    this.#live.delete(id);
    live?.settle(answer === null ? { kind: 'closed' } : { kind: 'answered', answer, by });
    if (state === 'cancelled') live?.controller.abort();
    if (notice === null && state === 'answered' && by !== null && answer !== null) {
      // The chief answered while the asking call still waited: its request card goes with the
      // call, so one line in the agent's conversation keeps the question, the answer and who
      // gave it. The person answering in the call needs none: the card settles in place.
      const words = this.#host.words;
      const said =
        words.answeredBy?.(by.name, question.text, answer) ?? words.answered(question.text, answer);
      const itemId = this.#note(question, said, 'info', null);
      this.#db
        .prepare('UPDATE agents_questions SET notice_item_id = ? WHERE id = ?')
        .run(itemId, id);
    } else if (notice !== null) {
      const words = this.#host.words;
      const shown =
        question.kind === 'approval'
          ? (question.request?.choices.find((choice) => choice.id === answer)?.label ?? '')
          : (answer ?? '');
      this.#note(
        question,
        state !== 'answered'
          ? words.dismissed(question.text)
          : by !== null && words.answeredBy !== undefined
            ? words.answeredBy(by.name, question.text, shown)
            : words.answered(question.text, shown),
        'info',
        notice,
      );
    }
    this.#changed(id);
  }

  #note(question: AgentQuestion, text: string, level: Notice['level'], replace: string | null) {
    try {
      return this.#host.note(
        question.threadId,
        {
          level,
          code: 'agentQuestion',
          text,
          resetsAt: null,
          subject: { kind: 'question', id: question.id },
        },
        replace,
      );
    } catch {
      return replace;
    }
  }

  #noticeItem(id: string): string | null {
    const row = this.#db
      .prepare('SELECT notice_item_id FROM agents_questions WHERE id = ?')
      .get(id) as { notice_item_id: string | null } | undefined;
    return row?.notice_item_id ?? null;
  }

  #require(id: string): AgentQuestion {
    const question = this.get(id);
    if (question === null) throw new Error(`No question ${id}`);
    return question;
  }

  #changed(id: string): void {
    const question = this.get(id);
    if (question !== null) this.#host.emit(question);
  }
}
