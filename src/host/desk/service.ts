import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { freemem } from 'node:os';
import { basename } from 'node:path';
import type { Logger } from '../../node/log';
import {
  DESK_LIMITS,
  DESK_TOOLS,
  type DeskDomain,
  type DeskEarlier,
  type DeskLayout,
  type DeskServes,
  type DeskState,
  type DeskTerminal,
  type DeskTool,
  type DeskToolId,
  isPhoneLeaf,
  type OpenDeskTerminal,
  readPhoneLeaf,
} from '../../shared/desk';
import type { NotifyKind, NotifyService } from '../../shared/notify';
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderStatus } from '../../shared/sessions';
import type { TerminalInfo } from '../../shared/terminal';
import type { AccountsService } from '../accounts/service';
import type { CodeTurns, ProjectCopy } from '../code/service';
import type { GitService } from '../git/service';
import type { BusyTracker } from '../kernel/busy';
import type { ProjectsService } from '../projects/service';
import { SESSION_ID } from '../sessions/earlier';
import type { SendRefusal, SessionsService } from '../sessions/engine/service';
import type { TerminalProgram, TerminalService } from '../terminal/service';
import type { ProgramSignal } from '../terminal/session';
import {
  claudeHolds,
  claudeSession,
  type HomeEnv,
  logsPrompts,
  promptsBetween,
  sentTo,
} from './conversations';
import { Helps } from './help';
import { hasNpm, installProgram, joinPaths, locatePi, pathFrom } from './install';
import { cleanLayout, parseLayout } from './layout';
import { Reader } from './reader';
import { isOwn, lookForServer, METRO_WAITS, stillServes } from './serves';
import { closedOf, type DeskStore, type Kept } from './store';
import { type DeskToolSpec, programAt, TOOL_SPECS, type ToolProgram } from './tools';

type Events = DeskDomain['events'];

/** The desk as other host domains use it (`ctx.service('desk')`). */
export interface DeskWaits {
  /** Whether that terminal still waits for the person's answer. */
  waits(id: string): boolean;
}

export interface DeskWords {
  readonly finished: string;
  readonly failed: string;
  readonly failedWith: (error: string) => string;
  readonly waiting: string;
  readonly waitingFor: (what: string) => string;
  /** To someone who writes in a chat whose conversation is open in a terminal. */
  readonly openInTerminal: string;
  /** The quiet line in that chat. */
  readonly wentToTerminal: string;
  /** The same, back: a chat opens without what was said before it. */
  readonly cameFromTerminal: string;
}

export interface DeskServiceOptions {
  readonly store: DeskStore;
  readonly dataDir: string;
  readonly log: Logger;
  readonly busy: BusyTracker;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly words: () => DeskWords;
  readonly terminal: Pick<
    TerminalService,
    | 'create'
    | 'close'
    | 'get'
    | 'rename'
    | 'write'
    | 'letKeys'
    | 'screen'
    | 'onSignal'
    | 'onExit'
    | 'onChange'
    | 'onLine'
  >;
  readonly sessions: Pick<
    SessionsService,
    | 'providers'
    | 'knownProviders'
    | 'programPath'
    | 'refreshProviders'
    | 'thread'
    | 'subscribe'
    | 'addSendGuard'
    | 'note'
    | 'updateThread'
    | 'conversationOf'
    | 'letGo'
    | 'heldConversations'
    | 'toolSessions'
    | 'addConversationHolder'
  >;
  readonly code: Pick<CodeTurns, 'workspace' | 'makeCopy' | 'remakeCopy' | 'dropCopy' | 'adopt'>;
  readonly projects: Pick<ProjectsService, 'get' | 'whenDetected' | 'touch' | 'onRemoved' | 'list'>;
  readonly accounts: Pick<AccountsService, 'environment'>;
  readonly git: Pick<GitService, 'holdFolder'>;
  readonly notify: NotifyService;
  /** The person's setting: what ran when the app closed comes back by itself. */
  readonly comesBack: () => boolean;
  /** Replaceable in tests. */
  readonly freeMemory?: () => number;
  readonly helps?: Helps;
  readonly programOf?: (tool: DeskToolId, path: string | null) => ToolProgram | null;
  readonly installLine?: (spec: DeskToolSpec) => string | null;
  readonly homeEnv?: () => HomeEnv;
  readonly now?: () => number;
}

interface Size {
  readonly cols?: number;
  readonly rows?: number;
}

interface Begin extends Size {
  /** Nobody pressed anything: nothing is installed for it, nor a copy that went made again. */
  readonly byItself?: boolean;
  /** In a copy of its own, made first. */
  readonly copy?: boolean;
  /** A shell's first command line. */
  readonly command?: string;
}

/** What runs in a terminal now, and what is known of it. Gone when it is asleep. */
interface Live {
  /** Null while what it needs is made ready (a copy, an install, the tool's own help). */
  terminalId: string | null;
  readonly controller: AbortController;
  /** Null until its own program runs (an install is not it). */
  reader: Reader | null;
  /** The environment the tool runs in, as far as its home goes. */
  env: HomeEnv;
  pid: number;
  /** When it was started with a conversation to go on with; null: with a new one. */
  resumedAt: number | null;
  /** What was typed into its place before its own program was there. */
  early: string;
  /** When the person last pressed Enter in it. */
  enteredAt: number | null;
  /** The program said there is nothing to come back to: it holds once it stays after saying it. */
  cleared: ReturnType<typeof setTimeout> | null;
  releaseBusy: (() => void) | null;
  releaseFolder: (() => void) | null;
  serves: DeskServes | null;
  /** The Expo server said it waits. */
  metro: boolean;
  serveTimers: ReturnType<typeof setTimeout>[];
  /** Counts the ends of what was served: a look that began before one says nothing after it. */
  serveEnds: number;
  /** A look is on its way: reading who holds a port takes seconds on a busy computer. */
  looking: boolean;
  /** The addresses last looked at. */
  servePrinted: string;
  checkedAt: number;
  /** A shell's foreground command, once it has run for a moment. */
  command: string | null;
  /** The same as the shell said it last: it may read it in pieces. */
  running: string;
  commandTimer: ReturnType<typeof setTimeout> | null;
}

interface Entry {
  readonly kept: Kept;
  live: Live | null;
  /** The session that ended last: its screen stays to be read until it is woken or closed. */
  lastSession: string | null;
  /** What was last published. */
  said: string;
  /** Its last start failed: said in its place until it starts. */
  failed: boolean;
  /** Its program ended in this run: it is not one that waits to come back. */
  over: boolean;
  /** Asked to come back, and there was no room for it on this computer. */
  noRoom: boolean;
  /** Until its end is written down (`END_KEPT_MS`). */
  ending: ReturnType<typeof setTimeout> | null;
}

/** Terminals do not start by themselves with less memory free than this. */
const ROOM_BYTES = 1.5 * 1024 ** 3;
/** Closed by itself this many times in a row right after it opened, the app starts none. */
const FALLS = 2;
/**
 * A program that ended is written down as ended a moment later: a computer that is shutting down
 * ends the programs before the app, and those come back.
 */
const END_KEPT_MS = 3000;

/** A resumed tool that ends this soon with a failure had no such conversation. */
const RESUME_FAILS_MS = 15_000;
/** A program that says its conversation is gone and is still there after this has a new one. */
const CLEARED_MS = 4000;
/** Around the moment of an Enter: the clock of a log, and the time a tool takes to write it. */
const SENT_BEFORE_MS = 1500;
const SENT_AFTER_MS = 2500;
/** When a tool's own log is read for the message that just went out. */
const SENT_LOOKS_MS = [500, 2000, 6000] as const;
/** When an address a terminal printed is looked at: a server says it before it answers. */
const SERVE_LOOKS_MS = [300, 1500, 4000, 10_000, 25_000] as const;
const CHECK_SERVES_MS = 5000;
/** A command shorter than this never names its shell. */
const COMMAND_NAME_MS = 1500;
/** A close answers after this, while its copy is still being removed. */
const DROP_ANSWER_MS = 8000;
const MAX_NAME = 200;
const MAX_BODY = 160;
/** How long a tool not looked at yet in this run is waited for. */
const PROVIDERS_MS = 25_000;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const oneLine = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
};

