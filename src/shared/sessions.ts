/**
 * Sessions: the conversation engine shared by Code threads and Agents.
 *
 * A thread is one conversation driven by one coding tool the person already
 * has installed. The host owns threads; the renderer reads them through this
 * contract and renders them. Every word a tool uses for its models, effort
 * levels and permission modes travels through here exactly as the tool reports
 * it: the app never renames, translates or merges them.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`,
 * never `undefined`. Times are epoch milliseconds.
 */

import { choice, flag, integer, type SettingSpec, text } from './setting';
import type { WatchShape } from './watch-kinds';

/** `claude`, `codex`, `grok`, `opencode`, `antigravity`, `cursor`, or another registered driver. */
export type ProviderId = string;

// ---------------------------------------------------------------- providers

/**
 * `checking`: the tool is being looked at for the first time and nothing is known of it yet
 * (a first run, or a tool new to the app). It is never kept or shown as a failure.
 */
export type ProviderState =
  | 'ready'
  | 'notInstalled'
  | 'signedOut'
  | 'unsupported'
  | 'error'
  | 'checking';

/** What a tool can do when driven by the app. A missing capability carries its reason. */
export type Capability =
  | 'approvals' // the app can answer the tool's permission requests
  | 'questions' // the tool can ask the person a question mid-turn
  | 'interrupt'
  | 'steer' // a message can join the running turn
  | 'images'
  | 'resume'
  | 'fork'
  | 'limits' // the tool reports plan usage and reset times
  | 'tools' // the tool accepts the app's tool servers (browser, memory…)
  | 'instructions' // extra instructions can be attached to a session
  | 'ownSetup'; // a session can start without the person's own setup of the tool

export interface ProviderStatus {
  readonly id: ProviderId;
  /** The tool's product name, as its maker writes it. */
  readonly name: string;
  readonly state: ProviderState;
  /** Why it is not ready, for the person. `null` when ready. */
  readonly reason: string | null;
  readonly version: string | null;
  readonly path: string | null;
  /** Who is signed in, when the tool tells. */
  readonly account: { readonly label: string | null; readonly plan: string | null } | null;
  readonly capabilities: readonly Capability[];
  /** Reason for each capability that is absent, keyed by capability. */
  readonly missing: Readonly<Record<string, string>>;
  /**
   * Present while another account of the tool (an added one, the account in use) is what makes
   * it signed in: its own account's state, for where that account itself is shown.
   */
  readonly own?: { readonly state: ProviderState; readonly reason: string | null };
  /**
   * The tool can list its own earlier sessions in a folder (read only) and the app can continue
   * one of them as a thread, with the tool's own resume. Absent: it cannot.
   */
  readonly listsSessions?: boolean;
}

/** One of a tool's own earlier sessions in a folder, as the tool keeps it. */
export interface EarlierSession {
  /** The tool's own id for it: what its resume takes. */
  readonly id: string;
  /** Its name or its first message, as the tool keeps it; `null` when it has none. */
  readonly title: string | null;
  /** When it last changed, in milliseconds; `null` when the tool does not say. */
  readonly updatedAt: number | null;
}

/**
 * The tool as its own account stands: `status` itself, unless another account of the tool is
 * what makes it signed in.
 */
export function ownStatusOf(status: ProviderStatus): ProviderStatus {
  if (status.own === undefined) return status;
  const { own, ...rest } = status;
  return { ...rest, state: own.state, reason: own.reason };
}

/**
 * One adjustable setting of a session, in the tool's own vocabulary. The app
 * renders controls generically; `role` only says where a control is placed.
 */
export interface SessionControl {
  /** Stable within a provider: `model`, `effort`, `permissionMode`, `sandbox`… */
  readonly id: string;
  readonly role: 'model' | 'effort' | 'access' | 'other';
  /** The tool's own noun: "Effort", "Reasoning effort", "Variant", "Permission mode"… */
  readonly label: string;
  readonly options: readonly ControlOption[];
  readonly value: string;
  readonly defaultValue: string;
  /** When a change takes effect in a live session. */
  readonly applies: 'now' | 'nextTurn' | 'newSession';
}

