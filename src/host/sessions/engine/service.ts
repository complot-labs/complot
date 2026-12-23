import type { ErrorCode } from '../../../shared/rpc/errors';
import type {
  AnswerVia,
  Attachment,
  EarlierSession,
  GenerateRequest,
  GenerateResult,
  Item,
  ItemOp,
  MessageOrigin,
  Notice,
  PersonRequest,
  ProviderId,
  ProviderLimits,
  ProviderStatus,
  RequestAnswer,
  SessionControl,
  SessionsDomain,
  Thread,
  TurnSummary,
} from '../../../shared/sessions';
import type { HomeAccount, ToolServerRef } from '../driver';
import type { TurnWait } from './turn-waits';

type Methods = SessionsDomain['methods'];
type Params<M extends keyof Methods> = Methods[M]['params'];
type Result<M extends keyof Methods> = Methods[M]['result'];

/**
 * What a session gets from the domain that owns its thread, every time the
 * tool's process starts (a thread's first message, and again after an idle
 * close or a restart). Nothing here is stored: tool servers carry live
 * addresses and headers.
 */
export interface SessionContribution {
  /** Appended after the thread's own instructions. */
  readonly instructions?: string | null;
  readonly toolServers?: readonly ToolServerRef[];
  readonly env?: Readonly<Record<string, string>>;
  readonly additionalDirectories?: readonly string[];
  /** The session starts without the person's own setup of the tool, where the tool can. */
  readonly withoutPersonSetup?: boolean;
}

/** An answer to a request, with how it arrived: `via` is the app's, never a renderer's. */
export type AnswerParams = Omit<Params<'answer'>, 'via'> & { readonly via?: AnswerVia };

/** What an app's own ask (`ask`) resolves with: the answer, and how it arrived. */
export type AskAnswer = RequestAnswer & { readonly via: AnswerVia };

/** Return `null` for threads that are not yours (look at `thread.scope`). */
export type SessionContributor = (
  thread: Thread,
) => SessionContribution | null | Promise<SessionContribution | null>;

/**
 * Words the owner of a thread sends the tool behind a message, never shown in the conversation:
 * what moves between two messages (the time), which does not belong in the instructions, where a
 * change makes the tool's maker read the whole conversation again. `null` for other threads.
 */
export type TurnNote = (thread: Thread) => string | null;

/**
 * Why a domain refuses a message to one of its threads right now, in words
 * that read as the thread owner's state ("Planner is paused."), not as a
 * failure. It reaches the sender as an RpcError with this code and message.
 */
export interface SendRefusal {
  readonly code: ErrorCode;
  readonly message: string;
}

/** Return `null` to let the message through (and for threads that are not yours). */
export type SendGuard = (thread: Thread) => SendRefusal | null;

/** A tool's call that its tool is about to ask the person about. */
export interface ScreenedCall {
  readonly threadId: string;
  /** The call's name as the tool reported it (`complot-panel_click`). */
  readonly tool: string;
  /** Its input as the tool reported it (JSON text), or `null`. */
  readonly input: string | null;
}

/**
 * Says that a call the person is about to be asked about acts on nothing whatever is answered:
 * it is certain to answer in a line of its own and change nothing (a pointer's hover on a
 * phone, which has none). The call then goes through without a card, and the line is only
 * logged. Return `null` to ask as usual, and for calls that are not yours.
 */
export type RequestScreen = (call: ScreenedCall) => Promise<string | null> | string | null;

/**
 * Whether something the thread's tool started still goes on after its turn (a server whose page
 * is shown). The tool's process then stays open: closing it would end that too.
 */
export type BackgroundSource = (threadId: string) => Promise<boolean> | boolean;

/**
 * Where a thread's work stands, said once to a new session that continues its conversation (a
 * move to another tool, a session the tool lost), beside the conversation so far. Each part is
 * left out when it is `null`.
 */
export interface CarryContext {
  /** The folder the thread works in. */
  readonly folder: string | null;
  /** Its branch, when the folder is a repository on one. */
  readonly branch: string | null;
  /**
   * The files the thread has changed so far, by name, as they stand on disk now (relative to
   * the folder); `null`: the domain cannot tell, and the engine names the files the tool edited.
   */
  readonly files: readonly CarryFile[] | null;
}

export interface CarryFile {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed';
}

/** Return `null` for threads that are not yours. Asked only when a carry is written. */
export type CarrySource = (thread: Thread) => Promise<CarryContext | null> | CarryContext | null;

/**
 * What the person did with a request that lapsed when the app closed, as the message it sends. A
 * domain whose conversation speaks elsewhere (a room's member) sends it itself and returns true.
 */