const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** What was closed, or begun again, while something was waited for goes no further. */
class Stopped extends Error {}

/**
 * The terminals of the desk. The `terminal` domain runs them; this one knows what each is for:
 * its tool, its project and copy, the conversation it is in, what it is doing and what it serves.
 */
export class DeskService implements DeskWaits {
  readonly #o: DeskServiceOptions;
  readonly #now: () => number;
  readonly #helps: Helps;
  readonly #entries = new Map<string, Entry>();
  readonly #offs: (() => void)[] = [];
  /** Installs that run, so one tool asked for twice is installed once. */
  readonly #installs = new Map<DeskToolId, Promise<void>>();
  /** What each tool listed last in a folder: only one of these is opened by its id. */
  readonly #listed = new Map<string, readonly DeskEarlier[]>();
  #saidTools = '';
  #stopped = false;
  /** The app fell twice in a row as it opened: nothing starts by itself this time. */
  #calm = false;

  constructor(options: DeskServiceOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#helps = options.helps ?? new Helps(options.dataDir);
    // Whatever ran in an earlier run is gone: each is there as it was left, asleep.
    for (const kept of options.store.all()) this.#entries.set(kept.id, entryOf(kept));
  }

  start(): void {
    const { terminal, sessions, projects, store } = this.#o;
    this.#calm = store.opened() >= FALLS;
    if (this.#calm) this.#o.log.warn('the app closed by itself twice as it opened; terminals wait');
    const noRoom = !this.#hasRoom();
    for (const entry of this.#entries.values()) entry.noRoom = noRoom;
    this.#offs.push(
      terminal.onSignal((id, signal) => this.#onSignal(id, signal)),
      terminal.onExit((id, exitCode) => this.#onExit(id, exitCode)),
      terminal.onChange((info) => {
        const entry = this.#ofSession(info.id);
        if (entry === null) return;
        this.#onShell(entry, info.command === null ? null : (info.command.text ?? ''));
        if (info.urls.length > 0) this.#printed(entry, info.urls.join('\n'));
      }),
      terminal.onLine((id, text) => {
        if (!METRO_WAITS.test(text)) return;
        const live = this.#ofSession(id)?.live;
        if (live == null || live.metro) return;
        live.metro = true;
        const entry = this.#ofSession(id);
        if (entry !== null) this.#lookSoon(entry, live);
      }),
      sessions.subscribe((event) => {
        if (event.type === 'providersChanged') this.#publishTools();
        else if (event.type === 'threadChanged') this.#onThread(event.thread.id);
      }),
      sessions.addSendGuard((thread) => this.#guard(thread.id)),
      projects.onRemoved((projectId) => void this.#projectGone(projectId)),
    );
    // A conversation in a terminal is not offered to be continued in a chat meanwhile.
    const off = sessions.addConversationHolder?.((providerId) =>
      [...this.#entries.values()].flatMap(({ kept }) =>
        kept.tool !== null &&
        TOOL_SPECS[kept.tool].provider === providerId &&
        kept.conversation !== null
          ? [kept.conversation]
          : [],
      ),
    );
    if (off !== undefined) this.#offs.push(off);
  }

  /** The app has been open for a while: whatever ends it now is not its opening. */
  settled(): void {
    if (!this.#stopped) this.#o.store.settled();
  }

  /** After this nothing is started, written or said. What runs is the terminals' to end. */
  stop(): void {
    this.#stopped = true;
    for (const off of this.#offs.splice(0)) off();
    for (const { live, ending } of this.#entries.values()) {
      if (live !== null) this.#release(live);
      if (ending !== null) clearTimeout(ending);
    }
    this.#o.store.settled();
  }

  #hasRoom(): boolean {
    return (this.#o.freeMemory ?? freemem)() >= ROOM_BYTES;
  }

  waits(id: string): boolean {
    const entry = this.#entries.get(id);
    return entry !== undefined && this.#stateOf(entry) === 'needs';
  }

  // ---------------------------------------------------------------- tools

  tools(): readonly DeskTool[] {
    return DESK_TOOLS.map((id): DeskTool => {
      const spec = TOOL_SPECS[id];
      const status = this.#provider(spec);
      return {
        id,
        name: spec.name,
        installed:
          spec.provider === null
            ? this.#program(id, null) !== null
            : // Only one that was looked for and not found is missing: one not looked at yet, or
              // that could not be, is asked again when it is opened, never installed over.
              status?.state !== 'notInstalled',
        install: this.#installLine(spec),
        ...(status?.listsSessions === true ? { lists: true } : {}),
      };
    });
  }

  #publishTools(): void {
    if (this.#stopped) return;
    const tools = this.tools();
    const said = JSON.stringify(tools);
    if (said !== this.#saidTools) {
      this.#saidTools = said;
      this.#o.emit('toolsChanged', tools);
    }
    // What a tool can do now decides what can go on as a chat.
    for (const entry of this.#entries.values()) this.#publish(entry);
  }

  #installLine(spec: DeskToolSpec): string | null {
    return this.#o.installLine === undefined
      ? spec.install({ npm: hasNpm() })
      : this.#o.installLine(spec);
  }

  #program(id: DeskToolId, path: string | null): ToolProgram | null {
    if (this.#o.programOf !== undefined) return this.#o.programOf(id, path);
    if (TOOL_SPECS[id].provider === null) return locatePi();
    return path === null ? null : programAt(id, path);
  }

  #provider(spec: DeskToolSpec): ProviderStatus | null {
    if (spec.provider === null) return null;
    const known = this.#o.sessions.knownProviders?.() ?? [];
    return known.find((status) => status.id === spec.provider) ?? null;
  }

  /**
   * The installed program of a tool, once it has been looked for; null only when it was looked for
   * and is not there. One that could not be looked at is an error: nothing is installed on a doubt.
   */
  async #installed(spec: DeskToolSpec): Promise<ToolProgram | null> {
    let status = this.#provider(spec);
    // On the disk already, it is opened: the look at a tool also asks for its account and its
    // models, which takes a minute on a busy computer just started.
    const path =
      spec.provider === null ? null : (this.#o.sessions.programPath?.(spec.provider) ?? null);
    const here = path === null ? null : this.#program(spec.id, path);
    if (here !== null) return here;
    if (spec.provider !== null && (status === null || status.state === 'checking')) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.#o.sessions.providers().catch(() => []),
        new Promise((resolve) => {
          timer = setTimeout(resolve, PROVIDERS_MS);
        }),
      ]);
      clearTimeout(timer);
      status = this.#provider(spec);
    }
    if (spec.provider !== null && status?.state === 'notInstalled') return null;
    const program = this.#program(spec.id, status?.path ?? null);
    if (program === null && spec.provider !== null) {
      throw new Error(`${spec.name} could not be looked at`);
    }
    return program;
  }

  /** Reads what each installed tool accepts, ahead of the first terminal, one after another. */
  async warm(): Promise<void> {
    for (const id of DESK_TOOLS) {
      if (this.#stopped) return;
      const program = this.#program(id, this.#provider(TOOL_SPECS[id])?.path ?? null);
      if (program !== null && !this.#helps.has(id, program)) await this.#helps.of(id, program);
    }
  }

  // ----------------------------------------------------------- what is said

  #stateOf(entry: Entry): DeskState {
    const { live } = entry;
    if (live === null) return 'asleep';
    return live.reader?.reading.state ?? 'starting';
  }

  /** Woken, its tool would bring its own conversation back, and no other terminal is in it. */
  #resumes(entry: Entry): boolean {
    const { kept } = entry;
    if (kept.tool === null || kept.conversation === null || !kept.said) return false;
    return !this.#sharing(entry).some((other) => other.live !== null);
  }

  /** Other terminals in the same conversation of the same tool. */
  #sharing(entry: Entry): Entry[] {
    const { tool, conversation } = entry.kept;
    if (conversation === null) return [];
    return [...this.#entries.values()].filter(
      (other) =>
        other !== entry &&
        other.kept.closedAt === null &&
        other.kept.tool === tool &&
        other.kept.conversation === conversation,
    );
  }

  #chats(entry: Entry): boolean {
    const { kept } = entry;
    if (kept.tool === null) return false;
    const spec = TOOL_SPECS[kept.tool];
    if (!spec.chats || !this.#resumes(entry)) return false;
    const state = this.#stateOf(entry);
    if (state !== 'idle' && state !== 'asleep') return false;
    const status = this.#provider(spec);
    return status?.state === 'ready' && status.capabilities.includes('resume');
  }

  #title(entry: Entry): string {
    const { kept, live } = entry;
    if (kept.name !== null) return kept.name;
    if (kept.tool === null) return live?.command ?? kept.topic ?? 'PowerShell';
    return kept.topic ?? TOOL_SPECS[kept.tool].name;
  }

  #view(entry: Entry): DeskTerminal {
    const { kept, live } = entry;
    return {
      id: kept.id,
      projectId: kept.projectId,
      tool: kept.tool,
      title: this.#title(entry),
      state: this.#stateOf(entry),
      terminalId: live?.terminalId ?? null,
      cwd: kept.cwd,
      branch: kept.branch,
      serves: live?.serves ?? null,
      resumes: this.#resumes(entry),
      chats: this.#chats(entry),
      unread: kept.unread,
      ...(entry.failed && live === null ? { failed: true } : {}),
      ...this.#returns(entry),
      ...(kept.hidden ? { hidden: true } : {}),
      createdAt: kept.createdAt,
      activeAt: kept.activeAt,
    };
  }

