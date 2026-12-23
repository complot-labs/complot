/**
 * The desk: the Terminals view of the Code section. A terminal of the desk is a coding tool (or a
 * plain shell) running in a real terminal, in a project's folder or in a copy of it, and it is
 * remembered: after a quit it is still there, asleep, and the tool brings its own conversation
 * back when the person wakes it.
 *
 * The `terminal` domain owns the shells and their output; this one owns what they are for: which
 * tool, whose project, what it is doing, how it is named, and where it stands on the screen.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

/** The tools a terminal can be opened with, in the order they are offered. */
export const DESK_TOOLS = [
  'claude',
  'codex',
  'antigravity',
  'opencode',
  'cursor',
  'grok',
  'pi',
] as const;
export type DeskToolId = (typeof DESK_TOOLS)[number];

/** A tool as the chooser shows it. */
export interface DeskTool {
  readonly id: DeskToolId;
  /** The product's name, as its maker writes it. */
  readonly name: string;
  readonly installed: boolean;
  /** The maker's own command line that installs it here; null when there is none to run. */
  readonly install: string | null;
  /** Its earlier conversations in a folder can be read (`earlier`). */
  readonly lists?: boolean;
}

/**
 * `starting`: its program is not up yet · `working`: a turn runs · `needs`: it waits for the
 * person's answer · `idle`: it waits for the next message, or a shell for a command ·
 * `asleep`: nothing runs, and waking it starts it again (a quit, a tool that ended).
 */
export type DeskState = 'starting' | 'working' | 'needs' | 'idle' | 'asleep';

/** What a terminal's running command serves on this computer. */
export interface DeskServes {
  /** `expo`: the dev server of the project's own Expo app; `web`: any other local page. */
  readonly kind: 'expo' | 'web';
  readonly url: string;
}

export interface DeskTerminal {
  readonly id: string;
  readonly projectId: string;
  /** Null: a plain shell. */
  readonly tool: DeskToolId | null;
  /** What the person named it, else what the tool calls its conversation, else the tool's name. */
  readonly title: string;
  readonly state: DeskState;
  /** The session of the `terminal` domain that runs it; null while it is asleep. */
  readonly terminalId: string | null;
  /** The folder it works in: the project's, or its own copy. */
  readonly cwd: string;
  /** The branch of its own copy; null when it works in the project's folder. */
  readonly branch: string | null;
  /** What it serves now, once it answers. */
  readonly serves: DeskServes | null;
  /** Woken, the tool brings its own conversation back. */
  readonly resumes: boolean;
  /** Its conversation can go on as a chat thread now. */
  readonly chats: boolean;
  /** Something happened in it that the person has not looked at. */
  readonly unread: boolean;
  /** Asleep because its last start failed. */
  readonly failed?: boolean;
  /**
   * Asleep, but it ran when the app closed: the window brings it back by itself (`comeBack`).
   * `soon`: once its place is on screen · `room`: this computer had too little memory free for it,
   * and it stays asleep until its place is shown again.
   */
  readonly returns?: 'soon' | 'room';
  /** The person took it off the screen: it goes on as it was, and is shown when they ask for it. */
  readonly hidden?: boolean;
  readonly createdAt: number;
  readonly activeAt: number;
}

export interface OpenDeskTerminal {
  readonly projectId: string;
  /** Null: a plain shell. A tool that is not installed is installed first, in the same terminal. */
  readonly tool: DeskToolId | null;
  /** In a copy of its own, as a new thread's. */
  readonly worktree?: boolean;
  /** In the folder of this terminal of the same project, its own copy too. Never with `worktree`. */
  readonly beside?: string;
  /** A shell's first command line. */
  readonly command?: string;
  /**
   * Goes on with this earlier conversation of the tool, one that `earlier` lists for the project.
   * Never with `worktree` nor `beside`: a tool finds its conversations by their folder.
   */
  readonly earlier?: string;
  readonly cols?: number;
  readonly rows?: number;
}

/** A conversation a tool had in a project's folder, as the tool keeps it (only read). */
export interface DeskEarlier {
  readonly tool: DeskToolId;
  /** The tool's own id for it. */
  readonly conversation: string;
  /** What the tool calls it, or how it began; null when it says neither. */
  readonly title: string | null;
  /** Null when the tool does not say. */
  readonly updatedAt: number | null;
}

// ------------------------------------------------------- where things stand

/**
 * Rows and columns; a leaf is the id of a desk terminal, or a tab of a project's side panel,
 * `tab:<projectId>/<tabId>` (made and read by the side panel alone), or one phone with the
 * project's Expo app on it, `phone:<projectId>/<tabId>`: which phone it is stands in that tab of
 * the project's panel, one the panel itself never shows.
 */
export type DeskTree = string | DeskSplit;
export interface DeskSplit {
  readonly dir: 'row' | 'col';
  readonly kids: readonly DeskTree[];
  /**
   * The share of each kid, in any unit. A kid of phones alone has no share: it takes the room its
   * own shape asks for, and here stands how much of that room it has, 1 being all of it.
   */
  readonly sizes: readonly number[];
}

const PHONE = 'phone:';
/** The kind of the tab a phone is kept in, in its project's panel. The panel has no such kind. */
export const PHONE_TAB = 'phone';

/** A leaf that is a phone. */
export const isPhoneLeaf = (leaf: string): boolean => leaf.startsWith(PHONE);

export const phoneLeaf = (projectId: string, tabId: string): string =>
  `${PHONE}${projectId}/${tabId}`;

