import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { Agent } from '../../shared/agents';
import type { ThreadWorkspace } from '../../shared/code';
import type { DeskTerminal, DeskTool, DeskToolId } from '../../shared/desk';
import type { ShipAction, ShipPlan } from '../../shared/git';
import type { PullRequestLink, RepoRef } from '../../shared/hosting';
import type { PocketLook, PocketSubscription, PocketWatch } from '../../shared/pocket';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderStatus, SessionControl, Thread } from '../../shared/sessions';
import { safeControls } from '../agents/access';
import type { ScreenSide } from './screens';
import { refuse } from './shapes';

/**
 * One phone's page while its socket is open: what is on its screen, and what is true of the
 * things it names. The gate asks here before a domain runs anything for it. Nothing it says of
 * itself is believed: an id is looked up, a folder is one the app knows, a file stands inside it.
 */

export interface FileName {
  readonly id: string;
  readonly threadId: string;
  readonly path: string;
  readonly width: number | null;
}

/** What outlives one socket of a phone, and what only the pocket itself can answer. */
export interface PhoneSide {
  /** The commits and pushes this phone began: the only ones it may stop. */
  readonly operations: Set<string>;
  look(): PocketLook;
  nameFile(file: FileName): void;
  pushKey(): Promise<string>;
  subscribe(subscription: PocketSubscription): Promise<void>;
  unsubscribe(): Promise<void>;
  /** The agents' browsers, as this page looks at them. */
  readonly screen: ScreenSide;
}

export interface VisitOptions {
  /** Runs a domain's own handler as this phone. */
  readonly run: (method: string, params: unknown) => Promise<unknown>;
  readonly phone: PhoneSide;
  /** Where the app keeps the pictures it was sent. */
  readonly picturesDir: string;
  readonly now?: () => number;
}

/** A control as it stands with given values. */
interface Standing {
  readonly id: string;
  readonly role: SessionControl['role'];
  readonly options: SessionControl['options'];
  readonly at: string;
  /** The option of that value; undefined: it is on no list. */
  readonly option: SessionControl['options'][number] | undefined;
}

/** What a person may type or paste into terminals in ten seconds. */
const TYPED_MAX = 256 * 1024;
const TYPED_MS = 10_000;

