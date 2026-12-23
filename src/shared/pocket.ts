/**
 * The pocket: the person reaches this Complot from their own phone. The app serves a page of its
 * own on this computer alone (127.0.0.1), and the person's private network (Tailscale) carries it
 * to the phone over HTTPS, at home and away alike. Off until the person turns it on; nothing
 * listens while it is off.
 *
 * Two sides call this domain: the window (Settings › Phone) and a paired phone. What a phone may
 * call, here and in every other domain, is one closed list: `src/host/pocket/gate.ts`.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`; times are epoch
 * milliseconds.
 */

import type { NotifyTarget } from './notify';
import type { SettingsSnapshot } from './settings';

export const POCKET_LIMITS = {
  /** Phones paired at once. */
  phones: 5,
  /** How long the code of a QR lets a phone ask. */
  inviteMs: 5 * 60_000,
  /** A phone that was not here for this long is no longer paired. */
  idleMs: 60 * 24 * 60 * 60_000,
  /** A picture sent from the phone. */
  pictureBytes: 5 * 1024 * 1024,
  /** Threads, and terminals, whose news a page hears as they happen. */
  watched: 4,
} as const;

// ------------------------------------------------------------- the computer

/**
 * What the road to the phone still lacks, in the order the person goes through it. Only the
 * first one missing is ever told.
 *
 * `install`: Tailscale is not on this computer · `closed`: it is, and its program does not run ·
 * `otherUser`: another person of this Windows uses it · `signIn`: it is not signed in ·
 * `approve`: its network asks its owner to let this computer in · `start`: it is signed in and
 * turned off · `https`: its network does not give secure addresses yet (or does not let a computer
 * serve one) · `busy`: something else of the person's is already served at the
 * address · `public`: the address is open to the whole internet, so nothing is served ·
 * `failed`: Tailscale answered something else, in its own words (`detail`) · `ready`.
 */
export const POCKET_STEPS = [
  'install',
  'closed',
  'otherUser',
  'signIn',
  'approve',
  'start',
  'https',
  'busy',
  'public',
  'failed',
  'ready',
] as const;
export type PocketStep = (typeof POCKET_STEPS)[number];

export interface PocketRoad {
  readonly step: PocketStep;
  /** `failed`: what Tailscale said, in its own words. */
  readonly detail: string | null;
  /** Where the phone finds this computer, once `ready`: `https://<name>.<network>.ts.net`. */
  readonly address: string | null;
}

export type PocketPhoneKind = 'iphone' | 'android' | 'other';

export interface PocketPhone {
  readonly id: string;
  readonly name: string;
  readonly kind: PocketPhoneKind;
  readonly pairedAt: number;
  readonly seenAt: number;
  /** Its page is open now. */
  readonly here: boolean;
  /** It asked to be told when something needs the person. */
  readonly notified: boolean;
}

/** A phone that read the QR and waits to be let in. */
export interface PocketAsk {
  readonly id: string;
  readonly name: string;
  readonly kind: PocketPhoneKind;
  /** The same two digits the phone shows. */
  readonly number: string;
}

export interface PocketState {
  readonly on: boolean;
  /** Null until it is turned on. */
  readonly road: PocketRoad | null;
  readonly phones: readonly PocketPhone[];
  readonly asking: PocketAsk | null;
  /**
   * The person was told that turning HTTPS on writes this computer's name in the public record of
   * certificates, and went on.
   */
  readonly toldPublicName: boolean;
}

/** What the QR says. A new one each time its box opens; the one before it no longer works. */
export interface PocketInvite {
  readonly url: string;
  readonly expiresAt: number;
}

// ---------------------------------------------------------------- the phone

/** Who a page is to the computer: what it needs before it is connected. */
export interface PocketMe {
  readonly phone: string;
  /** The computer's own name. */
  readonly computer: string;
  readonly language: 'en' | 'es';
}

/** How the app is set, as far as a phone's page draws by it. Read only; no other setting goes out. */
export interface PocketLook {
  readonly language: SettingsSnapshot['general.language'];
  readonly accent: SettingsSnapshot['appearance.accent'];
  readonly accentColor: SettingsSnapshot['appearance.accentColor'];
  readonly contrast: SettingsSnapshot['appearance.contrast'];
  readonly diffPalette: SettingsSnapshot['appearance.diffPalette'];
  readonly showReasoning: boolean;
  readonly mergeMethod: SettingsSnapshot['hosting.mergeMethod'];
  readonly deleteBranchOnMerge: SettingsSnapshot['hosting.deleteBranchOnMerge'];
  readonly defaultBranch: SettingsSnapshot['ship.defaultBranch'];
}