/** Null for a leaf that is no phone, or that names none. */
export function readPhoneLeaf(
  leaf: string,
): { readonly projectId: string; readonly tabId: string } | null {
  const parts = /^phone:([^/]+)\/([^/]+)$/.exec(leaf);
  return parts === null ? null : { projectId: parts[1] as string, tabId: parts[2] as string };
}

export interface DeskPage {
  readonly tree: DeskTree;
  /** Arranged by the app, until the person moves or sizes something in it. */
  readonly auto: boolean;
  readonly focus: string | null;
}

/** One screen of terminals: a project's, or every project's (`DESK_ALL`). */
export interface DeskLayout {
  readonly pages: readonly DeskPage[];
  /** The page on screen. */
  readonly at: number;
  /** Where the hidden ones stood, in the order they were hidden. */
  readonly hidden?: readonly DeskSpot[];
}

/** Where a hidden terminal stood on a screen, so that it can stand there again. */
export interface DeskSpot {
  readonly leaf: string;
  /** Its page as it was with it, the ones hidden from it before in their places too. */
  readonly tree: DeskTree;
  /** That page after the last of them was hidden or shown; null: nothing was left of it. */
  readonly left: DeskTree | null;
  readonly auto: boolean;
  /** Which page that was. */
  readonly at: number;
}

/** The screen of every project's terminals, in place of a project id. */
export const DESK_ALL = '*';

export const DESK_LIMITS = {
  /** Terminals remembered at once. */
  terminals: 60,
  /** Closed ones kept for a project, to come back. */
  closed: 5,
  pages: 20,
  /** Leaves of one page. */
  leaves: 12,
  /** Phones a project has among its terminals. */
  phones: 3,
  /** Characters kept of what is typed before a program reads: a line's worth. */
  early: 400,
} as const;

/** The thread id under which a project's side panel is kept while the Terminals view is on screen. */
export const deskPanelId = (projectId: string): string => `desk:${projectId}`;

/** RPC contract of the desk domain. */
export interface DeskDomain {
  methods: {
    /** Every tool of `DESK_TOOLS`. At once, from what is known; news arrive as `toolsChanged`. */
    tools: { params: undefined; result: readonly DeskTool[] };
    /** Every terminal of the desk, oldest first. */
    list: { params: undefined; result: readonly DeskTerminal[] };
    open: { params: OpenDeskTerminal; result: DeskTerminal };
    /** Starts an asleep one again: the tool with its own conversation, a shell in its folder. */
    wake: {
      params: { readonly id: string; readonly cols?: number; readonly rows?: number };
      result: DeskTerminal;
    };
    /**
     * The window's alone: one that `returns` starts again without a press, as `wake` would, when
     * this computer has room for it; the answer is how it is after that. Nothing is installed nor
     * made again for it: one that needs that did not start, and waits for the person.
     */
    comeBack: {
      params: { readonly id: string; readonly cols?: number; readonly rows?: number };
      result: DeskTerminal;
    };
    /**
     * The window's alone: what was typed into its place before there was a program in it, one line
     * of at most `DESK_LIMITS.early` characters. Only while it is `starting`; the program gets it
     * once it reads, as text at its prompt, never sent.
     */
    early: { params: { readonly id: string; readonly text: string }; result: void };
    /** Empty: back to the tool's own name for it. */
    rename: { params: { readonly id: string; readonly title: string }; result: DeskTerminal };
    /** Takes it off every screen, or back onto them. What runs in it goes on untouched. */
    hide: { params: { readonly id: string; readonly hidden: boolean }; result: DeskTerminal };
    /** The person looks at it: nothing in it is unread. */
    seen: { params: { readonly id: string }; result: void };
    /**
     * Ends what runs in it and forgets it. Its copy of the project goes only when nothing in it
     * would be lost; `kept` is the folder that stayed.
     */
    close: { params: { readonly id: string }; result: { readonly kept: string | null } };
    /**
     * What was closed last in a project and can come back with its own conversation, latest
     * first, `DESK_LIMITS.closed` at most. Kept over a restart; all `asleep`.
     */
    closed: { params: { readonly projectId: string }; result: readonly DeskTerminal[] };
    /** A closed one comes back under its own id, and is woken. */
    reopen: {
      params: { readonly id: string; readonly cols?: number; readonly rows?: number };
      result: DeskTerminal;
    };
    /**
     * The tool's own earlier conversations in the project's folder, newest first, less the ones a
     * terminal or a chat holds. Reading them may start the tool for a moment, so each is asked
     * apart. Empty for a tool that does not list them (`DeskTool.lists`).
     */
    earlier: {
      params: { readonly projectId: string; readonly tool: DeskToolId };
      result: readonly DeskEarlier[];
    };
    /** Its conversation goes on as a chat thread, with the tool's own resume; the terminal ends. */
    toChat: { params: { readonly id: string }; result: { readonly threadId: string } };
    /** A chat thread's conversation goes on in a terminal, with the tool's own resume. */
    fromChat: { params: { readonly threadId: string }; result: DeskTerminal };
    /** Null: never arranged. `place` is a project id or `DESK_ALL`. */
    layout: { params: { readonly place: string }; result: DeskLayout | null };
    saveLayout: {
      params: { readonly place: string; readonly layout: DeskLayout };
      result: void;
    };
  };
  events: {
    changed: DeskTerminal;
    removed: { readonly id: string };
    toolsChanged: readonly DeskTool[];
  };
}
