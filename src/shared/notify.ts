/**
 * Notifications and attention: what tells the person that something needs
 * them, finished or failed while they were looking elsewhere.
 *
 * Host domains raise a notification with the `notify` service; the host's
 * notify domain decides, by the rules in `src/host/notify/rules.ts`, whether
 * it reaches the person and how: not at all, as a line inside the app, or as
 * a desktop notification. Main shows desktop notifications, the taskbar badge
 * and the tray; the window shows the in-app line and plays the sound.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`.
 */

import { choice, flag, integer } from './setting';

export const NOTIFY_KINDS = ['needsYou', 'done', 'failed', 'routine', 'info'] as const;
/**
 * `needsYou`: a request or a question waits for the person. `done`: work
 * finished while they were away. `failed`: it stopped on an error. `routine`:
 * a routine ran on its schedule. `info`: anything else worth a line.
 */
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/** Where a notification leads when it is clicked. */
export type NotifyTarget =
  | { readonly kind: 'thread'; readonly threadId: string }
  | {
      readonly kind: 'agent';
      readonly agentId: string;
      readonly threadId: string | null;
      /** The room the agent answered in, when the thread is its conversation for a room. */
      readonly roomId?: string | null;
      /**
       * The chief of staff whose task the thread is working on: its card in the chief's
       * conversation says the agent's state and carries what to do about it.
       */
      readonly chiefId?: string | null;
    }
  | { readonly kind: 'pullRequest'; readonly threadId: string; readonly number: number }
  /** A terminal of the Terminals view. */
  | { readonly kind: 'desk'; readonly id: string };

/** A notification as another domain raises it. */
export interface NotifyRequest {
  readonly kind: NotifyKind;
  /** What it is about: a thread's title, an agent's name. */
  readonly title: string;
  /** What happened, in one short line. */
  readonly body: string;
  readonly target: NotifyTarget | null;
  /** The one thing it is about, when that can stop needing the person on its own. */
  readonly about?: NotifyAbout;
}

/** A watch that stopped looking (`stoppedAt`: that stop, so a later one is told on its own). */
export interface NotifyAbout {
  readonly kind: 'watch';
  readonly id: string;
  readonly stoppedAt: number;
}

/** The older shape the agents domain sends; read as a request. */
export interface Notification {
  readonly title: string;
  readonly body: string;
  /** What a click opens: an agent's conversation. */
  readonly agentId: string | null;
  readonly threadId: string | null;
  readonly urgency: 'normal' | 'high';
  readonly about?: NotifyAbout;
}

/**
 * Notifies the person (`ctx.service('notify')`). Resolves `false` when the
 * person turned that kind of notification off, `true` when it was let through
 * (it may still be held back because the person is looking at its target).
 */
export interface NotifyService {
  notify(request: NotifyRequest | Notification): Promise<boolean>;
  /** The person is looking at that target now (the window focused and showing it). */
  onScreen?(target: NotifyTarget): boolean;
  /**
   * Hears each notification the person lets reach the desktop, whatever became of it there: one
   * held back because its target was on screen is told here too. For who is told elsewhere (their
   * phone). Returns the remover.
   */
  onRaised?(listener: (request: NotifyRequest) => void): () => void;
  /**
   * When the person was last at the window: it had the focus and they pressed something. `null`:
   * not now, it is behind others or away.
   */
  attendedAt?(): number | null;
  /** Whether what a notification is about still waits for the person. */
  waits?(target: NotifyTarget): boolean;
}

/** What the window reports about the person, on every change. */
export interface Presence {
  /** The window has the keyboard focus. */
  readonly focused: boolean;
  /** The window is on screen (not in the tray, not minimized). */
  readonly visible: boolean;
  /** The Code thread on screen. */
  readonly threadId: string | null;
  /** The agent whose conversation is on screen. */
  readonly agentId: string | null;
  /** The room on screen: its members' answers there are seen as they arrive. */
  readonly roomId?: string | null;
  /** The terminals of the desk the person sees: on the page on screen, in the view on screen. */
  readonly deskIds?: readonly string[];
  /** When the person last typed in the window; `null` when not recently. */
  readonly typedAt: number | null;
  /**
   * When the person last pressed a key or the pointer anywhere in the window, reported at
   * most once a minute; absent from older windows.
   */
  readonly activeAt?: number | null;
}