/**
 * What is on the phone's screen. The items of a thread and the output of a terminal go out only
 * while they are here; `POCKET_LIMITS.watched` of each at most.
 */
export interface PocketWatch {
  readonly threadIds: readonly string[];
  /** Sessions of the `terminal` domain (`DeskTerminal.terminalId`). */
  readonly terminalIds: readonly string[];
}

/** What the browser gave for this page (`PushSubscription.toJSON()`). */
export interface PocketSubscription {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

/** What a notification on the phone carries, read by the page's worker. */
export interface PocketNotice {
  /** Notices of one thing share it: a later one takes the place of the one before. */
  readonly tag: string;
  readonly title: string;
  readonly body: string;
  /** What a tap opens. */
  readonly target: NotifyTarget | null;
  /** It was answered on the computer: what is shown under `tag` goes. */
  readonly over: boolean;
}

/** RPC contract of the pocket domain. */
export interface PocketDomain {
  methods: {
    // The window's.
    state: { params: undefined; result: PocketState };
    turnOn: { params: undefined; result: PocketState };
    /** Ends every phone's connection and undoes what was made in Tailscale; the pairings stay. */
    turnOff: { params: undefined; result: PocketState };
    /** Reads the road again: the person finished a step. */
    refresh: { params: undefined; result: PocketState };
    /** Opens what the step needs in the person's browser: Tailscale's own page for it. */
    openStep: { params: undefined; result: void };
    /** The person read what turning HTTPS on writes in public. */
    tellPublicName: { params: undefined; result: PocketState };
    /** A new code. Refused (`pocket.full`) with five phones. */
    invite: { params: undefined; result: PocketInvite };
    /** The box with the QR closed: its code no longer works. */
    endInvite: { params: undefined; result: void };
    /** The person's answer to a phone that asks. */
    answer: { params: { readonly id: string; readonly letIn: boolean }; result: PocketState };
    /** At once: its connections close, its key and its notifications end. */
    remove: { params: { readonly id: string }; result: PocketState };
    /**
     * Main's: whether the computer is kept from going to sleep by itself (`src/main/awake.ts`). It
     * is while this is on, a phone is paired and something works.
     */
    awake: { params: undefined; result: boolean };

    // A phone's.
    look: { params: undefined; result: PocketLook };
    watch: { params: PocketWatch; result: void };
    /**
     * Names a file of a thread for this page: from then on it is at `DOOR.file` + `id`, an id of
     * the page's own making (32 letters and digits), so that no path is ever in an address. The
     * file itself is checked when it is asked for. `Connection.fileUrl` does this.
     */
    file: {
      params: {
        readonly id: string;
        readonly threadId: string;
        readonly path: string;
        /** The width of a small picture; null: the file itself. */
        readonly width: number | null;
      };
      result: void;
    };
    /** The key notifications are signed with, for `pushManager.subscribe`. */
    pushKey: { params: undefined; result: string };
    subscribe: { params: PocketSubscription; result: void };
    unsubscribe: { params: undefined; result: void };
  };
  events: {
    changed: PocketState;
    awakeChanged: boolean;
    lookChanged: PocketLook;
  };
}

/**
 * The addresses of the page's own server. Everything under `/door/` is the host's; everything
 * else is one of the page's own files.
 */
export const DOOR = {
  /** Who this page is: `PocketMe`, or `null` for any page without a key that opens the door. */
  me: '/door/me',
  /** `{ code, model }` → `{ ticket, number }`. */
  pair: '/door/pair',
  /** `{ ticket }` → `{ state: 'asking' | 'in' }`; held open while the person decides. */
  wait: '/door/wait',
  /** `{ code }`: the first start from the Home Screen. */
  home: '/door/home',
  /** This page forgets the computer, and the computer this phone. */
  leave: '/door/leave',
  /** A picture for a message, as it is; answers what `code.storeImage` does. */
  picture: '/door/picture',
  /** `/door/file/<id>`, see `pocket.file`. */
  file: '/door/file/',
  socket: '/door/socket',
  /**
   * `{ pass }`: opens the socket once, within seconds, in place of the cookie. A restored page of
   * Safari's sends its cookies with every request but not with a socket (WebKit bugs 200345 and
   * 232666).
   */
  pass: '/door/pass',
} as const;

/** The socket's protocol; a pass is offered beside it, so that it is in no address. */
export const SOCKET_PROTOCOL = 'complot';

/** The address a QR holds ends in `#pair=<code>`: what stands after `#` never leaves the phone. */
export const PAIR_KEY = 'pair';
/** A Home Screen icon opens `/?home=<code>`: in the question, which an icon keeps for sure. */
export const HOME_KEY = 'home';
/** What a tapped notification opens, when no page was open: a `NotifyTarget`. */
export const TARGET_KEY = 'open';