export interface ControlOption {
  readonly id: string;
  /** Exactly as the tool reports it. */
  readonly label: string;
  /** The tool's own description; shown as a tooltip. */
  readonly hint: string | null;
  /** `unrestricted` stops asking or leaves the sandbox; `elevated` widens access. */
  readonly risk: 'none' | 'elevated' | 'unrestricted';
  /**
   * What it may do without asking could not be read: a list not loaded yet, a mode the app does
   * not know, rules nobody could read. `risk` is then a guess, good enough to draw; whoever must
   * be sure (a phone, `src/host/pocket/visit.ts`) takes it for the worst. Absent: it is known.
   */
  readonly riskUnknown?: true;
  /** A group heading for long lists (a model family). */
  readonly group: string | null;
  /** Why the option cannot be picked right now; `null` when it can. */
  readonly unavailable: string | null;
  /**
   * A mode of the control and not one of its levels: on or off beside them, in the tool's own
   * word (Codex's Persistent, a value of its reasoning effort that its own interface switches
   * as a mode). While it is the control's value the levels are held. It belongs to the thread
   * it was set in: it is never what a new thread starts with. Absent on every other option.
   */
  readonly mode?: true;
}

/** The option of a control that is a mode and not a level (`ControlOption.mode`), if it has one. */
export function modeOption(control: SessionControl): ControlOption | null {
  return control.options.find((option) => option.mode === true) ?? null;
}

/** True when `value` is a mode of `control`: a value that stays with its thread. */
export function isModeValue(control: SessionControl, value: string | undefined): boolean {
  return (
    value !== undefined &&
    control.options.some((option) => option.mode === true && option.id === value)
  );
}

/**
 * One of a tool's own commands, typed after a slash, as the tool reports it for
 * a session. Only commands the tool runs the way the app drives it: one the
 * tool marks as bound to its own terminal is not among them.
 */
export interface ToolCommand {
  /** What is typed after the slash, exactly as the tool names it. */
  readonly name: string;
  /** The tool's own description; `null` when it gives none. */
  readonly description: string | null;
}

// ------------------------------------------------------------------ threads

export type ThreadScope =
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'scratch' };

export type ThreadState = 'idle' | 'running' | 'waiting' | 'failed';

/**
 * How much of a first message names its thread until a title is written. A row cuts it where its
 * room ends; what has the room (its tip, a list of what is found) says it whole.
 */
export const THREAD_TITLE_MAX = 120;

export interface Thread {
  readonly id: string;
  readonly scope: ThreadScope;
  readonly title: string;
  readonly titleSource: 'placeholder' | 'generated' | 'person';
  readonly providerId: ProviderId;
  /** Current value of every control, by control id. */
  readonly controls: Readonly<Record<string, string>>;
  /** Where the tool runs. */
  readonly cwd: string;
  readonly state: ThreadState;
  /** The request waiting for the person, when `state` is `waiting`. */
  readonly pendingRequestId: string | null;
  /**
   * What the tool was asking when the app closed: its request ended with its process, and the
   * thread still waits for the person (`waitsForPerson`). Nothing runs: `state` stays `idle`
   * until they act (`settleLapsed`, or a message). Absent when nothing was left so.
   */
  readonly lapsed?: LapsedAsk | null;
  readonly unread: boolean;
  /** What was last said in it, for the lists; `null` until then. An agent's own hello is not it. */
  readonly preview: string | null;
  readonly queued: readonly QueuedMessage[];
  readonly context: ContextUsage | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly archivedAt: number | null;
}

/** The ids (UUIDs) of a message a window drew before the host had it. */
export interface DrawnIds {
  readonly itemId: string;
  readonly turnId: string;
}

/** A request the app closed on (`PersonRequest.state` `lapsed`), as the lists say it. */
export interface LapsedAsk {
  readonly requestId: string;
  /** Its item in the conversation: where its card is. */
  readonly itemId: string;
  readonly turnId: string;
  readonly type: PersonRequest['type'];
  /** What was asked, in the tool's own words. */
  readonly title: string;
  /** When it was asked. */
  readonly at: number;
}

/**
 * Whether a thread waits for the person: its tool asks right now, or what it was asking when the
 * app closed still stands (nothing runs in it then). Every list and count of what needs the
 * person asks this, never `state` alone.
 */
export function waitsForPerson(thread: Pick<Thread, 'state' | 'lapsed'>): boolean {
  return thread.state === 'waiting' || thread.lapsed != null;
}

export interface QueuedMessage {
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** Set when the message was not typed by the person in this thread. */
  readonly origin?: MessageOrigin | null;
}

/**
 * Where a message came from when the person did not type it in this thread:
 * another agent, a routine on its schedule, the person's answer to a question
 * asked earlier (delivered as a message because the call that asked had
 * already ended), a room, a briefing, or the app's greeting. An interface
 * draws such a message from its origin alone: the text is what the tool got,
 * often wrapped in sentences written for a model.
 */