export type Delivery = 'inApp' | 'desktop';

/** A notification that reaches the person. */
export interface Shown {
  readonly id: string;
  readonly kind: NotifyKind;
  readonly title: string;
  readonly body: string;
  readonly target: NotifyTarget | null;
  /** `desktop`: main shows it; `inApp`: the window shows one line. */
  readonly delivery: Delivery;
  /** The window plays the kind's sound. */
  readonly sound: boolean;
  /** Main flashes the taskbar button once. */
  readonly flash: boolean;
  /**
   * Scripted runs only (`COMPLOT_TEST_NOTIFY=record`): the sound runs through
   * the audio graph without reaching the speakers.
   */
  readonly muted: boolean;
  readonly at: number;
}

/** Why a notification did or did not reach the person. */
export type DecisionReason =
  /** The person turned this kind off. */
  | 'off'
  /** Its target is on screen in the focused window. */
  | 'onScreen'
  /** The person is typing in its target. */
  | 'typing'
  /** Too many in a short time; it only counts in the badge and the tray. */
  | 'rateLimited'
  | 'inApp'
  | 'desktop';

/** One decision of the rules, kept for tests (`COMPLOT_TEST_NOTIFY`). */
export interface Decision {
  readonly kind: NotifyKind;
  readonly title: string;
  readonly body: string;
  readonly target: NotifyTarget | null;
  readonly reason: DecisionReason;
  readonly sound: boolean;
  readonly at: number;
}

/** Something that is working or waits for the person, for the tray and the badge. */
export interface AttentionEntry {
  /** `thread:<id>`, `desk:<id>` or `agent:<id>`. */
  readonly key: string;
  readonly label: string;
  readonly target: NotifyTarget;
}

export interface Attention {
  readonly working: readonly AttentionEntry[];
  readonly needsYou: readonly AttentionEntry[];
}

export interface NotifyDomain {
  methods: {
    /** Raises a notification from the window (a long task of its own that finished). */
    notify: { params: NotifyRequest; result: boolean };
    /** The window says what is on screen and whether it has the focus. */
    report: { params: Presence; result: void };
    attention: { params: undefined; result: Attention };
    /** Main: the person clicked a desktop notification or a tray entry. */
    opened: { params: { readonly target: NotifyTarget }; result: void };
    /** Test hook (`COMPLOT_TEST_NOTIFY`, never packaged): the latest decisions, oldest first. */
    decisions: { params: undefined; result: readonly Decision[] };
  };
  events: {
    shown: Shown;
    attentionChanged: Attention;
    /** The window shows this target (a clicked notification or tray entry). */
    open: NotifyTarget;
  };
}

// ----------------------------------------------------------------- settings

export const DELIVERY_CHOICES = ['off', 'inApp', 'desktop'] as const;
export type DeliveryChoice = (typeof DELIVERY_CHOICES)[number];

export const notifySettings = {
  needsYou: choice(DELIVERY_CHOICES, 'desktop'),
  done: choice(DELIVERY_CHOICES, 'desktop'),
  failed: choice(DELIVERY_CHOICES, 'desktop'),
  routine: choice(DELIVERY_CHOICES, 'inApp'),
  info: choice(DELIVERY_CHOICES, 'inApp'),
  /** The two short sounds: finished, and needs you. */
  sounds: flag(true),
  volume: integer(60, { min: 0, max: 100 }),
  /** The count on the taskbar button, and one flash when something starts to need the person. */
  taskbar: flag(true),
};

// --------------------------------------------------------------- validation