export type LapsedCarrier = (
  threadId: string,
  message: { readonly text: string; readonly origin: MessageOrigin },
) => boolean;

/**
 * What a domain has to do or to say before a message reaches the tool of one of its threads: the
 * folder it works in is made again when it is gone, or the tool is told what the person did to
 * its files since it last answered.
 */
export interface MessageBefore {
  /** Said to the tool in front of the message, in one line. The person never reads it. */
  readonly note: string | null;
  /** The thread's folder was made again: a tool still open in the one before is closed first. */
  readonly folderMade: boolean;
  /** Called once the tool took the message, so the note is not said twice. */
  readonly taken?: () => void;
}

/**
 * Return `null` for threads that are not yours. The turn is on screen while this works; a
 * rejection ends it as a session that did not open, with the error's own words.
 */
export type BeforeMessage = (thread: Thread) => Promise<MessageBefore | null>;

/**
 * Where the usage a thread's tool reports goes when the thread runs in an added account: never
 * into the tool's own figure. `null` from a route: the tool's own account.
 */
export interface LimitsSink {
  record(limits: ProviderLimits): void;
  /** The tool refused a turn on its limit, in its own sentence. */
  refused(text: string): void;
  turnCompleted(): void;
}
export type LimitsRoute = (threadId: string, providerId: ProviderId) => LimitsSink | null;

/**
 * Told of a fork before it is announced: the thread it was forked from, and whether it goes on
 * with that thread's conversation in the tool (it resumes the source's session), which lives
 * where the source's session ran.
 */
export type ForkListener = (fork: Thread, sourceId: string, carriesConversation: boolean) => void;

export type CreateThreadInput = Params<'createThread'> & {
  /**
   * The message it is made for, which is on its way: it names the thread from the start. The name
   * is a stand-in, as the one its first turn would give it.
   */
  readonly first?: { readonly text: string; readonly attachments: readonly Attachment[] };
  /**
   * Nobody hears of it yet: whoever makes it says it (`announce`) once what it is shown with is
   * there. A turn that starts in it says it as well.
   */
  readonly quiet?: boolean;
  /**
   * Extra session parts for this thread while the host runs. They are not
   * stored; for anything that must survive a host restart, register a
   * contributor instead.
   */
  readonly extras?: SessionContribution | null;
  /**
   * An earlier session of the tool (an id from `earlierSessions`) this thread continues, by the
   * tool's own resume, from its first message on.
   */
  readonly providerSessionId?: string | null;
};

/** How a turn started with `sendAndWait` ended. */
export interface TurnOutcome {
  readonly threadId: string;
  /** `null` when the message never started a turn (removed from the queue, thread removed). */
  readonly turnId: string | null;
  readonly status: TurnSummary['status'] | 'cancelled';
  /** The last text block of the answer; empty when there was none. */
  readonly text: string;
  readonly error: string | null;
  /**
   * The turn failed because its tool cannot take one now (`turn-waits.ts`): its plan's limit, or
   * nobody signed in. Never a fault of what was asked. Absent otherwise.
   */
  readonly waitsFor?: TurnWait;
  /**
   * The message left the queue unread because the turn ahead of it did not finish: how that one
   * ended (`waitsFor` is then that turn's). Absent when it ran, or when someone took it out.
   */
  readonly dropped?: 'failed' | 'interrupted';
}

/** Events of the engine, the same ones the renderer receives. */
export type SessionsEvent =
  | { readonly type: 'threadChanged'; readonly thread: Thread }
  | { readonly type: 'threadRemoved'; readonly threadId: string }
  | { readonly type: 'itemsChanged'; readonly threadId: string; readonly ops: readonly ItemOp[] }
  | { readonly type: 'turnEnded'; readonly outcome: TurnOutcome }
  | { readonly type: 'providersChanged'; readonly providers: readonly ProviderStatus[] }
  | { readonly type: 'limitsChanged'; readonly limits: readonly ProviderLimits[] }
  /** A session reported its tool's own commands (see the `commands` method). */
  | {
      readonly type: 'commandsChanged';
      readonly providerId: ProviderId;
      readonly threadId: string;
    };

/**
 * The session engine as other host domains use it (`ctx.service('sessions')`).
 * Every RPC method is here with the same parameters, plus the hooks agents,
 * schedules and git need.
 */