export type MessageOrigin =
  | {
      readonly kind: 'agent';
      readonly agentId: string;
      readonly name: string;
      /**
       * What the engine delivered, when it wrapped the agent's words in
       * sentences for the receiving model: a task handed over, the answer to
       * one, a message between agents or its reply. Absent: the agent's own
       * words, as they are.
       */
      readonly about?: MessageAbout | null;
      /** The words a person reads for it (the text the tool got wraps them); `null` when there are none. */
      readonly said?: string | null;
    }
  | {
      readonly kind: 'routine';
      readonly routineId: string;
      readonly name: string;
      /**
       * The routine's instruction, as the person reads it: the text the tool got adds a note
       * for the model (why it exists, when it ends, today's date). Absent before that note.
       */
      readonly said?: string | null;
    }
  | {
      readonly kind: 'answer';
      readonly questionId: string;
      /** The person's answer, as they gave it (the text the tool got wraps it). */
      readonly said?: string | null;
      /**
       * Not an answer: they had the tool ask again what it asked before the app was closed, and
       * nothing was allowed by it (`settleLapsed`).
       */
      readonly again?: true;
    }
  | {
      /** A room woke this member: what was said there, and by whom (`agentId: null`, the person). */
      readonly kind: 'room';
      readonly roomId: string;
      /** The room's name when it was said. */
      readonly room: string;
      /** The room's message that woke it, when known. */
      readonly messageId: string | null;
      readonly agentId: string | null;
      readonly name: string | null;
      readonly said: string;
    }
  /** The request for a briefing, with the facts the engine gathered: the briefing's mark speaks for it. */
  | { readonly kind: 'briefing'; readonly briefingId: string; readonly routineId: string | null }
  /** The app's first message to a new agent, sent for the person. */
  | { readonly kind: 'greeting' }
  /**
   * A watch saw something new and woke the agent with it: in a connected app (`count`
   * items), or a change on a page or at an address (`change`).
   */
  | {
      readonly kind: 'watch';
      readonly watchId: string;
      /** The watch's name when it woke the agent (the app's name for a mail watch). */
      readonly app: string;
      readonly count: number;
      /** The watch's instruction, as the person wrote it. */
      readonly said: string;
      /** What it follows; absent on wakes from before the other kinds (an app). */
      readonly on?: 'app' | 'page' | 'address';
      /** What it follows as its glyph tells (mail or an app's tool where `on` says app). */
      readonly shape?: WatchShape;
      /** What changed, in one line ("1 – 0 → 2 – 0"); absent when it is new items. */
      readonly change?: string | null;
    }
  /**
   * The chief of staff speaks first: the request for its greeting, with the facts the app
   * gathered. Never drawn: the greeting it writes speaks for it.
   */
  | { readonly kind: 'presence'; readonly greetingId: string }
  /**
   * A plan of the chief of staff wakes it (`goals.ts`): `check`, to read results the plan goes
   * on with; `end`, to read what is left and have the last word. The plan is drawn where it was
   * made, so neither is, and what the chief writes while it checks is not either.
   */
  | { readonly kind: 'goal'; readonly goalId: string; readonly step: 'check' | 'end' }
  /**
   * Work an agent handed to Code: its result, back in the agent's conversation, or the app
   * sending the thread on where it stopped (`said: null`).
   */
  | { readonly kind: 'code'; readonly workId: string; readonly said: string | null };

/** What an agent's message delivered by the engine is (see `MessageOrigin`). */
export type MessageAbout =
  | {
      readonly kind: 'delegation';
      /** The delegation's id. */
      readonly id: string;
      /**
       * `task`: handed to this agent; `answer`, `failure`: how it went, back to the assigner;
       * `news`: something about it the assigner is woken for (the agent waits on the person,
       * reached its plan limit), in the person's words in `said`.
       */
      readonly direction: 'task' | 'answer' | 'failure' | 'news';
    }
  | {
      readonly kind: 'message';
      /** The message's id, when known. */
      readonly id: string | null;
      /** `message`: sent to this agent; `reply`, `failure`: back to the sender. */
      readonly direction: 'message' | 'reply' | 'failure';
    };

export interface ContextUsage {
  readonly usedTokens: number;
  /** `null` when the tool does not report its window. */
  readonly windowTokens: number | null;
}