const MAX_TITLE = 200;
const MAX_BODY = 500;

export function isNotifyKind(value: unknown): value is NotifyKind {
  return typeof value === 'string' && (NOTIFY_KINDS as readonly string[]).includes(value);
}

/** Ids are opaque: any short text without control characters. */
const isId = (x: unknown): x is string =>
  typeof x === 'string' &&
  x.length > 0 &&
  x.length <= 256 &&
  ![...x].some((c) => c.charCodeAt(0) < 32);

/** A target from across a process boundary, or `undefined` when it is not one. */
export function parseTarget(value: unknown): NotifyTarget | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'object' || value === undefined) return undefined;
  const v = value as Record<string, unknown>;
  const id = isId;
  if (v.kind === 'thread' && id(v.threadId)) return { kind: 'thread', threadId: v.threadId };
  if (v.kind === 'agent' && id(v.agentId) && (v.threadId === null || id(v.threadId))) {
    const roomId = v.roomId === undefined || v.roomId === null || !id(v.roomId) ? null : v.roomId;
    const chiefId =
      v.chiefId === undefined || v.chiefId === null || !id(v.chiefId) ? null : v.chiefId;
    return {
      kind: 'agent',
      agentId: v.agentId,
      threadId: v.threadId as string | null,
      ...(roomId === null ? {} : { roomId }),
      ...(chiefId === null ? {} : { chiefId }),
    };
  }
  if (
    v.kind === 'pullRequest' &&
    id(v.threadId) &&
    typeof v.number === 'number' &&
    Number.isInteger(v.number) &&
    v.number > 0
  ) {
    return { kind: 'pullRequest', threadId: v.threadId, number: v.number };
  }
  if (v.kind === 'desk' && isId(v.id)) return { kind: 'desk', id: v.id };
  return undefined;
}

/** A request from across a process boundary, or `undefined` when it is not one. */
export function parseRequest(value: unknown): NotifyRequest | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (!isNotifyKind(v.kind)) return undefined;
  if (typeof v.title !== 'string' || typeof v.body !== 'string') return undefined;
  const target = parseTarget(v.target ?? null);
  if (target === undefined) return undefined;
  return {
    kind: v.kind,
    title: v.title.slice(0, MAX_TITLE),
    body: v.body.slice(0, MAX_BODY),
    target,
  };
}

export function parsePresence(value: unknown): Presence | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const optId = (x: unknown): x is string | null => x === null || isId(x);
  if (typeof v.focused !== 'boolean' || typeof v.visible !== 'boolean') return undefined;
  if (!optId(v.threadId) || !optId(v.agentId)) return undefined;
  if (v.roomId !== undefined && !optId(v.roomId)) return undefined;
  if (v.typedAt !== null && (typeof v.typedAt !== 'number' || !Number.isFinite(v.typedAt))) {
    return undefined;
  }
  const activeAt =
    typeof v.activeAt === 'number' && Number.isFinite(v.activeAt) ? v.activeAt : null;
  if (v.activeAt !== undefined && v.activeAt !== null && activeAt === null) return undefined;
  const deskIds = v.deskIds ?? [];
  if (!Array.isArray(deskIds) || deskIds.length > 100 || !deskIds.every(isId)) return undefined;
  return {
    focused: v.focused,
    visible: v.visible,
    threadId: v.threadId,
    agentId: v.agentId,
    roomId: (v.roomId as string | null | undefined) ?? null,
    deskIds,
    typedAt: v.typedAt as number | null,
    activeAt,
  };
}

/** The key a target is grouped by: one notification per thread or agent at a time. */
export function targetKey(target: NotifyTarget | null): string {
  if (target === null) return 'app';
  switch (target.kind) {
    case 'thread':
      return `thread:${target.threadId}`;
    case 'agent':
      return `agent:${target.agentId}`;
    case 'pullRequest':
      return `pr:${target.threadId}:${target.number}`;
    case 'desk':
      return `desk:${target.id}`;
  }
}