export interface SessionsService {
  /** Every tool once the first look at each has ended (what needs an answer from the tools). */
  providers(): Promise<readonly ProviderStatus[]>;
  /**
   * Every tool as known right now, at once: the last run's answer or `checking` until each look
   * lands (what a screen shows; `providersChanged` follows each look).
   */
  knownProviders?(): readonly ProviderStatus[];
  /** Where a tool's program is, from the disk alone, at once; null when it is not found. */
  programPath?(id: ProviderId): string | null;
  refreshProviders(): Promise<readonly ProviderStatus[]>;
  controls(params: Params<'controls'>): Promise<readonly SessionControl[]>;

  threads(params: Params<'threads'>): readonly Thread[];
  thread(params: Params<'thread'>): Thread | null;
  createThread(params: CreateThreadInput): Promise<Thread>;
  /** Says a thread as it stands now (`createThread`'s `quiet`). */
  announce(threadId: string): void;
  updateThread(params: Params<'updateThread'>): Promise<Thread>;
  removeThread(params: Params<'removeThread'>): Promise<void>;
  forkThread(params: Params<'forkThread'>): Promise<Thread>;
  items(params: Params<'items'>): Result<'items'>;
  /**
   * A conversation's messages of the person and answers that match every pattern (SQL `LIKE`),
   * newest first, for finding words. Optional: test doubles of the service leave it out.
   */
  itemsLike?(threadId: string, patterns: readonly string[], limit: number): readonly Item[];

  /**
   * Sends a message. `origin` marks a message the person did not type (another
   * agent, a routine, a delivered answer); the renderer can never set it. `id`: what the
   * message is called if it has to queue, for one that waited somewhere else before.
   */
  send(
    params: Params<'send'> & { readonly origin?: MessageOrigin | null; readonly id?: string },
  ): Promise<Result<'send'>>;
  /**
   * Sends and resolves when the turn that message ran in has ended (it may
   * wait in the queue first). For agents and schedules that need the answer.
   */
  sendAndWait(params: {
    readonly threadId: string;
    readonly text: string;
    readonly attachments?: readonly Attachment[];
    readonly origin?: MessageOrigin | null;
  }): Promise<TurnOutcome>;
  sendQueued(params: Params<'sendQueued'>): Promise<Result<'sendQueued'>>;
  interrupt(params: Params<'interrupt'>): Promise<void>;
  answer(params: AnswerParams): void;
  /**
   * The person acts on what a thread was asking when the app closed (`Thread.lapsed`). Optional:
   * test doubles of the service leave it out.
   */
  settleLapsed?(params: Params<'settleLapsed'>): Promise<Result<'settleLapsed'>>;
  editQueued(params: Params<'editQueued'>): void;

  limits(): readonly ProviderLimits[];
  generate(request: GenerateRequest): Promise<GenerateResult>;