export type Attachment =
  | { readonly kind: 'image'; readonly path: string; readonly name: string }
  | { readonly kind: 'file'; readonly path: string; readonly name: string }
  | {
      readonly kind: 'selection';
      readonly path: string;
      readonly startLine: number;
      readonly endLine: number;
      readonly text: string;
      /** A review note the person wrote on these lines. */
      readonly note: string | null;
      /**
       * What the lines are. Absent: lines of the file as it is now. `removed`:
       * lines a change took away, numbered as the file was before it. `file`:
       * the file as a whole (a picture, a binary file): no lines, no quote.
       */
      readonly on?: 'removed' | 'file';
    };

// -------------------------------------------------------------------- items

/** Everything shown in a thread, in order. `seq` grows by one per item. */
export type Item =
  | (ItemBase & {
      readonly kind: 'user';
      readonly text: string;
      readonly attachments: readonly Attachment[];
      /** Set when the message was not typed by the person in this thread. */
      readonly origin?: MessageOrigin | null;
    })
  | (ItemBase & { readonly kind: 'text'; readonly text: string; readonly streaming: boolean })
  | (ItemBase & {
      readonly kind: 'reasoning';
      readonly text: string;
      readonly streaming: boolean;
      readonly durationMs: number | null;
    })
  | (ItemBase & { readonly kind: 'tool'; readonly tool: ToolCall })
  | (ItemBase & { readonly kind: 'plan'; readonly steps: readonly PlanStep[] })
  | (ItemBase & { readonly kind: 'request'; readonly request: PersonRequest })
  | (ItemBase & { readonly kind: 'notice'; readonly notice: Notice })
  | (ItemBase & { readonly kind: 'turnEnd'; readonly summary: TurnSummary });

export interface ItemBase {
  readonly id: string;
  readonly seq: number;
  readonly turnId: string | null;
  readonly at: number;
}

export type ToolCategory =
  | 'command'
  | 'edit'
  | 'read'
  | 'search'
  | 'fetch'
  | 'browser'
  | 'agent'
  | 'todo'
  | 'other';

export interface ToolCall {
  /** The tool's own name for the action. */
  readonly name: string;
  readonly category: ToolCategory;
  /** One short line naming the target: a path, a command, a query. */
  readonly title: string;
  readonly status: 'running' | 'done' | 'failed' | 'denied';
  readonly detail: ToolDetail | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** Set when a sub-agent made this call. */
  readonly parentItemId: string | null;
  /**
   * Who refused the call: the person (a decline or a dismissal of the request
   * about it) or the tool itself (its own settings decided without asking).
   * Absent when nobody refused it, or when it cannot be told.
   */
  readonly deniedBy?: 'person' | 'tool';
  /**
   * Pictures, clips, sounds and files of the call: what it saw (a picture it
   * read, a screenshot it returned) and what it made (a file it wrote that is
   * not text). Paths only; bytes that arrived inline are kept on disk by the
   * host. Absent when there are none.
   */
  readonly media?: readonly MediaRef[];
}

/** What a picture, clip, sound or other file is to the thread. */
export type MediaKind = 'image' | 'video' | 'audio' | 'file';

/** One file of a conversation the window can show or offer. */
export interface MediaRef {
  readonly kind: MediaKind;
  /** Absolute. */
  readonly path: string;
  /** The file's name, as shown. */
  readonly name: string;
  readonly bytes: number;
  /** Pixels, for pictures whose header says so. */
  readonly width?: number | null;
  readonly height?: number | null;
  /** `seen`: a step looked at it. `made`: a step wrote it. */
  readonly origin: 'seen' | 'made';
  /** It arrived as bytes and lives in the app's store, which may let it go. */
  readonly stored?: boolean;
}

export type ToolDetail =
  | {
      readonly type: 'command';
      readonly command: string;
      readonly cwd: string | null;
      /** The last part of the output, bounded. */
      readonly output: string;
      readonly truncated: boolean;
      readonly exitCode: number | null;
    }
  | {
      readonly type: 'edit';
      readonly path: string;
      readonly added: number;
      readonly removed: number;
      /** Unified diff, bounded; `null` when the tool gave none. */
      readonly patch: string | null;
    }
  | { readonly type: 'read'; readonly path: string }
  | { readonly type: 'search'; readonly query: string; readonly matches: number | null }
  | { readonly type: 'fetch'; readonly url: string }
  | { readonly type: 'generic'; readonly input: string; readonly output: string | null }
  /**
   * An action's arguments as labelled lines (a connected app's tool asking
   * first): never drawn as code. `hidden`: lines left out past the last.
   */
  | {
      readonly type: 'fields';
      readonly fields: readonly { readonly label: string; readonly value: string }[];
      readonly hidden: number;
    };