  /** Whether it comes back by itself: it ran when the app closed, and nothing in this run ended it. */
  #returns(entry: Entry): Pick<DeskTerminal, 'returns'> {
    const { kept, live, over, noRoom } = entry;
    if (live !== null || over || !kept.running || kept.closedAt !== null) return {};
    if (this.#calm || !this.#o.comesBack()) return {};
    const goesOn = kept.tool !== null && TOOL_SPECS[kept.tool].goesOn === true;
    if (goesOn && kept.atWork && this.#resumes(entry)) return {};
    return { returns: noRoom ? 'room' : 'soon' };
  }

  /** The person's setting changed: what sleeps says whether it comes back. */
  settingChanged(): void {
    for (const entry of this.#entries.values()) if (entry.live === null) this.#publish(entry);
  }

  /** Keeps what changed and says it, when it is not what was said last. */
  #publish(entry: Entry): void {
    if (this.#stopped || entry.kept.closedAt !== null) return;
    if (this.#entries.get(entry.kept.id) !== entry) return;
    this.#hold(entry);
    const state = this.#stateOf(entry);
    if (state !== 'asleep' && state !== 'starting') entry.kept.atWork = state !== 'idle';
    const view = this.#view(entry);
    const said = JSON.stringify([view, entry.kept.conversation]);
    if (said === entry.said) return;
    entry.said = said;
    this.#o.store.save(entry.kept);
    this.#o.emit('changed', view);
  }

  /** Quit asks, and the folder keeps its branch, while a tool works or waits, as for a thread. */
  #hold(entry: Entry): void {
    const { live, kept } = entry;
    if (live === null || kept.tool === null) return;
    const state = this.#stateOf(entry);
    if (state === 'working' || state === 'needs') {
      live.releaseBusy ??= this.#o.busy.hold('desk');
      live.releaseFolder ??= this.#o.git.holdFolder(kept.cwd, TOOL_SPECS[kept.tool].name);
      return;
    }
    this.#letGo(live);
  }

  #letGo(live: Live): void {
    live.releaseBusy?.();
    live.releaseBusy = null;
    live.releaseFolder?.();
    live.releaseFolder = null;
  }

  #release(live: Live): void {
    live.controller.abort();
    live.reader?.stop();
    this.#letGo(live);
    if (live.cleared !== null) clearTimeout(live.cleared);
    if (live.commandTimer !== null) clearTimeout(live.commandTimer);
    for (const timer of live.serveTimers.splice(0)) clearTimeout(timer);
    live.serveEnds++;
  }