  /** Adds session parts to the threads a domain owns. Returns the remover. */
  addContributor(contributor: SessionContributor): () => void;
  /** Adds words behind each message of a turn (`TurnNote`). Returns the remover. Test doubles leave it out. */
  addTurnNote?(note: TurnNote): () => void;
  /**
   * Lets a domain refuse messages to the threads it owns (a paused agent).
   * Asked on every way a message reaches the tool: send, sendAndWait (also
   * while busy, before queueing or steering), sendQueued, and the queue's own
   * drain after a turn, which then leaves the message queued. Returns the remover.
   */
  addSendGuard(guard: SendGuard): () => void;
  /**
   * Lets a domain say, before its tool's call is asked about, that the call acts on nothing
   * (`RequestScreen`). Optional: test doubles of the service leave it out. Returns the remover.
   */
  addRequestScreen?(screen: RequestScreen): () => void;
  /**
   * Asks the person inside the thread's running turn, as the tool's own
   * approvals are asked (a tool server's approval). Rejects with an AbortError
   * when there is no running turn or it ends first.
   */
  ask(threadId: string, request: PersonRequest, signal: AbortSignal): Promise<AskAnswer>;
  /** Every engine event; pass `threadId` to hear one thread only. Returns the remover. */
  subscribe(listener: (event: SessionsEvent) => void, filter?: { threadId?: string }): () => void;
  /** Whether a provider is registered and ready. */
  isReady(providerId: ProviderId): boolean;
  /** Asked before an idle session is closed. Returns the undo. Absent in tests that need none. */
  addBackgroundSource?(source: BackgroundSource): () => void;
  /**
   * Who is signed in to the tool with its home moved by `env` (an added account); `null` when
   * its driver cannot say. Optional: test doubles of the service leave it out.
   */
  readAccount?(
    providerId: ProviderId,
    env: Readonly<Record<string, string>>,
  ): Promise<HomeAccount | null>;
  /**
   * The account in use for a tool is another than its own (an added one), and signed in: the tool
   * then counts as signed in everywhere, also while its own account is signed out. Optional: test
   * doubles of the service leave it out.
   */
  setSignedInElsewhere?(providerId: ProviderId, signedIn: boolean): void;
  /** Plan usage of the account in the home `env` moves the tool to; `null` when it cannot say. */
  readAccountLimits?(
    providerId: ProviderId,
    env: Readonly<Record<string, string>>,
  ): Promise<ProviderLimits | null>;
  /** Sends the usage of threads in added accounts elsewhere. Returns the remover. */
  addLimitsRoute?(route: LimitsRoute): () => void;
  /** Hears of each fork before it is announced. Returns the remover. */
  addForkListener?(listener: ForkListener): () => void;
  /**
   * Adds a notice to a thread's timeline, inside the running turn when there is
   * one (an agent's "Remembered: …"). With `replace`, rewrites that notice
   * instead. Returns the item id.
   */
  note(threadId: string, notice: Notice, replace?: string | null): string;
  /**
   * Closes the thread's tool process now, or after its running turn; the next
   * message resumes the conversation in a new process, with fresh parts from
   * the contributors (an agent's changed instructions or tools).
   */
  restartSession(threadId: string): void;
  /**
   * The tool's own id of a thread's conversation, while it has one that goes on (a fork that has
   * not begun has none). Optional: test doubles of the service leave it out.
   */
  conversationOf?(threadId: string): string | null;
  /**
   * Closes the thread's tool process and resolves once it is gone, so that another program can go
   * on with its conversation. False, and nothing is closed, while a turn runs or messages wait.
   * Optional: test doubles of the service leave it out.
   */
  letGo?(threadId: string): Promise<boolean>;
  /** The conversations of a tool that threads hold, by the tool's ids. Optional, as above. */
  heldConversations?(providerId: ProviderId): ReadonlySet<string>;
  /**
   * The tool's own sessions in a folder as it lists them, the held ones too; none when it lists
   * none. Optional, as above.
   */
  toolSessions?(providerId: ProviderId, cwd: string): Promise<readonly EarlierSession[]>;
  /**
   * Names conversations that something else than a thread holds (a terminal): they are not
   * offered to be continued in a thread. Returns the remover. Optional, as above.
   */
  addConversationHolder?(holder: (providerId: ProviderId) => Iterable<string>): () => void;
  /**
   * The thread goes on with another tool, or another model of its own, in place: one quiet line
   * says on what; another tool's new session hears the conversation so far with the next message.
   * A running turn finishes first. Optional: test doubles of the service leave it out.
   */
  moveThread?(params: {
    readonly id: string;
    readonly providerId: ProviderId;
    readonly controls: Readonly<Record<string, string>>;
  }): Promise<Thread>;
  /**
   * Tells a new session that continues a thread's conversation (`moveThread`, a lost session)
   * where its work stands: the Code section's folder, branch and changed files. Returns the
   * remover. Optional: test doubles of the service leave it out.
   */
  addCarrySource?(source: CarrySource): () => void;
  /**
   * Lets a domain act before a message reaches the tool of one of its threads (`MessageBefore`),
   * whoever sent it and however it came to its turn. Returns the remover. Optional: test doubles
   * of the service leave it out.
   */
  addBeforeMessage?(before: BeforeMessage): () => void;
  /**
   * Lets a domain send what the person did with a lapsed request itself (`LapsedCarrier`).
   * Returns the remover. Optional: test doubles of the service leave it out.
   */
  addLapsedCarrier?(carrier: LapsedCarrier): () => void;
  /**
   * Adds files a turn made to its end (pictures under the answer, the rest as
   * cards): the Code section finds them in the turn's changes. Paths are
   * absolute or relative to the thread's folder; text files, missing files and
   * files already listed are left out. Optional: test doubles of the service leave it out.
   */
  addTurnMedia?(threadId: string, turnId: string, paths: readonly string[]): void;
  /**
   * Marks a message the person did not type with where it came from: a domain
   * giving its own older messages the origin they were stored without. Only a
   * user message changes (never its text); false when there is none.
   * Optional: test doubles of the service leave it out.
   */
  setOrigin?(threadId: string, itemId: string, origin: MessageOrigin): boolean;
  /**
   * Quiets a tool for its update: its sessions wait to open, it is not probed or asked for
   * plan usage, its idle sessions close and its driver closes what it keeps open. Running turns
   * are not touched: the caller waits for them first. Resolves, once those processes are gone,
   * with what wakes the tool: it is asked again (version, models, abilities), then what waited
   * for it goes on. Optional: test doubles of the service leave it out.
   */
  quiet?(providerId: ProviderId): Promise<() => Promise<void>>;
}