export interface PlanStep {
  readonly text: string;
  readonly status: 'pending' | 'active' | 'done';
}

/** Something the tool needs from the person before it can go on. */
export interface PersonRequest {
  readonly id: string;
  readonly type: 'approval' | 'question' | 'plan';
  /** In the tool's own words. */
  readonly title: string;
  readonly detail: ToolDetail | null;
  readonly questions: readonly Question[];
  /** The tool's own choices, in its order. */
  readonly choices: readonly RequestChoice[];
  /**
   * `pending`: the tool waits for the answer. `lapsed`: it waited when the app closed; its process
   * is gone, so no answer can reach the request itself, and the person decides how the
   * conversation goes on (`settleLapsed`). None of its choices is offered then.
   */
  readonly state: 'pending' | 'answered' | 'cancelled' | 'lapsed';
  readonly answeredWith: string | null;
  /** With a decline: what the person said to do instead, as they wrote it. */
  readonly note?: string | null;
  /** What the title names in short (a site): the whole of it (its full address), on hover. */
  readonly address?: string | null;
  /** It moves money: no choice is the one Enter takes; each needs a deliberate press. */
  readonly money?: boolean;
  /**
   * Cancelled without the person's answer: by the tool that asked, while its turn went on
   * (`tool`), or by the app closing (`app`). The settled line says so, and the tool hears it with
   * the next message.
   */
  readonly leftBy?: 'tool' | 'app';
  /**
   * The step it asks about, when the tool named it. One the app closed on never ran: its step
   * reads `denied`, refused by nobody (`deniedBy` absent), and only the ask is drawn.
   */
  readonly callItemId?: string;
  /**
   * The domain that asked keeps the ask itself and brings it back after a restart (an agent's
   * own questions and approvals): the request never lapses, so it is not shown twice.
   */
  readonly kept?: boolean;
}

/**
 * Whether a request still waits for the person, so its card stands: the tool that asked waits
 * now (`pending`), or it waited when the app closed (`lapsed`: the card offers no choice of it).
 */
export function requestStands(request: Pick<PersonRequest, 'state'>): boolean {
  return request.state === 'pending' || request.state === 'lapsed';
}

/**
 * Whether a lapsed request can still be answered, as a message. Only a plain question: a request
 * with choices permits something (or sets something up) and only the tool that asks may act on
 * it, and a secret is never written into a conversation.
 */
export function takesLateAnswer(request: PersonRequest): boolean {
  return (
    request.type === 'question' &&
    request.questions.length > 0 &&
    request.choices.length === 0 &&
    request.questions.every((question) => question.secret !== true)
  );
}

export interface Question {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly hint: string | null;
  }[];
  readonly multiple: boolean;
  readonly allowText: boolean;
  /**
   * The answer is a secret (a password, a token): masked while typed, never
   * logged, never stored. The thread keeps only that it was answered.
   */
  readonly secret?: boolean;
}

/**
 * One of the tool's own decisions, in its order. A tool's list may have no
 * `deny` at all (accept / accept with an amendment / cancel): never assume one.
 */
export interface RequestChoice {
  readonly id: string;
  readonly label: string;
  readonly role: 'allow' | 'allowAlways' | 'deny' | 'other';
  /**
   * Picked when the person dismisses the request (Esc). At most one choice
   * has it; without one, Esc picks the `deny` choice, and does nothing when
   * there is neither.
   */
  readonly dismisses?: boolean;
}

export interface RequestAnswer {
  readonly choiceId: string | null;
  /**
   * Free text: the answer of a request with one open question, or a reason for
   * a denial. Older form, still read; `texts` and `note` say which is which.
   */
  readonly text: string | null;
  /** Picked option ids per question id. */
  readonly picks: Readonly<Record<string, readonly string[]>>;
  /** Typed answers per question id, for questions with `allowText`. */
  readonly texts?: Readonly<Record<string, string>>;
  /** With a `deny` choice: the person's reason, passed back to the tool. */
  readonly note?: string | null;
}

/**
 * How an answer reached a request, for the audit line every answer leaves in the host log:
 * a press or a key in the interface (`interface` when the caller did not say which), the
 * person's message sent while it waited (Send now), the chief of staff's tool, the tool that
 * asked, or a test hook.
 */
export type AnswerVia = 'press' | 'key' | 'interface' | 'sendNow' | 'chief' | 'tool' | 'test';