const same = (a: string, b: string): boolean =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export function realOf(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/** Whether `child`, both already real, is below `parent`. */
export function below(parent: string, child: string): boolean {
  const way = relative(parent, child);
  return way !== '' && !way.startsWith('..') && !isAbsolute(way);
}

export class Visit {
  /** What its screen shows (`pocket.watch`). */
  readonly threads = new Set<string>();
  readonly terminals = new Set<string>();
  /** Terminals whose output is read for it. */
  readonly attached = new Set<string>();
  readonly folders = new Set<string>();
  readonly phone: PhoneSide;
  readonly #o: VisitOptions;
  readonly #now: () => number;
  #typed = 0;
  #typedFrom = 0;

  constructor(options: VisitOptions) {
    this.#o = options;
    this.phone = options.phone;
    this.#now = options.now ?? Date.now;
  }

  // --------------------------------------------------------- what it names

  async thread(id: string): Promise<Thread> {
    const thread = (await this.#o.run('sessions.thread', { id })) as Thread | null;
    return thread ?? gone('That conversation is no longer there');
  }

  async agent(id: string): Promise<void> {
    const agents = (await this.#o.run('agents.list', undefined)) as readonly { id: string }[];
    if (!agents.some((agent) => agent.id === id)) gone('That agent is no longer there');
  }

  async project(id: string): Promise<Project> {
    const projects = (await this.#o.run('projects.list', undefined)) as readonly Project[];
    return projects.find((project) => project.id === id) ?? gone('That project is no longer there');
  }

  async desk(id: string): Promise<DeskTerminal> {
    const terminals = (await this.#o.run('desk.list', undefined)) as readonly DeskTerminal[];
    return (
      terminals.find((terminal) => terminal.id === id) ?? gone('That terminal is no longer there')
    );
  }

  async installed(tool: DeskToolId | null): Promise<void> {
    if (tool === null) return;
    const tools = (await this.#o.run('desk.tools', undefined)) as readonly DeskTool[];
    if (tools.find(({ id }) => id === tool)?.installed !== true) {
      throw new RpcError('pocket.not_found', 'That tool is not on the computer');
    }
  }

  /** A session of the terminal domain that a terminal of the desk runs in; no other exists here. */
  async terminal(id: string): Promise<void> {
    const terminals = (await this.#o.run('desk.list', undefined)) as readonly DeskTerminal[];
    if (!terminals.some((terminal) => terminal.terminalId === id)) {
      gone('That terminal is no longer there');
    }
  }

  /**
   * The folder of a thread or a project, as the app itself has it. One that is written another way
   * (case, a link) is the same only when it leads to the same place.
   */
  async folder(asked: string): Promise<string> {
    const known = await this.#known();
    const exact = known.find((folder) => folder === asked);
    if (exact !== undefined) return exact;
    // A share, a device or a relative path is not looked at: looking alone would reach out.
    if (!/^[A-Za-z]:[\\/]/.test(asked) && process.platform === 'win32') return notHis();
    const written = resolve(asked);
    const alike = known.find((folder) => same(resolve(folder), written));
    if (alike !== undefined) return alike;
    const real = realOf(written);
    if (real === null) return notHis();
    return (
      known.find((folder) => {
        const its = realOf(folder);
        return its !== null && same(its, real);
      }) ?? notHis()
    );
  }

  /** A file of that folder, as git names it. It may be gone; what is left of its way is inside. */
  inside(folder: string, asked: string): string {
    const path = asked.replaceAll('\\', '/');
    const parts = path.split('/');
    if (path.startsWith('/') || path.includes(':') || parts.some((part) => part === '..')) {
      return outside();
    }
    const root = realOf(folder) ?? outside();
    let at = join(root, ...parts);
    // The deepest part that is there decides: a link on the way may lead out.
    let real = realOf(at);
    while (real === null && !same(at, root)) {
      at = dirname(at);
      real = realOf(at);
    }
    if (real === null || (!same(real, root) && !below(root, real))) return outside();
    return path;
  }

  async #known(): Promise<string[]> {
    const [projects, workspaces] = (await Promise.all([
      this.#o.run('projects.list', undefined),
      this.#o.run('code.workspaces', undefined),
    ])) as [readonly Project[], readonly ThreadWorkspace[]];
    return [
      ...projects.map(({ path }) => path),
      ...workspaces.flatMap(({ folder }) => (folder === null ? [] : [folder])),
    ];
  }

  // ------------------------------------------------------- what it may ask

  /**
   * Controls as a phone may set them: none that stops the tool from asking, unless the thread has
   * it already. Read of the tool's own list as it stands with them all, since one may change what
   * another means.
   */
  async controls(
    providerId: string,
    wanted: Readonly<Record<string, string>>,
    current: Readonly<Record<string, string>> | null,
  ): Promise<void> {
    const base =
      current ??
      ((await this.#o.run('sessions.defaults', { providerId })) as Record<string, string>);
    const changed = Object.entries(wanted).filter(([id, value]) => base[id] !== value);
    if (changed.length === 0) return;
    const listOf = async (values: Readonly<Record<string, string>>): Promise<Standing[]> =>
      ((await this.#o.run('sessions.controls', { providerId, values })) as SessionControl[]).map(
        ({ id, role, options, value }) => {
          const at = values[id] ?? value;
          return { id, role, options, at, option: options.find((option) => option.id === at) };
        },
      );
    const after = await listOf({ ...base, ...wanted });
    // Not known is never taken for harmless: a list still being read, a mode the app never met.
    // What may be asked of the tool, and what the thread would then stand at, are both held to it.
    const known =
      after.some(({ role }) => role === 'access') &&
      after.every(({ role, option }) =>
        option === undefined ? role !== 'access' : option.riskUnknown !== true,
      );
    if (!known) {
      throw new RpcError('pocket.not_known', 'What it may do without asking is not known yet');
    }
    for (const [id, value] of changed) {
      const control = after.find((one) => one.id === id);
      if (!control?.options.some((option) => option.id === value)) {
        refuse('That is not one of its choices');
      }
    }
    const free = after.filter(({ option }) => option?.risk === 'unrestricted');
    if (free.length === 0) return;
    // What the computer gave stays; the same word is no reason, if it means more than it did.
    const before = await listOf(base);
    for (const { id, at } of free) {
      const was = before.find((one) => one.id === id);
      if (was?.at !== at || was.option?.risk !== 'unrestricted') {
        throw new RpcError('pocket.unrestricted', 'That is only given at the computer');
      }
    }
  }

  /**
   * The model and the effort of an agent, and nothing else of it: how much it may do without
   * asking is set at the computer. On another tool it stands at that tool's careful mode, which is
   * what the agents' own change gives it; a tool without one the app is sure of is not for a phone.
   */
  async agentModel(
    id: string,
    providerId: string | null,
    wanted: Readonly<Record<string, string>>,
  ): Promise<void> {
    const agents = (await this.#o.run('agents.list', undefined)) as readonly Agent[];
    const agent = agents.find((one) => one.id === id) ?? gone('That agent is no longer there');
    const tool = providerId ?? agent.providerId;
    const tools = (await this.#o.run('sessions.providers', undefined)) as readonly ProviderStatus[];
    const its = tools.find((one) => one.id === tool);
    if (
      its?.state !== 'ready' ||
      !its.capabilities.includes('tools') ||
      !its.capabilities.includes('instructions')
    ) {
      throw new RpcError('pocket.not_found', 'That tool is not ready on the computer');
    }
    const listOf = async (values: Readonly<Record<string, string>>): Promise<SessionControl[]> =>
      (await this.#o.run('sessions.controls', { providerId: tool, values })) as SessionControl[];
    const moves = tool !== agent.providerId;
    const list = await listOf(moves ? wanted : { ...agent.controls, ...wanted });
    for (const [controlId, value] of Object.entries(wanted)) {
      if (!moves && agent.controls[controlId] === value) continue;
      const control = list.find((one) => one.id === controlId);
      if (control?.role !== 'model' && control?.role !== 'effort') {
        return refuse('Only its model and its effort');
      }
      const option = control.options.find((one) => one.id === value);
      if (option === undefined || option.unavailable !== null || option.mode === true) {
        refuse('That is not one of its choices');
      }
    }
    if (!moves) return this.controls(tool, wanted, agent.controls);
    const given = safeControls(list, wanted);
    const modes = (await listOf(given)).filter(({ role }) => role === 'access');
    const careful = modes.every(({ id, value, options }) => {
      const option = options.find((one) => one.id === (given[id] ?? value));
      return option?.risk === 'none' && option.riskUnknown !== true;
    });
    if (modes.length === 0 || !careful) {
      throw new RpcError('pocket.not_known', 'What it may do without asking is not known yet');
    }
  }

  /** Only pictures the app was sent, or what a message that waits already carries. */
  async pictures(
    attached: readonly { readonly path: string }[] | undefined,
    thread: Thread | null,
  ): Promise<void> {
    if (attached === undefined || attached.length === 0) return;
    const waiting = new Set(
      (thread?.queued ?? []).flatMap((message) => message.attachments.map(({ path }) => path)),
    );
    const root = realOf(this.#o.picturesDir);
    for (const { path } of attached) {
      if (waiting.has(path)) continue;
      const ours =
        root !== null &&
        same(dirname(dirname(path)), this.#o.picturesDir) &&
        /^[0-9a-f-]{36}\.(?:png|jpg|gif|webp)$/i.test(basename(path));
      const real = ours ? realOf(path) : null;
      if (root === null || real === null || !below(root, real)) {
        refuse('Only a picture of this phone’s can be sent');
      }
    }
  }

  /** The pull request a thread is tied to, and no other of that repository. */
  async pull(
    params: { readonly repo: RepoRef; readonly number: number },
    threadId: string | null,
  ): Promise<unknown> {
    const links = (await this.#o.run('hosting.links', { threadId })) as readonly PullRequestLink[];
    const { repo, number } = params;
    const link = links.find(
      (one) =>
        one.number === number &&
        one.repo.owner.toLowerCase() === repo.owner.toLowerCase() &&
        one.repo.name.toLowerCase() === repo.name.toLowerCase(),
    );
    if (link === undefined) gone('That is not a thread’s pull request');
    return { ...params, repo: link?.repo ?? repo };
  }

  /** The plan is the host's own of this moment; the phone's says which press it was, on what. */
  async ship(params: {
    readonly folder: string;
    readonly plan: {
      readonly action: ShipAction;
      readonly head: string | null;
      readonly branch: string | null;
      readonly pull: { readonly number: number; readonly headSha: string } | null;
    };
    readonly options: {
      readonly operationId: string | null;
      readonly threadId: string | null;
      readonly paths: readonly string[] | null;
    };
  }): Promise<unknown> {
    const folder = await this.folder(params.folder);
    const { action, head, branch, pull } = params.plan;
    const { operationId, threadId, paths } = params.options;
    if (threadId !== null) {
      const thread = await this.thread(threadId);
      if (!same(resolve(thread.cwd), resolve(folder)))
        refuse('That thread works in another folder');
    }
    const plan = (await this.#o.run('git.nextStep', { folder })) as ShipPlan;
    if (plan.facts.head !== head || plan.facts.branch !== branch) {
      throw new RpcError('git.branch_changed', 'It changed since the phone showed it');
    }
    if (action === 'merge' && plan.action !== 'merge') {
      throw new RpcError('hosting.not_mergeable', 'It cannot be merged now');
    }
    // Merged is what the person saw: a commit someone pushed since is not in it.
    const now = plan.facts.pullRequest;
    if (action === 'merge' && (now?.number !== pull?.number || now?.headSha !== pull?.headSha)) {
      throw new RpcError('git.branch_changed', 'It changed since the phone showed it');
    }
    if (operationId !== null) {
      const { operations } = this.phone;
      operations.add(operationId);
      if (operations.size > 50) operations.delete(operations.keys().next().value as string);
    }
    return {
      folder,
      plan: { ...plan, action },
      options: {
        ...params.options,
        paths: paths?.map((path) => this.inside(plan.facts.root ?? folder, path)) ?? null,
      },
    };
  }

  // ---------------------------------------------------- what is on its screen

  async watch(watch: PocketWatch): Promise<void> {
    await Promise.all(watch.threadIds.map((id) => this.thread(id)));
    await Promise.all(watch.terminalIds.map((id) => this.terminal(id)));
    this.threads.clear();
    for (const id of watch.threadIds) this.threads.add(id);
    this.terminals.clear();
    for (const id of watch.terminalIds) this.terminals.add(id);
  }

  async follow(asked: readonly string[]): Promise<unknown> {
    const folders = await Promise.all(asked.map((folder) => this.folder(folder)));
    this.folders.clear();
    for (const folder of folders) {
      this.folders.add(folder);
      this.folders.add(resolve(folder));
    }
    return { folders, fetch: null };
  }

  async attach(params: { readonly id: string }): Promise<unknown> {
    await this.terminal(params.id);
    this.attached.add(params.id);
    return params;
  }

  detach(params: { readonly id: string }): unknown {
    this.attached.delete(params.id);
    return params;
  }

  /**
   * Output of a terminal it reads: taken for the phone at once, so that the shell never waits for
   * a phone's network. What the phone itself missed it sees by the numbers, and asks again.
   */
  heard(id: string, seq: number): void {
    if (this.attached.has(id)) {
      this.#o.run('terminal.ack', { id, seq }).catch(() => undefined);
    }
  }

  typed(length: number): void {
    const now = this.#now();
    if (now - this.#typedFrom > TYPED_MS) {
      this.#typed = 0;
      this.#typedFrom = now;
    }
    this.#typed += length;
    if (this.#typed > TYPED_MAX) throw new RpcError('pocket.busy', 'Too much at once');
  }

  /** The socket closed: nothing here is read for it any more. */
  end(): void {
    for (const id of this.attached) {
      this.#o.run('terminal.detach', { id }).catch(() => undefined);
    }
    if (this.folders.size > 0) {
      this.#o.run('git.watch', { folders: [], fetch: null }).catch(() => undefined);
    }
    this.attached.clear();
    this.folders.clear();
    this.threads.clear();
    this.terminals.clear();
  }
}

function gone(message: string): never {
  throw new RpcError('pocket.not_found', message);
}

function notHis(): never {
  throw new RpcError('pocket.not_found', 'That is not the folder of a thread or a project');
}

function outside(): never {
  throw new RpcError('pocket.not_found', 'That file is not in the folder');
}
