import type { AgentQuestion } from '../../shared/agents';
import type { MessageOrigin, Notice, PersonRequest, RequestAnswer } from '../../shared/sessions';
import type { Database } from '../kernel/database';

/** What the questions need from the rest of the host. */
export interface QuestionsHost {
  /** Asks inside the thread's running turn (`sessions.ask`). */
  ask(threadId: string, request: PersonRequest, signal: AbortSignal): Promise<RequestAnswer>;
  /** Sends the answer as the agent's next message. */
  deliver(threadId: string, text: string, origin: MessageOrigin): Promise<void>;
  note(threadId: string, notice: Notice, replace: string | null): string;
  /** How the thread's last turn ended, to tell a stopped turn from a finished one. */
  lastTurn(threadId: string): 'completed' | 'interrupted' | 'failed' | 'cancelled' | null;
  emit(question: AgentQuestion): void;
  now(): number;
  readonly words: {
    open(text: string): string;
    answered(text: string, answer: string): string;
    dismissed(text: string): string;
  };
}

export type AskResult =
  | { readonly state: 'answered'; readonly id: string; readonly answer: string }
  | { readonly state: 'pending'; readonly id: string }
  | { readonly state: 'cancelled'; readonly id: string };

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
}

function toQuestion(row: Row): AgentQuestion {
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
  };
}

interface Live {
  /** Settles the waiting call: the answer, or `null` when it was dismissed or cancelled. */
  readonly settle: (answer: string | null) => void;
  readonly answered: Promise<string | null>;
  readonly controller: AbortController;
}

/** Text the agent receives as its next message when its asking call had already ended. */
export function answerMessage(question: string, answer: string): string {
  return `The person replied to what you asked earlier ("${question}"): ${answer}`;
}

/**
 * Questions an agent asks the person with `ask`. The asking call waits a
 * bounded time (well under a coding tool's own call timeout) while the
 * question is a request in the running turn. When the call returns first,
 * the question stays: as a request while the turn runs, then as an open
 * notice in the conversation. Its answer goes to the agent as its next
 * message, marked as the answer it was.
 */
export class Questions {
  readonly #db: Database;
  readonly #host: QuestionsHost;
  readonly #live = new Map<string, Live>();

  constructor(db: Database, host: QuestionsHost) {
    this.#db = db;
    this.#host = host;
  }

  get(id: string): AgentQuestion | null {
    const row = this.#db.prepare('SELECT * FROM agents_questions WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toQuestion(row);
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
        `SELECT * FROM agents_questions WHERE thread_id = ? AND text = ? AND state IN ('waiting', 'open')
         ORDER BY asked_at DESC LIMIT 1`,
      )
      .get(input.threadId, input.text) as Row | undefined;
    if (same !== undefined) {
      const live = this.#live.get(same.id);
      if (live === undefined) return { state: 'pending', id: same.id };
      return this.#wait(same.id, live, input.waitMs, input.signal);
    }
    const id = crypto.randomUUID();
    const now = this.#host.now();
    const allowText = input.allowText || input.options.length === 0;
    this.#db
      .prepare(
        `INSERT INTO agents_questions (id, agent_id, thread_id, text, options, allow_text, state,
           answer, notice_item_id, asked_at, answered_at)
         VALUES (?, ?, ?, ?, ?, ?, 'waiting', NULL, NULL, ?, NULL)`,
      )
      .run(
        id,
        input.agentId,
        input.threadId,
        input.text,
        JSON.stringify(input.options),
        allowText ? 1 : 0,
        now,
      );
    this.#changed(id);

    const controller = new AbortController();
    let settle: (answer: string | null) => void = () => undefined;
    const answered = new Promise<string | null>((resolve) => {
      settle = resolve;
    });
    const live: Live = { settle, answered, controller };
    this.#live.set(id, live);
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
    this.#host.ask(input.threadId, request, controller.signal).then(
      (answer) => {
        const picked = answer.picks.answer?.[0];
        const label =
          picked === undefined ? null : (input.options[Number(picked.slice(1))] ?? null);
        const text = answer.texts?.answer ?? label ?? answer.text ?? '';
        this.#answered(id, text, false);
      },
      // After the turn-ended event, so a stopped turn is told from a finished one.
      () => setTimeout(() => this.#requestEnded(id), 0),
    );
    return this.#wait(id, live, input.waitMs, input.signal);
  }

  /** The person answers a question (from its open notice, or while its request shows). */
  answer(id: string, answer: string): AgentQuestion {
    const question = this.#require(id);
    if (question.state !== 'waiting' && question.state !== 'open') return question;
    this.#answered(id, answer, true);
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
  }

  /** At startup: requests of a previous host are gone, so its waiting questions are open now. */
  recover(): void {
    const rows = this.#db
      .prepare("SELECT * FROM agents_questions WHERE state = 'waiting'")
      .all() as unknown as Row[];
    for (const row of rows) this.#open(row.id);
  }

  // ------------------------------------------------------------ internals

  async #wait(id: string, live: Live, waitMs: number, signal: AbortSignal): Promise<AskResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      live.answered,
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), waitMs);
        signal.addEventListener('abort', () => resolve('timeout'), { once: true });
      }),
    ]);
    clearTimeout(timer);
    if (outcome === 'timeout') return { state: 'pending', id };
    if (outcome === null) return { state: 'cancelled', id };
    // Answered while the call waited: the call carries it, no message needed.
    this.#markDeliveredInline(id);
    return { state: 'answered', id, answer: outcome };
  }

  readonly #inline = new Set<string>();

  #markDeliveredInline(id: string): void {
    this.#inline.add(id);
  }

  #answered(id: string, answer: string, fromApp: boolean): void {
    const question = this.get(id);
    if (question === null || (question.state !== 'waiting' && question.state !== 'open')) return;
    const live = this.#live.get(id);
    this.#close(id, 'answered', answer);
    if (fromApp) live?.controller.abort();
    // Let a waiting call take the answer first; deliver it as a message otherwise.
    queueMicrotask(() =>
      setTimeout(() => {
        if (this.#inline.delete(id)) return;
        void this.#host
          .deliver(question.threadId, answerMessage(question.text, answer), {
            kind: 'answer',
            questionId: id,
            said: answer,
          })
          .catch(() => undefined);
      }, 0),
    );
  }

  /** The request left the conversation: the turn ended, or the app removed it. */
  #requestEnded(id: string): void {
    const question = this.get(id);
    if (question === null || question.state !== 'waiting') return;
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
    this.#live.get(id)?.settle(null);
    this.#live.delete(id);
    const itemId = this.#note(question, this.#host.words.open(question.text), 'warn', null);
    this.#db
      .prepare("UPDATE agents_questions SET state = 'open', notice_item_id = ? WHERE id = ?")
      .run(itemId, id);
    this.#changed(id);
  }

  #close(id: string, state: 'answered' | 'cancelled', answer: string | null): void {
    const question = this.get(id);
    if (question === null) return;
    const notice = this.#noticeItem(id);
    this.#db
      .prepare('UPDATE agents_questions SET state = ?, answer = ?, answered_at = ? WHERE id = ?')
      .run(state, answer, this.#host.now(), id);
    const live = this.#live.get(id);
    this.#live.delete(id);
    live?.settle(answer);
    if (state === 'cancelled') live?.controller.abort();
    if (notice !== null) {
      const words = this.#host.words;
      this.#note(
        question,
        state === 'answered'
          ? words.answered(question.text, answer ?? '')
          : words.dismissed(question.text),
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