/** Something the interface can offer next to a notice: the tool's own label and command. */
export interface NoticeAction {
  readonly label: string;
  /** Shown to the person and run only by them (in a terminal), never by the app on its own. */
  readonly command: string;
}

export interface Notice {
  readonly level: 'info' | 'warn' | 'error';
  /** Machine code: `limitReached`, `compacted`, `modelChanged`, `interrupted`, `processExited`… */
  readonly code: string;
  /** In the tool's own words when the tool wrote it; kept whole. */
  readonly text: string;
  /** For `limitReached`: when the limit resets. */
  readonly resetsAt: number | null;
  /** A fix the tool names (a one-time setup, say). */
  readonly action?: NoticeAction | null;
  /**
   * What the notice is about, for the interface to act on: `memory` (a fact an
   * agent remembered: offer to undo it), `question` (a question that outlived
   * the call that asked it: offer to answer it), `routine`. The domain that
   * wrote the notice owns the id.
   */
  readonly subject?: NoticeSubject | null;
  /**
   * A routine or a watch whose life the notice is about, with `code` `ended` (it ended:
   * by its date, by its condition, or the agent ended it) or `stillWanted` (the agent asks
   * whether a temporary one that outlived its sense is still wanted). `subject` names it:
   * `{ kind: 'routine' | 'watch', id }`. Absent on every other notice.
   */
  readonly life?: NoticeLife | null;
}

export interface NoticeSubject {
  readonly kind: string;
  readonly id: string;
}

/** What a notice about a routine's or a watch's life says (see `Notice.life`). */
export interface NoticeLife {
  readonly kind: 'routine' | 'watch';
  /** Its name when the notice was written. */
  readonly name: string;
  /** `ended`: why it ended, in the person's terms. `stillWanted`: why the agent asks. */
  readonly reason: string;
  /** `stillWanted` only: how the person answered (`null` while it stands). */
  readonly answer?: 'keep' | 'end' | null;
  /** A watch's: what it follows, for its glyph. */
  readonly shape?: WatchShape;
}

export interface TurnSummary {
  readonly status: 'completed' | 'interrupted' | 'failed';
  readonly durationMs: number;
  /** The model that answered, as the tool names it. */
  readonly model: string | null;
  /** That model's name in the tool's model list, when the list was read; absent otherwise. */
  readonly modelName?: string;
  readonly filesChanged: number;
  readonly added: number;
  readonly removed: number;
  readonly error: string | null;
  /** Files the turn made that are not text: pictures under the answer, the rest as cards. Absent when none. */
  readonly media?: readonly MediaRef[];
}

/** Changes to a thread's items, batched (at most ~30 batches a second). */
export type ItemOp =
  | { readonly op: 'add'; readonly item: Item }
  | { readonly op: 'replace'; readonly item: Item }
  | { readonly op: 'append'; readonly id: string; readonly text: string };

// ------------------------------------------------------------------- limits

export interface ProviderLimits {
  readonly providerId: ProviderId;
  readonly account: string | null;
  readonly state: 'ok' | 'warning' | 'reached' | 'unknown';
  /**
   * Every window the tool reported for the whole account, as the tool counts
   * it. A window whose reset has passed is left out until the tool is asked
   * again: what it said before the reset is no longer true.
   */
  readonly windows: readonly LimitWindow[];
  /** When the tool reported these windows: the figure's age. */
  readonly updatedAt: number | null;
  /** Why there is nothing to show (the tool reports no usage); `null` otherwise. */
  readonly unavailable: string | null;
  /** When the app last asked the tool, whether or not it answered. */
  readonly checkedAt?: number | null;
  /** Why the last ask failed, in the tool's words when it gave some; `null` when it answered. */
  readonly error?: string | null;
  /** The plan the figure was read under: another plan signed in makes it someone else's. */
  readonly plan?: string | null;
  /**
   * A tool with no figure that refused a turn on its limit: its own sentence
   * ("Free usage limit reached.") and when it was seen. It holds until a turn
   * of that tool completes; never set beside windows, which say the limit.
   */
  readonly refusal?: { readonly text: string; readonly at: number } | null;
}

export interface LimitWindow {
  readonly id: string;
  /** The tool's own name for the window when it has one ("5-hour", "Weekly"). */
  readonly label: string;
  readonly usedPercent: number;
  readonly resetsAt: number | null;
  /**
   * How long the window lasts, when the tool says so or its name does
   * ("5-hour"). Without it nothing can say how far into the window now is.
   */
  readonly durationMs?: number | null;
}