  #get(id: string): Entry {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.kept.closedAt !== null) {
      throw new RpcError('desk.not_found', 'This terminal is not there any more', { id });
    }
    return entry;
  }

  #ofSession(terminalId: string): Entry | null {
    for (const entry of this.#entries.values()) {
      if (entry.live?.terminalId === terminalId) return entry;
    }
    return null;
  }

  list(): readonly DeskTerminal[] {
    return [...this.#entries.values()]
      .filter((entry) => entry.kept.closedAt === null)
      .map((entry) => this.#view(entry));
  }

  // --------------------------------------------------------------- opening

  #makeRoom(): void {
    const open = [...this.#entries.values()].filter((entry) => entry.kept.closedAt === null);
    if (open.length >= DESK_LIMITS.terminals) {
      throw new RpcError('desk.too_many', 'Too many terminals; close some first');
    }
  }

  async open(params: OpenDeskTerminal): Promise<DeskTerminal> {
    this.#makeRoom();
    if (params.worktree === true) await this.#o.projects.whenDetected(params.projectId);
    const project = await this.#o.projects.get(params.projectId);
    if (!project.exists) {
      throw new RpcError('desk.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    if (params.worktree === true && !project.git.isRepository) {
      throw new RpcError('desk.not_repository', 'This project has no git repository');
    }
    const beside = params.beside === undefined ? null : this.#get(params.beside).kept;
    if (beside !== null && (beside.projectId !== params.projectId || params.worktree === true)) {
      throw new RpcError('desk.not_found', 'That terminal is not of this project');
    }
    if (beside !== null && !isFolder(beside.cwd)) {
      throw new RpcError('desk.folder_missing', 'The folder of that terminal no longer exists', {
        path: beside.cwd,
      });
    }
    if (params.tool !== null) {
      const tool = this.tools().find((known) => known.id === params.tool);
      if (tool === undefined || (!tool.installed && tool.install === null)) {
        throw new RpcError('desk.not_installed', `${tool?.name ?? 'The tool'} is not installed`);
      }
    }
    const earlier =
      params.earlier === undefined
        ? null
        : await this.#earlierOne(project.id, project.path, params, params.earlier);
    const now = this.#now();
    const entry = entryOf({
      id: randomUUID(),
      projectId: project.id,
      tool: params.tool,
      name: null,
      topic: earlier?.title ?? null,
      cwd: beside?.cwd ?? project.path,
      ownCopy: false,
      branch: beside?.branch ?? null,
      baseRef: beside?.baseRef ?? null,
      conversation: earlier?.conversation ?? null,
      said: earlier !== null,
      threadId: null,
      unread: false,
      running: false,
      atWork: false,
      hidden: false,
      createdAt: now,
      activeAt: now,
      closedAt: null,
    });
    this.#entries.set(entry.kept.id, entry);
    void this.#o.projects.touch(project.id).catch(() => undefined);
    return this.#begin(entry, {
      cols: params.cols,
      rows: params.rows,
      copy: params.worktree === true,
      command: params.tool === null ? params.command : undefined,
    });
  }

  wake(id: string, size: Size): DeskTerminal {
    const entry = this.#get(id);
    return entry.live === null ? this.#begin(entry, size) : this.#view(entry);
  }

  /** Without a press: only one that ran when the app closed, and only with room for it. */
  comeBack(id: string, size: Size): DeskTerminal {
    const entry = this.#get(id);
    if (this.#returns(entry).returns === undefined) return this.#view(entry);
    entry.noRoom = !this.#hasRoom();
    if (!entry.noRoom) return this.#begin(entry, { ...size, byItself: true });
    this.#publish(entry);
    return this.#view(entry);
  }

  /** What was typed into its place: its program gets it when it reads. */
  early(id: string, text: string): void {
    const { live } = this.#get(id);
    if (live === null || (live.reader !== null && live.reader.reading.state !== 'starting')) {
      throw new RpcError('desk.not_starting', 'This terminal is not starting', { id });
    }
    if (live.reader === null || live.terminalId === null) {
      live.early = (live.early + text).slice(0, DESK_LIMITS.early);
    } else this.#o.terminal.write(live.terminalId, text);
  }

  /** Answers at once: what has to be made ready first is, behind. */
  #begin(entry: Entry, how: Begin): DeskTerminal {
    const live: Live = {
      terminalId: null,
      controller: new AbortController(),
      reader: null,
      env: {},
      pid: 0,
      resumedAt: null,
      early: '',
      enteredAt: null,
      cleared: null,
      releaseBusy: null,
      releaseFolder: null,
      serves: null,
      metro: false,
      serveTimers: [],
      serveEnds: 0,
      looking: false,
      servePrinted: '',
      checkedAt: 0,
      command: null,
      running: '',
      commandTimer: null,
    };
    entry.live = live;
    entry.failed = false;
    entry.over = false;
    if (entry.ending !== null) clearTimeout(entry.ending);
    entry.ending = null;
    entry.kept.running = true;
    // One that comes back is as old as it was: nothing happened in it.
    if (how.byItself !== true) entry.kept.activeAt = this.#now();
    void this.#run(entry, live, how).catch((error: unknown) => {
      if (this.#stopped || entry.live !== live) return;
      if (!(error instanceof Stopped)) {
        entry.failed = true;
        this.#o.log.warn('a terminal of the desk did not start', {
          tool: entry.kept.tool,
          error: errorText(error),
        });
      }
      this.#asleep(entry);
    });
    this.#publish(entry);
    return this.#view(entry);
  }

  async #run(entry: Entry, live: Live, how: Begin): Promise<void> {
    const { kept } = entry;
    const gone = (): boolean => this.#stopped || entry.live !== live;
    const still = (): void => {
      if (gone()) throw new Stopped();
    };
    if (how.copy === true) {
      const copy = await this.#o.code.makeCopy({
        projectId: kept.projectId,
        ownerId: `desk:${kept.id}`,
        name: kept.tool === null ? 'terminal' : TOOL_SPECS[kept.tool].name,
        signal: live.controller.signal,
      });
      if (gone()) {
        await this.#o.code.dropCopy(copy.folder).catch(() => undefined);
        throw new Stopped();
      }
      this.#takeCopy(kept, copy);
    } else if (!isFolder(kept.cwd)) {
      if ((kept.branch === null && !kept.ownCopy) || how.byItself === true) {
        throw new Error('its folder is gone');
      }
      // The copy went when nothing in it would be lost: the same one is made again, in its place.
      const copy = await this.#o.code.remakeCopy({
        projectId: kept.projectId,
        ownerId: `desk:${kept.id}`,
        name: this.#title(entry),
        folder: kept.cwd,
        branch: kept.branch,
        baseRef: kept.baseRef,
      });
      // A tool finds its conversation by the folder: in another one there is none to go on with.
      if (!samePath(copy.folder, kept.cwd)) this.#forget(entry);
      this.#takeCopy(kept, copy, kept.ownCopy);
    }
    still();
    const session = {
      cwd: kept.cwd,
      // Not the project's side panel (`deskPanelId`), which has terminals of its own.
      owner: `terminals:${kept.projectId}`,
      ...(how.cols === undefined ? {} : { cols: how.cols }),
      ...(how.rows === undefined ? {} : { rows: how.rows }),
    };
    if (kept.tool === null) {
      const command = how.command === undefined ? {} : { command: how.command };
      const info = await this.#o.terminal.create({ ...session, ...command });
      if (gone()) return this.#drop(info.id);
      kept.topic = shellLabel(info.shellId);
      this.#show(entry, live, info.id, info.pid);
      return;
    }
    const spec = TOOL_SPECS[kept.tool];
    let program = await this.#installed(spec);
    still();
    if (program === null) {
      if (how.byItself === true) throw new Error(`${spec.name} is not installed`);
      await this.#install(entry, live, spec, session);
      still();
      program = await this.#installed(spec);
      // What went wrong is in its own words on the screen it ran on.
      if (program === null) throw new Stopped();
    }
    const help = await this.#helps.of(spec.id, program);
    still();
    const account =
      spec.provider === null ? {} : (this.#o.accounts.environment?.(spec.provider) ?? {});
    live.env = { ...(this.#o.homeEnv?.() ?? process.env), ...account };
    const resume = await this.#toResume(entry, live);
    still();
    const launch = spec.launch(help, resume);
    live.resumedAt = resume === null ? null : this.#now();
    kept.conversation = launch.conversation;
    kept.said = resume !== null;
    if (resume === null) kept.topic = null;
    const run: TerminalProgram = {
      file: program.file,
      args: [...program.before, ...launch.args],
      env: { ...spec.env, ...program.env, ...account },
      label: spec.name,
      tellsDrawing: spec.id === 'cursor',
      holdsKeys: true,
    };
    const title = this.#title(entry);
    const info = await this.#o.terminal.create({ ...session, title, program: run });
    if (gone()) return this.#drop(info.id);
    this.#show(entry, live, info.id, info.pid);
  }

  /** `own`: it goes with the terminal; a thread's that was made again stays the thread's. */
  #takeCopy(kept: Kept, copy: ProjectCopy, own = true): void {
    kept.cwd = copy.folder;
    kept.branch = copy.branch;
    kept.baseRef = copy.baseRef;
    kept.ownCopy = own;
    // Written down at once: a crash right after still finds it.
    this.#o.store.save(kept);
  }

  async #drop(terminalId: string): Promise<void> {
    if (!this.#stopped) await this.#o.terminal.close(terminalId).catch(() => undefined);
  }

  /** The session that now runs it takes the place of the one before, in one step. */
  #show(entry: Entry, live: Live, terminalId: string, pid: number): void {
    const { kept } = entry;
    const before = entry.lastSession;
    entry.lastSession = null;
    live.terminalId = terminalId;
    live.pid = pid;
    const spec = kept.tool === null ? null : TOOL_SPECS[kept.tool];
    if (live.early !== '') this.#o.terminal.write(terminalId, live.early);
    live.reader = new Reader(spec, kept.cwd, kept.topic, {
      changed: (reading) => {
        if (entry.live !== live) return;
        if (reading.state !== 'starting') this.#o.terminal.letKeys(terminalId);
        if (spec !== null) kept.topic = reading.name;
        // Cursor names a chat from its first message, whether or not its turns are read.
        if (kept.tool === 'cursor' && reading.name !== null && kept.conversation !== null) {
          kept.said = true;
        }
        this.#publish(entry);
      },
      began: () => this.#began(entry, live),
      ended: (how, words) => this.#ended(entry, how, words),
      asks: (words) => {
        kept.activeAt = this.#now();
        const said = this.#o.words();
        this.#tell(entry, 'needsYou', words === null ? said.waiting : said.waitingFor(words));
      },
      // Claude Code says itself which session it is in, whatever its title does.
      nameless: () => {
        if (kept.tool !== 'claude') this.#forget(entry);
      },
      renamed: (name) => void this.#moved(entry, live, name),
      part: (id) => this.#inPart(entry, live, id),
    });
    this.#publish(entry);
    if (before !== null && before !== terminalId) void this.#drop(before);
  }

  /** The maker's line, seen in this very terminal; resolves when it is over, however it went. */
  #install(
    entry: Entry,
    live: Live,
    spec: DeskToolSpec,
    session: Size & { readonly cwd: string; readonly owner: string },
  ): Promise<void> {
    const line = this.#installLine(spec);
    if (line === null) throw new Error(`${spec.name} is not installed`);
    // Asked for twice at once: the second waits for the first, whose terminal shows it.
    const running = this.#installs.get(spec.id);
    if (running !== undefined) return running;
    const work = this.#runInstall(entry, live, spec, { ...session, line }).finally(() =>
      this.#installs.delete(spec.id),
    );
    this.#installs.set(spec.id, work);
    return work;
  }

  async #runInstall(
    entry: Entry,
    live: Live,
    spec: DeskToolSpec,
    {
      line,
      ...session
    }: Size & {
      readonly cwd: string;
      readonly owner: string;
      readonly line: string;
    },
  ): Promise<void> {
    const { terminal } = this.#o;
    const over = Promise.withResolvers<void>();
    const program = installProgram(line);
    const info = await terminal.create({ ...session, title: spec.name, program });
    let path: string | null = null;
    const offs = [
      terminal.onSignal((id, signal) => {
        if (id === info.id && signal.type === 'title') path = pathFrom(signal.title) ?? path;
      }),
      terminal.onExit((id) => {
        if (id === info.id) over.resolve();
      }),
    ];
    live.controller.signal.addEventListener('abort', () => over.resolve(), { once: true });
    try {
      if (entry.live !== live) return await this.#drop(info.id);
      live.terminalId = info.id;
      this.#publish(entry);
      await over.promise;
      // The title it set last may still be on its way to the emulator.
      await terminal.screen(info.id).catch(() => []);
    } finally {
      for (const off of offs) off();
    }
    if (this.#stopped) return;
    if (entry.live === live) entry.lastSession = info.id;
    if (path !== null) process.env.PATH = joinPaths(process.env.PATH ?? '', path);
    if (spec.provider !== null) await this.#o.sessions.refreshProviders().catch(() => []);
    this.#publishTools();
  }

  // -------------------------------------------------------- its conversation

  /** The conversation a start goes on with; null: a new one. */
  async #toResume(entry: Entry, live: Live): Promise<string | null> {
    const { kept } = entry;
    const { conversation, tool } = kept;
    if (tool === null || conversation === null || !this.#resumes(entry)) return null;
    if (!SESSION_ID.test(conversation)) return null;
    if (tool === 'claude' && !(await claudeHolds(live.env, kept.cwd, conversation))) return null;
    // A thread that is in the same conversation leaves it first; one at work keeps it.
    const threadId = this.#threadIn(conversation, kept);
    if (threadId !== null && (await this.#o.sessions.letGo?.(threadId)) === false) {
      throw new Error('its thread is at work');
    }
    return conversation;
  }

  /** The thread this conversation came from, while it is still in it. */
  #threadIn(conversation: string, { threadId }: Kept): string | null {
    if (threadId === null || this.#o.sessions.thread({ id: threadId }) === null) return null;
    return this.#o.sessions.conversationOf?.(threadId) === conversation ? threadId : null;
  }

  /** Conversations of the tool that are someone else's: other terminals' and the threads'. */
  #heldByOthers(entry: Entry): ReadonlySet<string> {
    const { tool } = entry.kept;
    return tool === null ? new Set() : this.#held(tool, entry);
  }

  #held(tool: DeskToolId, but?: Entry): ReadonlySet<string> {
    const { provider } = TOOL_SPECS[tool];
    const held = new Set<string>(
      provider === null ? [] : (this.#o.sessions.heldConversations?.(provider) ?? []),
    );
    for (const other of this.#entries.values()) {
      const { kept } = other;
      if (other === but || kept.tool !== tool || kept.conversation === null) continue;
      held.add(kept.conversation);
    }
    return held;
  }

  #forget(entry: Entry): void {
    entry.kept.conversation = null;
    entry.kept.said = false;
    this.#publish(entry);
  }

  /** The tool is in this conversation now, and something was said in it. */
  #found(entry: Entry, conversation: string): void {
    const { kept } = entry;
    if (!SESSION_ID.test(conversation)) return;
    if (kept.conversation === conversation && kept.said) return;
    kept.conversation = conversation;
    kept.said = true;
    this.#publish(entry);
    for (const other of this.#sharing(entry)) this.#publish(other);
  }

  /** A turn began: where the message went is asked of the tool each time, since it may have moved. */
  #began(entry: Entry, live: Live): void {
    const { kept } = entry;
    kept.activeAt = this.#now();
    const { tool } = kept;
    if (tool === null) return;
    // Until it is known, the conversation it was started in is the one it is in.
    if (kept.conversation !== null) kept.said = true;
    if (tool === 'claude') void this.#readClaude(entry, live);
    else if (logsPrompts(tool)) void this.#readLog(entry, live, tool);
    this.#publish(entry);
  }

  /** Claude Code keeps which session each of its programs is in: read when it says something. */
  async #readClaude(entry: Entry, live: Live): Promise<void> {
    const session = await claudeSession(live.env, live.pid);
    if (session === null || entry.live !== live) return;
    const { kept } = entry;
    if (kept.conversation === session) return;
    // Another one: begun with a clean sheet, or picked from its list.
    const said =
      this.#stateOf(entry) === 'working' || (await claudeHolds(live.env, kept.cwd, session));
    if (entry.live !== live) return;
    kept.conversation = session;
    kept.said = said;
    this.#publish(entry);
  }

  /** The message that just went out, in the tool's own log of them. */
  async #readLog(entry: Entry, live: Live, tool: DeskToolId): Promise<void> {
    const { kept } = entry;
    const began = this.#now();
    const entered = Math.min(live.enteredAt ?? began, began);
    let waited = 0;
    for (const look of SENT_LOOKS_MS) {
      const wait = look - waited;
      waited = look;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (this.#stopped || entry.live !== live) return;
      const from = entered - SENT_BEFORE_MS;
      const records = await promptsBetween(tool, live.env, kept.cwd, from, began + SENT_AFTER_MS);
      if (entry.live !== live) return;
      const went = sentTo(records, kept.conversation, this.#heldByOthers(entry));
      if (went === null) continue;
      if (went === 'unknown') this.#forget(entry);
      else this.#found(entry, went);
      return;
    }
    // Its log is off: its own list says, when one session of the folder alone moved since.
    if (kept.conversation === null) await this.#readList(entry, live, tool, entered);
  }

  async #readList(entry: Entry, live: Live, tool: DeskToolId, since: number): Promise<void> {
    const { kept } = entry;
    const { provider } = TOOL_SPECS[tool];
    if (provider === null || this.#o.sessions.toolSessions === undefined) return;
    // Another terminal of the tool in the folder, just as unknown, could be the one that moved it.
    const alike = [...this.#entries.values()].some(
      (other) =>
        other !== entry &&
        other.live !== null &&
        other.kept.tool === tool &&
        other.kept.conversation === null &&
        samePath(other.kept.cwd, kept.cwd),
    );
    if (alike) return;
    const listed = await this.#o.sessions.toolSessions(provider, kept.cwd).catch(() => []);
    if (entry.live !== live || kept.conversation !== null) return;
    const held = this.#heldByOthers(entry);
    const moved = listed.filter(
      ({ id, updatedAt }) => (updatedAt ?? 0) >= since - SENT_BEFORE_MS && !held.has(id),
    );
    const [only] = moved;
    if (moved.length === 1 && only !== undefined) this.#found(entry, only.id);
  }

  /** Between two turns it is suddenly in a conversation with another name: which one it is. */
  async #moved(entry: Entry, live: Live, name: string): Promise<void> {
    const { kept } = entry;
    if (kept.tool === null || kept.conversation === null || !kept.said) return;
    // Its own report of where it is comes with the title.
    if (kept.tool === 'claude') return;
    const { provider } = TOOL_SPECS[kept.tool];
    const listed =
      provider === null
        ? []
        : ((await this.#o.sessions.toolSessions?.(provider, kept.cwd).catch(() => [])) ?? []);
    if (entry.live !== live || this.#stateOf(entry) === 'working') return;
    const named = listed.filter((session) => session.title?.trim() === name);
    if (named.some((session) => session.id === kept.conversation)) return;
    const [only] = named;
    if (named.length === 1 && only !== undefined) this.#found(entry, only.id);
    // Nothing says whether it was renamed or left: none is better than another one's.
    else this.#forget(entry);
  }

  /** A session of the tool's own went to work: the one the person's message went to. */
  #inPart(entry: Entry, live: Live, id: string): void {
    const { kept } = entry;
    if (kept.tool !== 'opencode' || !/^ses_[A-Za-z0-9]+$/.test(id)) return;
    if (live.enteredAt === null || kept.conversation === id) return;
    // Several can work side by side in it: only the one that began right after the last Enter.
    const fresh = this.#now() - live.enteredAt <= SENT_AFTER_MS;
    if (fresh || kept.conversation === null) this.#found(entry, id);
  }

  // ------------------------------------------------------------ what it does

  #onSignal(terminalId: string, signal: ProgramSignal): void {
    const entry = this.#ofSession(terminalId);
    const live = entry?.live;
    const reader = live?.reader;
    if (entry == null || live == null || reader == null) return;
    switch (signal.type) {
      case 'entered':
        live.enteredAt = this.#now();
        reader.entered();
        return;
      case 'up':
        reader.up();
        return;
      case 'title':
        reader.title(signal.title);
        if (entry.kept.tool === 'claude') void this.#readClaude(entry, live);
        return;
      case 'status':
        reader.status(signal.status);
        if (entry.kept.tool === 'claude') void this.#readClaude(entry, live);
        return;
      case 'resume':
        this.#onResume(entry, live, signal.argv);
        return;
      case 'drawn':
        if (!reader.readsScreen) return;
        void this.#o.terminal.screen(terminalId).then((rows) => {
          if (entry.live === live) reader.screen(rows);
        });
        return;
    }
  }

  /** The program said itself how to come back to where it is. Its command is never run. */
  #onResume(entry: Entry, live: Live, argv: readonly string[] | null): void {
    if (live.cleared !== null) clearTimeout(live.cleared);
    live.cleared = null;
    const { tool } = entry.kept;
    if (tool === null) return;
    if (argv === null) {
      // It says so on its way out too: then what it was in is still what comes back.
      live.cleared = setTimeout(() => {
        live.cleared = null;
        if (entry.live === live) this.#forget(entry);
      }, CLEARED_MS);
      return;
    }
    const id = TOOL_SPECS[tool].resumeId(argv.join(' '));
    if (id !== null) this.#found(entry, id);
  }

  /** A shell's foreground command: null when it waits for one, empty when it cannot say which. */
  #onShell(entry: Entry, command: string | null): void {
    const { live, kept } = entry;
    if (live === null || live.reader === null || kept.tool !== null) return;
    if (command === null) {
      if (live.commandTimer !== null) clearTimeout(live.commandTimer);
      live.commandTimer = null;
      live.command = null;
      live.running = '';
      // What it served ended with it.
      this.#stopServing(live);
      live.reader.command(false);
      this.#publish(entry);
      return;
    }
    // A server that answers is up, not at work.
    live.reader.command(live.serves === null);
    live.running = oneLine(command, MAX_NAME);
    if (live.command !== null) {
      if (live.running === '' || live.running === live.command) return;
      live.command = live.running;
      this.#publish(entry);
      return;
    }
    if (live.commandTimer !== null) return;
    live.commandTimer = setTimeout(() => {
      live.commandTimer = null;
      if (entry.live !== live) return;
      live.command = live.running || null;
      this.#publish(entry);
    }, COMMAND_NAME_MS);
  }

  #ended(entry: Entry, how: 'done' | 'failed', words: string | null): void {
    entry.kept.activeAt = this.#now();
    if (entry.kept.tool === null) return;
    const said = this.#o.words();
    if (how === 'done') this.#tell(entry, 'done', words ?? said.finished);
    else this.#tell(entry, 'failed', words === null ? said.failed : said.failedWith(words));
    void this.#check(entry);
  }

  /** As a thread's: by the person's settings, and not while they look at it. */
  #tell(entry: Entry, kind: NotifyKind, body: string): void {
    const target = { kind: 'desk' as const, id: entry.kept.id };
    if (this.#o.notify.onScreen?.(target) !== true) entry.kept.unread = true;
    this.#publish(entry);
    const title = this.#title(entry);
    void this.#o.notify.notify({ kind, title, body: oneLine(body, MAX_BODY), target });
  }

  #onExit(terminalId: string, exitCode: number | null): void {
    const entry = this.#ofSession(terminalId);
    const live = entry?.live;
    if (this.#stopped || entry == null || live == null || live.reader === null) return;
    const state = this.#stateOf(entry);
    const refused =
      live.resumedAt !== null &&
      live.enteredAt === null &&
      exitCode !== 0 &&
      this.#now() - live.resumedAt < RESUME_FAILS_MS;
    entry.lastSession = terminalId;
    // It has no such conversation (any more): the next start is a new one.
    if (refused) this.#forget(entry);
    this.#asleep(entry);
    if (!refused) void this.#lastWords(entry, terminalId);
    if (state === 'working' && exitCode !== 0 && entry.kept.tool !== null) {
      this.#tell(entry, 'failed', this.#o.words().failed);
    }
  }

  /** A tool that leaves by itself prints how to come back: its own word on where it was. */
  async #lastWords(entry: Entry, terminalId: string): Promise<void> {
    const { kept } = entry;
    if (kept.tool === null) return;
    const spec = TOOL_SPECS[kept.tool];
    const rows = await this.#o.terminal.screen(terminalId).catch(() => []);
    const last = rows.map((row) => row.trim()).filter((row) => row !== '');
    const id = last
      .slice(-8)
      .reverse()
      .map((row) => spec.resumeId(row))
      .find((found) => found !== null);
    if (id === undefined || id === kept.conversation) return;
    // Claude Code prints the id of an empty session too: there is nothing to bring back in it.
    if (spec.id === 'claude') {
      const account = this.#o.accounts.environment?.('claude') ?? {};
      const env = { ...(this.#o.homeEnv?.() ?? process.env), ...account };
      if (!(await claudeHolds(env, kept.cwd, id))) return;
    }
    if (!this.#stopped && entry.live === null) this.#found(entry, id);
  }

  #asleep(entry: Entry): void {
    const { live } = entry;
    if (live === null) return;
    this.#release(live);
    entry.live = null;
    entry.over = true;
    this.#publish(entry);
    entry.ending = setTimeout(() => {
      entry.ending = null;
      entry.kept.running = false;
      if (this.#entries.get(entry.kept.id) === entry) this.#o.store.save(entry.kept);
    }, END_KEPT_MS);
    for (const other of this.#sharing(entry)) this.#publish(other);
  }

  // ---------------------------------------------------------- what it serves

  #printed(entry: Entry, urls: string): void {
    const { live } = entry;
    if (live === null || live.serves !== null || live.reader === null) return;
    if (live.servePrinted === urls) return;
    live.servePrinted = urls;
    this.#lookSoon(entry, live);
  }

  #lookSoon(entry: Entry, live: Live): void {
    for (const timer of live.serveTimers.splice(0)) clearTimeout(timer);
    for (const wait of SERVE_LOOKS_MS) {
      live.serveTimers.push(setTimeout(() => void this.#look(entry, live), wait));
    }
  }

  async #look(entry: Entry, live: Live): Promise<void> {
    if (entry.live !== live || live.serves !== null || live.terminalId === null) return;
    if (live.looking) return;
    const ends = live.serveEnds;
    let shown: Pick<TerminalInfo, 'urls' | 'currentCwd' | 'createdAt'>;
    try {
      shown = this.#o.terminal.get(live.terminalId);
    } catch {
      return;
    }
    const folder = shown.currentCwd ?? entry.kept.cwd;
    live.looking = true;
    const found = await lookForServer({
      pid: live.pid,
      since: shown.createdAt,
      folder,
      urls: shown.urls,
      metro: live.metro,
      shell: entry.kept.tool === null,
    }).catch(() => null);
    live.looking = false;
    if (found === null || entry.live !== live || live.serveEnds !== ends) return;
    for (const timer of live.serveTimers.splice(0)) clearTimeout(timer);
    live.serves = found;
    live.checkedAt = this.#now();
    live.reader?.command(false);
    this.#publish(entry);
    if (entry.kept.tool === null) void this.#confirm(entry, live, found, shown.createdAt);
  }

  /** Another program's server answered at an address this command only wrote: it is taken back. */
  async #confirm(entry: Entry, live: Live, found: DeskServes, since: number): Promise<void> {
    const own = await isOwn(live.pid, since, found).catch(() => null);
    if (own !== false || entry.live !== live || live.serves !== found) return;
    const printed = live.servePrinted;
    this.#stopServing(live);
    // Not looked at again until it prints another one.
    live.servePrinted = printed;
    live.reader?.command(true);
    this.#publish(entry);
  }

  /** What was found may have stopped: asked when a turn ends and when the person looks at it. */
  async #check(entry: Entry): Promise<void> {
    const { live } = entry;
    if (live === null || live.serves === null) return;
    if (this.#now() - live.checkedAt < CHECK_SERVES_MS) return;
    live.checkedAt = this.#now();
    const found = live.serves;
    if ((await stillServes(found)) || entry.live !== live || live.serves !== found) return;
    this.#stopServing(live);
    this.#publish(entry);
  }

  #stopServing(live: Live): void {
    for (const timer of live.serveTimers.splice(0)) clearTimeout(timer);
    live.serveEnds++;
    live.serves = null;
    live.metro = false;
    live.servePrinted = '';
  }

  // -------------------------------------------------------- the person's acts

  rename(id: string, title: string): DeskTerminal {
    const entry = this.#get(id);
    entry.kept.name = oneLine(title, MAX_NAME) || null;
    const terminalId = entry.live?.terminalId ?? null;
    if (terminalId !== null) {
      try {
        this.#o.terminal.rename(terminalId, entry.kept.name ?? '');
      } catch {
        // Its session ended this instant.
      }
    }
    this.#publish(entry);
    return this.#view(entry);
  }

  hide(id: string, hidden: boolean): DeskTerminal {
    const entry = this.#get(id);
    entry.kept.hidden = hidden;
    this.#publish(entry);
    return this.#view(entry);
  }

  seen(id: string): void {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.kept.closedAt !== null) return;
    if (entry.kept.unread) {
      entry.kept.unread = false;
      this.#publish(entry);
    }
    void this.#check(entry);
  }

  /** Ends what runs in it; resolves once its processes are gone. */
  async #end(entry: Entry): Promise<void> {
    const { live } = entry;
    const sessions = new Set([live?.terminalId ?? null, entry.lastSession]);
    if (entry.ending !== null) clearTimeout(entry.ending);
    entry.ending = null;
    if (live !== null) this.#release(live);
    entry.live = null;
    entry.over = true;
    entry.lastSession = null;
    for (const id of sessions) {
      if (id !== null) await this.#o.terminal.close(id).catch(() => undefined);
    }
  }

  async close(id: string): Promise<{ kept: string | null }> {
    const entry = this.#get(id);
    const { kept } = entry;
    const comesBack = this.#resumes(entry);
    kept.closedAt = this.#now();
    kept.unread = false;
    kept.running = false;
    if (comesBack) this.#o.store.save(kept);
    else this.#o.store.remove(id);
    this.#o.emit('removed', { id });
    await this.#end(entry);
    if (!comesBack) this.#entries.delete(id);
    for (const other of this.#sharing(entry)) this.#publish(other);
    this.#trimClosed(kept.projectId);
    return { kept: await this.#dropCopy(kept) };
  }

  /** Its own copy goes when nothing in it would be lost: the folder that stayed. */
  async #dropCopy(kept: Kept): Promise<string | null> {
    if (!kept.ownCopy || !isFolder(kept.cwd)) return null;
    // Another one still works in it: the copy is that one's from now on.
    const heir = [...this.#entries.values()].find(
      ({ kept: other }) =>
        other.id !== kept.id && other.closedAt === null && samePath(other.cwd, kept.cwd),
    );
    if (heir !== undefined) {
      heir.kept.ownCopy = true;
      this.#o.store.save(heir.kept);
      return null;
    }
    const dropped = this.#o.code.dropCopy(kept.cwd);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A folder something still holds is tried for a while; the window is not kept that long.
    const enough = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, DROP_ANSWER_MS, null);
    });
    try {
      return await Promise.race([dropped, enough]);
    } catch (error) {
      this.#o.log.warn('the copy of a closed terminal was not removed', {
        error: errorText(error),
      });
      return kept.cwd;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Only the last few closed ones of a project can come back; the rest are forgotten. */
  #trimClosed(projectId: string): void {
    const kept = [...this.#entries.values()].map((entry) => entry.kept);
    const stay = new Set(closedOf(kept, projectId).map((closed) => closed.id));
    for (const closed of kept) {
      if (closed.projectId !== projectId || closed.closedAt === null || stay.has(closed.id)) {
        continue;
      }
      this.#entries.delete(closed.id);
      this.#o.store.remove(closed.id);
    }
  }

  closed(projectId: string): readonly DeskTerminal[] {
    const kept = [...this.#entries.values()].map((entry) => entry.kept);
    return closedOf(kept, projectId).flatMap((closed) => {
      const entry = this.#entries.get(closed.id);
      if (entry === undefined || !this.#resumes(entry)) return [];
      // A copy is made again where it was; the project's own folder that is gone is not.
      const there = closed.ownCopy || closed.branch !== null || isFolder(closed.cwd);
      return there ? [this.#view(entry)] : [];
    });
  }

  reopen(id: string, size: Size): DeskTerminal {
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      throw new RpcError('desk.not_found', 'This terminal is not there any more', { id });
    }
    if (entry.kept.closedAt !== null) {
      this.#makeRoom();
      entry.kept.closedAt = null;
      entry.kept.hidden = false;
      entry.said = '';
    }
    return this.wake(id, size);
  }

  /** The tool's own earlier conversations in the project's folder that nobody is in. */
  async earlier(projectId: string, tool: DeskToolId): Promise<readonly DeskEarlier[]> {
    const project = await this.#o.projects.get(projectId);
    const { provider } = TOOL_SPECS[tool];
    if (provider === null || !project.exists) return [];
    const listed = (await this.#o.sessions.toolSessions?.(provider, project.path)) ?? [];
    const found = listed.map(
      ({ id, title, updatedAt }): DeskEarlier => ({ tool, conversation: id, title, updatedAt }),
    );
    this.#listed.set(`${projectId}/${tool}`, found);
    const held = this.#held(tool);
    return found.filter(({ conversation }) => !held.has(conversation));
  }

  /** The one asked for, as the tool itself lists it: its id becomes an argument of a program. */
  async #earlierOne(
    projectId: string,
    folder: string,
    { tool, worktree, beside }: OpenDeskTerminal,
    conversation: string,
  ): Promise<DeskEarlier> {
    if (tool === null || worktree === true || beside !== undefined || !isFolder(folder)) {
      throw new RpcError('invalid_params', 'An earlier conversation goes on in its own folder');
    }
    const one = (of: readonly DeskEarlier[]) =>
      of.find((earlier) => earlier.conversation === conversation);
    const found =
      one(this.#listed.get(`${projectId}/${tool}`) ?? []) ??
      one(await this.earlier(projectId, tool));
    if (found === undefined || this.#held(tool).has(conversation)) {
      throw new RpcError('desk.no_conversation', 'That conversation cannot go on here');
    }
    return found;
  }

  /** Its project left the app: its terminals go with it. */
  async #projectGone(projectId: string): Promise<void> {
    this.#o.store.removeLayout(projectId);
    const gone = [...this.#entries.values()].filter((entry) => entry.kept.projectId === projectId);
    for (const { kept } of gone) {
      this.#entries.delete(kept.id);
      this.#o.store.remove(kept.id);
      if (kept.closedAt === null) this.#o.emit('removed', { id: kept.id });
    }
    for (const entry of gone) {
      await this.#end(entry);
      await this.#dropCopy(entry.kept);
    }
  }

  // ------------------------------------------------------------ chat and back

  async toChat(id: string): Promise<{ threadId: string }> {
    const entry = this.#get(id);
    const { kept } = entry;
    const { conversation, tool } = kept;
    const provider = tool === null ? null : TOOL_SPECS[tool].provider;
    if (conversation === null || provider === null || !this.#chats(entry)) {
      throw new RpcError('desk.no_chat', 'This conversation cannot go on as a chat now');
    }
    // The terminal ends first: never two programs in one conversation.
    await this.#end(entry);
    this.#publish(entry);
    let threadId = this.#threadIn(conversation, kept);
    if (threadId === null) {
      const { thread } = await this.#o.code.adopt({
        projectId: kept.projectId,
        providerId: provider,
        conversation,
        title: kept.name ?? kept.topic,
        copy: kept.ownCopy
          ? { folder: kept.cwd, branch: kept.branch, baseRef: kept.baseRef }
          : null,
      });
      threadId = thread.id;
      // One it left for the terminal says so already.
      this.#o.sessions.note(threadId, {
        level: 'info',
        code: 'cameFromTerminal',
        text: this.#o.words().cameFromTerminal,
        resetsAt: null,
      });
    } else if (this.#o.sessions.thread({ id: threadId })?.archivedAt != null) {
      await this.#o.sessions.updateThread({
        id: threadId,
        archived: false,
        title: null,
        controls: null,
        cwd: null,
        unread: null,
      });
    }
    // Woken again meanwhile, it would be the second one in it.
    if (entry.live !== null) await this.#end(entry);
    this.#entries.delete(id);
    this.#o.store.remove(id);
    this.#o.emit('removed', { id });
    return { threadId };
  }

  async fromChat(threadId: string): Promise<DeskTerminal> {
    const { sessions, code } = this.#o;
    const refusal = (message: string): RpcError =>
      new RpcError('desk.no_terminal', message, { threadId });
    const thread = sessions.thread({ id: threadId });
    const place = code.workspace(threadId);
    if (thread === null || place === null || place.projectId === null || place.folder === null) {
      throw refusal('This thread has no folder of a project to go on in');
    }
    const spec = Object.values(TOOL_SPECS).find((tool) => tool.provider === thread.providerId);
    const conversation = sessions.conversationOf?.(threadId) ?? null;
    if (spec === undefined || !spec.chats || conversation === null) {
      throw refusal('This conversation cannot go on in a terminal');
    }
    const same = [...this.#entries.values()].find(
      ({ kept }) =>
        kept.closedAt === null && kept.tool === spec.id && kept.conversation === conversation,
    );
    if (same !== undefined) return this.wake(same.kept.id, {});
    const atWork = refusal('The thread is at work');
    if (thread.state === 'running' || thread.state === 'waiting' || place.state !== 'ready') {
      throw atWork;
    }
    this.#makeRoom();
    if ((await sessions.letGo?.(threadId)) !== true) throw atWork;
    const now = this.#now();
    const entry = entryOf({
      id: randomUUID(),
      projectId: place.projectId,
      tool: spec.id,
      name: null,
      topic: oneLine(thread.title, MAX_NAME) || null,
      cwd: place.folder,
      ownCopy: false,
      branch: place.kind === 'worktree' ? place.branch : null,
      baseRef: place.baseRef,
      conversation,
      said: true,
      threadId,
      unread: false,
      running: false,
      atWork: false,
      hidden: false,
      createdAt: now,
      activeAt: now,
      closedAt: null,
    });
    this.#entries.set(entry.kept.id, entry);
    sessions.note(threadId, {
      level: 'info',
      code: 'wentToTerminal',
      text: this.#o.words().wentToTerminal,
      resetsAt: null,
    });
    return this.#begin(entry, {});
  }

  /** A chat whose conversation is open in a terminal takes no message: two would be in it. */
  #guard(threadId: string): SendRefusal | null {
    for (const { kept, live } of this.#entries.values()) {
      if (kept.threadId !== threadId || live === null || kept.conversation === null) continue;
      if (this.#o.sessions.conversationOf?.(threadId) !== kept.conversation) continue;
      return { code: 'desk.open', message: this.#o.words().openInTerminal };
    }
    return null;
  }

  #onThread(threadId: string): void {
    for (const entry of this.#entries.values()) {
      if (entry.kept.threadId === threadId) this.#publish(entry);
    }
  }

  // --------------------------------------------------------------- layouts

  async layout(place: string): Promise<DeskLayout | null> {
    const raw = this.#o.store.layout(place);
    if (raw === null) return null;
    let layout: DeskLayout;
    try {
      layout = parseLayout(raw);
    } catch {
      return null;
    }
    const projects = new Set((await this.#o.projects.list()).map((project) => project.id));
    const phones = new Map<string, number>();
    return cleanLayout(layout, (leaf) => {
      // A tab of a side panel is the panel's to know: here, only whether its project is there.
      const owner = /^tab:([^/]+)\//.exec(leaf)?.[1];
      if (owner !== undefined) return projects.has(owner);
      // So is a phone, and a project has only so many of them.
      if (isPhoneLeaf(leaf)) {
        const phone = readPhoneLeaf(leaf);
        if (phone === null || !projects.has(phone.projectId)) return false;
        const count = (phones.get(phone.projectId) ?? 0) + 1;
        phones.set(phone.projectId, count);
        return count <= DESK_LIMITS.phones;
      }
      return this.#entries.get(leaf)?.kept.closedAt === null;
    });
  }

  saveLayout(place: string, layout: unknown): void {
    this.#o.store.saveLayout(place, parseLayout(layout), this.#now());
  }
}

function entryOf(kept: Kept): Entry {
  return {
    kept,
    live: null,
    lastSession: null,
    said: '',
    failed: false,
    over: false,
    noRoom: false,
    ending: null,
  };
}

/** A shell's name, from its id; both PowerShells are one to whoever opens a terminal. */
function shellLabel(shellId: string): string {
  switch (shellId) {
    case 'pwsh':
    case 'powershell':
      return 'PowerShell';
    case 'cmd':
      return 'Command Prompt';
    case 'gitbash':
      return 'Git Bash';
    default:
      return basename(shellId.replace(/^wsl:/, ''));
  }
}