// --------------------------------------------------------------- generation

/** A short, tool-less, one-shot piece of writing. Used for names and messages. */
export type GeneratePurpose = 'threadTitle' | 'branchName' | 'commitMessage' | 'pullRequest';

export interface GenerateRequest {
  readonly purpose: GeneratePurpose;
  /** The material: the first message, a diff summary, recent commit subjects… */
  readonly input: string;
  readonly cwd: string | null;
}

export interface GenerateResult {
  /** `threadTitle`, `branchName`: the text. `commitMessage`: subject. `pullRequest`: title. */
  readonly title: string;
  /** `commitMessage` and `pullRequest` body; empty otherwise. */
  readonly body: string;
  /**
   * Set by the engine: `model` when a tool wrote the text, `plain` when no tool
   * could and the engine answered without one. A caller that knows more about
   * the subject than the request says may prefer its own words to a plain answer.
   */
  readonly source?: 'model' | 'plain';
}

// ----------------------------------------------------------------- contract

export interface SessionsDomain {
  methods: {
    providers: { params: void; result: readonly ProviderStatus[] };
    refreshProviders: { params: void; result: readonly ProviderStatus[] };
    /** Controls of a provider, resolved for the given values (effort depends on the model). */
    controls: {
      params: {
        readonly providerId: ProviderId;
        readonly values: Readonly<Record<string, string>>;
      };
      result: readonly SessionControl[];
    };
    /**
     * What a new thread of a provider starts with: the values used last, by
     * control id. An unrestricted value is never among them.
     */
    defaults: {
      params: { readonly providerId: ProviderId };
      result: Readonly<Record<string, string>>;
    };
    /** Sets what new threads start with (Settings → Models). Returns what was kept. */
    setDefaults: {
      params: {
        readonly providerId: ProviderId;
        readonly controls: Readonly<Record<string, string>>;
      };
      result: Readonly<Record<string, string>>;
    };

    threads: {
      params: { readonly scope: ThreadScope | null; readonly archived: boolean };
      result: readonly Thread[];
    };
    thread: { params: { readonly id: string }; result: Thread | null };
    createThread: {
      params: {
        readonly scope: ThreadScope;
        readonly cwd: string;
        readonly providerId: ProviderId;
        readonly controls: Readonly<Record<string, string>>;
        readonly title: string | null;
        /** Extra instructions attached to every session of this thread. */
        readonly instructions: string | null;
      };
      result: Thread;
    };
    updateThread: {
      params: {
        readonly id: string;
        readonly title: string | null;
        readonly controls: Readonly<Record<string, string>> | null;
        readonly cwd: string | null;
        readonly archived: boolean | null;
        readonly unread: boolean | null;
      };
      result: Thread;
    };
    removeThread: { params: { readonly id: string }; result: void };
    forkThread: { params: { readonly id: string }; result: Thread };

    /** A page of items, newest last. `beforeSeq: null` reads the latest page. */
    items: {
      params: {
        readonly threadId: string;
        readonly beforeSeq: number | null;
        readonly limit: number;
      };
      result: { readonly items: readonly Item[]; readonly hasMore: boolean };
    };

    /**
     * Sends a message. With a turn running: `queue` waits for it to end, `steer`
     * joins it when the tool can, `auto` follows the person's setting.
     */
    send: {
      params: {
        readonly threadId: string;
        readonly text: string;
        readonly attachments: readonly Attachment[];
        readonly whenBusy: 'auto' | 'queue' | 'steer';
        /**
         * The window drew the message as it was sent, under these ids of its own making: the
         * item, and the turn it starts, are made under them, so what is on screen is the very
         * same thing and nothing is drawn a second time.
         */
        readonly drawn?: DrawnIds;
      };
      result: { readonly turnId: string | null; readonly queuedId: string | null };
    };
    interrupt: { params: { readonly threadId: string }; result: void };
    /**
     * Offers again, before the thread's next message, a tool's one-time setup the person left
     * for later. The setup still runs only from the person's answer. False: nothing to offer.
     */
    offerSetup: { params: { readonly threadId: string }; result: boolean };
    answer: {
      params: {
        readonly threadId: string;
        readonly requestId: string;
        readonly answer: RequestAnswer;
        /** How the person gave it: a press, or a key on the card. */
        readonly via?: 'press' | 'key';
      };
      result: void;
    };
    /**
     * What the person does with a request that lapsed when the app closed. `answer`: only for a
     * question (never a secret, never one that permits something): it goes on as the next message
     * of the conversation, saying what it answers. `askAgain`: the tool goes on and asks anew;
     * nothing is allowed by it. `dismiss`: nothing waits any more, and nothing runs.
     */
    settleLapsed: {
      params: {
        readonly threadId: string;
        readonly requestId: string;
        readonly act: 'answer' | 'askAgain' | 'dismiss';
        /** With `answer`; no choice can be given (`choiceId` stays `null`). */
        readonly answer: RequestAnswer | null;
        readonly via?: 'press' | 'key';
      };
      result: { readonly turnId: string | null; readonly queuedId: string | null };
    };
    /** Rewrites a queued message in its place; `text: null` takes it out of the queue. */
    editQueued: {
      params: {
        readonly threadId: string;
        readonly queuedId: string;
        readonly text: string | null;
        /** What it attaches from now on. Left out: what it had. */
        readonly attachments?: readonly Attachment[];
      };
      result: void;
    };

    limits: { params: void; result: readonly ProviderLimits[] };
    /**
     * Asks the tools for their usage again, through each tool's own way (never a
     * turn): one tool, or every tool when `providerId` is left out, and only
     * those whose last ask is older than `maxAgeMs` (a minute when left out).
     * The answer arrives as `limitsChanged`. The window calls it while it is
     * on screen; nothing asks while it is hidden.
     */
    refreshLimits: {
      params: { readonly providerId?: ProviderId | null; readonly maxAgeMs?: number } | undefined;
      result: void;
    };
    generate: { params: GenerateRequest; result: GenerateResult };

    /**
     * The window regained focus: probes and limits refresh when their last
     * reading is older than a minute. Cheap to call on every focus.
     */
    windowFocused: { params: void; result: void };
    /** Runs a queued message now: starts it when idle, steers it when the tool can, else moves it first. */
    sendQueued: {
      params: { readonly threadId: string; readonly queuedId: string };
      result: { readonly turnId: string | null; readonly queuedId: string | null };
    };
    /**
     * The full output of a tool call whose stored output was bounded
     * (`truncated: true`). `null` when the item has no saved output.
     */
    toolOutput: {
      params: { readonly threadId: string; readonly itemId: string };
      result: { readonly text: string } | null;
    };
    /**
     * The tool's own commands for a thread: what the thread's session reported,
     * else the last list that tool reported for any thread (kept across
     * restarts), else none. `threadId: null` asks for a thread not started yet.
     */
    commands: {
      params: { readonly providerId: ProviderId; readonly threadId: string | null };
      result: readonly ToolCommand[];
    };
    /**
     * The tool's own earlier sessions in a folder, newest first, read only: none that a thread of
     * the app already holds. Empty when the tool cannot list them (`listsSessions`).
     */
    earlierSessions: {
      params: { readonly providerId: ProviderId; readonly cwd: string };
      result: readonly EarlierSession[];
    };
  };
  events: {
    providersChanged: readonly ProviderStatus[];
    threadChanged: Thread;
    threadRemoved: { readonly id: string };
    itemsChanged: { readonly threadId: string; readonly ops: readonly ItemOp[] };
    limitsChanged: readonly ProviderLimits[];
    /** A session of this tool reported its commands: ask `commands` again. */
    commandsChanged: { readonly providerId: ProviderId; readonly threadId: string };
  };
}

// ----------------------------------------------------------------- settings

/** Executable path per provider id. Empty means "find it". */
const executablePaths: SettingSpec<Readonly<Record<string, string>>> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const entries = Object.entries(value);
    if (entries.length > 32) return undefined;
    const out: Record<string, string> = {};
    for (const [id, path] of entries) {
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) return undefined;
      if (typeof path !== 'string' || path.length > 1024) return undefined;
      if (path !== '') out[id] = path;
    }
    return out;
  },
};

export const WHEN_BUSY = ['queue', 'steer'] as const;

export const sessionsSettings = {
  /** What `send` does with `whenBusy: 'auto'` while a turn runs. */
  whenBusy: choice(WHEN_BUSY, 'queue'),
  /** Minutes an idle session stays open before its process is closed; 0 keeps it open. */
  idleCloseMinutes: integer(10, { min: 0, max: 1440 }),
  /** Provider used for titles, branch names and messages. Empty: the first ready one that can. */
  writerProvider: text('', 64),
  executablePaths,
  showReasoning: flag(true),
  /** A turn's steps are listed while it runs, instead of one line that opens. */
  showSteps: flag(false),
};
