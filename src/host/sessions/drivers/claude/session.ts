import { type ChildProcess, spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type {
  Options,
  PermissionMode,
  PermissionResult,
  PermissionUpdate,
  SDKMessage,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk';
import { selectionText } from '../../../../shared/line-notes';
import type {
  Attachment,
  PersonRequest,
  RequestAnswer,
  RequestChoice,
} from '../../../../shared/sessions';
import { modeLabel } from '../../../../shared/wording';
import type {
  DriverContext,
  DriverRequest,
  DriverSession,
  SessionOptions,
  TurnInput,
} from '../../driver';
import { DISPOSE_GRACE_MS, settlesWithin } from '../lifecycle';
import { type UnattendedTimes, UnattendedTurn } from '../unattended';
import { type Catalog, carefulMode, modeName, sdkMode } from './catalog';
import type { ClaudeLimits } from './limits';
import { ClaudeMapper } from './mapper';
import type { OwnSetup } from './own-setup';
import { killTree, toolEnvironment } from './process';
import type { ClaudeStrings } from './strings';
import { askedOf, planRequest, titleOf } from './tools';

/** The part of the SDK's query handle the driver uses; fixtures implement the same. */
export interface QueryLike extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  setModel(model?: string): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<unknown>;
  applyFlagSettings(settings: Record<string, unknown>): Promise<void>;
  /**
   * The report behind the tool's own `/usage` (its `get_usage` request). Absent
   * from recordings that predate it; the SDK marks it as subject to change.
   */
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(options?: {
    skipBehaviors?: boolean;
  }): Promise<unknown>;
  initializationResult(): Promise<{
    readonly models: readonly unknown[];
    /** The tool's commands with their descriptions (absent in recordings that predate them). */
    readonly commands?: readonly unknown[];
  }>;
  close(): void;
}

export type QueryFactory = (params: {
  prompt: string | AsyncIterable<SDKUserMessage>;
  options: Options;
}) => QueryLike;

/** A spawner for the tool: hidden, attached, killed with its tree. */
export function hiddenSpawner(
  onChild: (child: ChildProcess) => void,
  onStderr?: (text: string) => void,
) {
  return (options: SpawnOptions): SpawnedProcess => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    onChild(child);
    child.stderr?.on('data', (chunk: Buffer) => onStderr?.(chunk.toString('utf8')));
    options.signal?.addEventListener('abort', () => void killTree(child), { once: true });
    return child as unknown as SpawnedProcess;
  };
}

/** Messages for the tool, handed over as the person sends them. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  readonly #items: SDKUserMessage[] = [];
  #wake: (() => void) | null = null;
  #ended = false;

  push(message: SDKUserMessage): void {
    if (this.#ended) return;
    this.#items.push(message);
    this.#wake?.();
  }

  end(): void {
    this.#ended = true;
    this.#wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.#ended) return;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = null;
    }
  }
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};
const IMAGE_LIMIT = 5 * 1024 * 1024;

/** The person's message as the tool takes it: text, then images as image blocks. */
export async function userMessage(input: TurnInput): Promise<SDKUserMessage> {
  const notes: string[] = [];
  const images: unknown[] = [];
  for (const attachment of input.attachments) {
    const image = attachment.kind === 'image' ? await imageBlock(attachment) : null;
    if (image !== null) images.push(image);
    else notes.push(attachmentNote(attachment));
  }
  const text = [input.text, ...notes].filter((part) => part.trim() !== '').join('\n\n');
  const content = [...(text === '' ? [] : [{ type: 'text', text }]), ...images];
  return {
    type: 'user',
    message: { role: 'user', content } as SDKUserMessage['message'],
    parent_tool_use_id: null,
  };
}

async function imageBlock(attachment: Attachment & { kind: 'image' }): Promise<unknown | null> {
  const mediaType = IMAGE_TYPES[extname(attachment.path).toLowerCase()];
  if (mediaType === undefined) return null;
  try {
    if ((await stat(attachment.path)).size > IMAGE_LIMIT) return null;
    const data = (await readFile(attachment.path)).toString('base64');
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
  } catch {
    return null;
  }
}

function attachmentNote(attachment: Attachment): string {
  switch (attachment.kind) {
    case 'image':
    case 'file':
      return `Attached file: ${attachment.path}`;
    case 'selection':
      return selectionText(attachment);
  }
}

export interface SessionDeps {
  readonly query: QueryFactory;
  readonly executable: string;
  readonly catalog: Catalog | null;
  readonly limits: ClaudeLimits;
  readonly strings: () => ClaudeStrings;
  readonly log: DriverContext['log'];
  /** An agent's session: what it starts with in place of the person's setup (`ownSetup`). */
  readonly setup?: OwnSetup | null;
  /** Called once when the session has ended and its process is gone. */
  readonly onGone?: () => void;
  /** Why a turn nobody watches ended, after the tool said nothing for `ms`. */
  readonly silentWords: (ms: number) => string;
  /** How long such a turn may be silent; the driver's own times otherwise. */
  readonly silence?: UnattendedTimes | undefined;
}

/** How long a closing session waits for its stream to end after the process is stopped. */
const PUMP_WAIT_MS = 1_000;

/** One live conversation with the installed tool. */
export class ClaudeSession implements DriverSession {
  readonly #o: SessionOptions;
  readonly #deps: SessionDeps;
  readonly #input = new InputQueue();
  readonly #mapper: ClaudeMapper;
  readonly #query: QueryLike;
  readonly #bypassAllowed: boolean;
  #child: ChildProcess | null = null;
  #stderr = '';
  #closing = false;
  #closed: Promise<void> | null = null;
  #goneReported = false;
  /** How many turns have ended: a message on its way into one tells that it did. */
  #turnsEnded = 0;
  #pump: Promise<void> = Promise.resolve();
  /** Questions and approvals the person has not answered yet. */
  #asking = 0;
  /** The end of a turn nobody watches whose tool fell silent (`../unattended`). */
  readonly #unattended: UnattendedTurn;

  constructor(options: SessionOptions, deps: SessionDeps) {
    this.#o = options;
    this.#deps = deps;
    this.#mapper = new ClaudeMapper({
      cwd: options.cwd,
      limits: deps.limits,
      strings: deps.strings,
      modeName: (mode) => modeName(deps.catalog, mode),
      ownTools: appServerKeys(options.toolServers),
    });
    this.#unattended = new UnattendedTurn({
      times: deps.silence,
      open: () => (this.#asking > 0 ? 'person' : this.#mapper.working ? 'work' : null),
      end: (ms) => void this.#fellSilent(ms),
    });
    const controls = options.controls;
    const mode = controls.permissionMode ?? carefulMode(deps.catalog);
    this.#bypassAllowed = mode === 'bypassPermissions';
    const toolServers = Object.fromEntries(
      options.toolServers.map((server) => [
        server.name,
        {
          type: 'http' as const,
          url: server.url,
          headers: { ...server.headers },
          // The installed tool's per-server switch: these tools are in the prompt from the
          // first turn, not looked up first (one round trip less on every turn that uses them).
          ...(server.preload === true ? { alwaysLoad: true } : {}),
        },
      ]),
    );
    const trusted = ownServerRules(options.toolServers);
    const setup = deps.setup ?? null;
    const sdkOptions: Options = {
      pathToClaudeCodeExecutable: deps.executable,
      cwd: options.cwd,
      env: toolEnvironment(setup === null ? options.env : { ...options.env, ...setup.env }),
      settingSources: setup === null ? ['user', 'project', 'local'] : setup.settingSources,
      ...(setup === null ? {} : { settings: setup.settings }),
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        // The host composes an agent's instructions afresh for each session (its team, its
        // memories); the tool would otherwise send the prompt recorded on the conversation's
        // first request on every resume and ignore the new append (its bundled documentation).
        ...(options.instructions === null ? {} : { append: options.instructions, snapshot: false }),
      },
      includePartialMessages: true,
      permissionMode: sdkMode(mode) as PermissionMode,
      ...(this.#bypassAllowed ? { allowDangerouslySkipPermissions: true } : {}),
      ...(controls.model === undefined ? {} : { model: controls.model }),
      ...(controls.effort === undefined ? {} : { effort: controls.effort as Options['effort'] }),
      ...(options.resume === null ? {} : { resume: options.resume }),
      ...(options.resume !== null && options.fork === true ? { forkSession: true } : {}),
      ...(options.toolServers.length === 0 ? {} : { mcpServers: toolServers }),
      ...(trusted.length === 0 ? {} : { allowedTools: trusted }),
      ...(options.additionalDirectories.length === 0
        ? {}
        : { additionalDirectories: [...options.additionalDirectories] }),
      canUseTool: (name, input, extra) => this.#canUseTool(name, input, extra),
      spawnClaudeCodeProcess: hiddenSpawner(
        (child) => {
          this.#child = child;
        },
        (text) => {
          this.#stderr = (this.#stderr + text).slice(-2048);
        },
      ),
    };
    this.#query = deps.query({ prompt: this.#input, options: sdkOptions });
    this.#pump = this.#run();
    this.#readCommands();
  }

  /** The commands' descriptions, from the tool's answer at start (no request of its own). */
  #readCommands(): void {
    this.#query.initializationResult().then(
      (init) => {
        if (this.#closing || !Array.isArray(init.commands)) return;
        for (const event of this.#mapper.described(init.commands)) this.#o.onEvent(event);
      },
      () => undefined,
    );
  }

  async #run(): Promise<void> {
    let error: string | null = null;
    try {
      for await (const message of this.#query) {
        this.#unattended.sign();
        for (const event of this.#mapper.map(message)) {
          if (event.type === 'turnEnded') {
            this.#turnsEnded++;
            this.#unattended.stop();
          }
          this.#o.onEvent(event);
        }
      }
    } catch (failure) {
      if (!this.#closing) {
        error = failure instanceof Error ? failure.message : String(failure);
        const tail = this.#stderr.trim().split('\n').at(-1);
        if (tail !== undefined && tail !== '' && !error.includes(tail)) error = `${error} ${tail}`;
      }
    }
    if (this.#closing) return;
    // The stream ended by itself: whatever is left of the process goes too.
    this.#closing = true;
    this.#unattended.stop();
    this.#input.end();
    await this.#reap();
    this.#o.onEvent({ type: 'closed', error });
    this.#gone();
  }

  #reap(): Promise<void> {
    const child = this.#child;
    return child === null ? Promise.resolve() : killTree(child);
  }

  #gone(): void {
    if (this.#goneReported) return;
    this.#goneReported = true;
    this.#deps.onGone?.();
  }

  background(): boolean {
    return this.#mapper.background > 0;
  }

  /** The tool's usage report, asked on this session's own process; `null` once it is closing. */
  usage(): Promise<unknown> | null {
    if (this.#closing) return null;
    const ask = this.#query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof ask !== 'function') return null;
    return ask.call(this.#query, { skipBehaviors: true });
  }

  async send(input: TurnInput): Promise<void> {
    this.#input.push(await userMessage(input));
    if (this.#closing) return;
    if (input.unattended === true) this.#unattended.start();
    else this.#unattended.stop();
  }

  async steer(input: TurnInput): Promise<void> {
    const ended = this.#turnsEnded;
    const message = await userMessage(input);
    // The turn ended while the pictures were read: handed over now, the tool would answer it in
    // a turn nobody opened. The engine sends it as a message of its own instead.
    if (this.#turnsEnded !== ended) throw new Error('The turn ended first');
    this.#unattended.sign();
    this.#input.push(message);
  }

  /**
   * The turn is over although the tool never said so: its process holds it, and would hold the
   * next message behind it, so it is stopped. The conversation goes on in a new one.
   */
  async #fellSilent(ms: number): Promise<void> {
    if (this.#closing) return;
    this.#deps.log.warn('a turn nobody watches fell silent', { ms });
    await this.kill();
    this.#o.onEvent({ type: 'closed', error: this.#deps.silentWords(ms) });
  }

  async interrupt(): Promise<void> {
    this.#mapper.markInterrupting();
    await this.#query.interrupt();
  }

  async setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'> {
    try {
      switch (id) {
        case 'model':
          await this.#query.setModel(value);
          return 'applied';
        case 'effort':
          await this.#query.applyFlagSettings({ effortLevel: value });
          return 'applied';
        case 'permissionMode':
          if (value === 'bypassPermissions' && !this.#bypassAllowed) return 'restartNeeded';
          await this.#query.setPermissionMode(sdkMode(value) as PermissionMode);
          return 'applied';
        default:
          return 'restartNeeded';
      }
    } catch (error) {
      this.#deps.log.warn('control change refused', { control: id, error });
      return 'restartNeeded';
    }
  }

  close(): Promise<void> {
    this.#closed ??= this.#close();
    return this.#closed;
  }

  async #close(): Promise<void> {
    this.#closing = true;
    this.#unattended.stop();
    this.#input.end();
    try {
      this.#query.close();
    } catch {
      // already gone
    }
    const child = this.#child;
    if (child !== null && child.exitCode === null && child.signalCode === null) {
      // The tool gets a moment to save its conversation, then its tree is stopped.
      await settlesWithin(
        new Promise<void>((resolve) => child.once('exit', () => resolve())),
        DISPOSE_GRACE_MS,
      );
      await killTree(child);
    }
    await settlesWithin(this.#pump, PUMP_WAIT_MS);
    this.#gone();
  }

  /** Stops the tool's process tree now, without the moment `close` gives it. */
  async kill(): Promise<void> {
    this.#closing = true;
    this.#unattended.stop();
    this.#input.end();
    try {
      this.#query.close();
    } catch {
      // already gone
    }
    await this.#reap();
    this.#gone();
  }

  // ------------------------------------------------------------- permissions

  /** Asks the person; the wait is theirs, never the tool's silence. */
  async #asked(request: DriverRequest, signal: AbortSignal): Promise<RequestAnswer> {
    this.#asking++;
    try {
      return await this.#o.onRequest(request, signal);
    } finally {
      this.#asking--;
      this.#unattended.sign();
    }
  }

  async #canUseTool(
    name: string,
    input: Record<string, unknown>,
    extra: Parameters<NonNullable<Options['canUseTool']>>[2],
  ): Promise<PermissionResult> {
    const strings = this.#deps.strings();
    const { signal } = extra;
    if (name === 'AskUserQuestion') return this.#ask(input, signal, extra.toolUseID);
    const isPlan = name === 'ExitPlanMode';
    const suggestions = extra.suppressAlwaysAllowRule === true ? [] : (extra.suggestions ?? []);
    // Each of the tool's offers is its own choice, so one never carries
    // another along (a "don't ask again" rule must not also switch the mode).
    const offered = offers(
      isPlan ? suggestions.filter((u) => u.type === 'setMode') : suggestions,
      strings,
      this.#deps.catalog,
    );
    const choices: RequestChoice[] = [
      { id: 'allow', label: isPlan ? strings.planApprove : strings.allow, role: 'allow' },
      ...offered.map((offer) => offer.choice),
      { id: 'deny', label: isPlan ? strings.planKeep : strings.deny, role: 'deny' },
    ];
    if (extra.defaultToNo === true) choices.unshift(...choices.splice(-1, 1));
    const plan = isPlan
      ? planRequest(typeof input.plan === 'string' ? input.plan : null, strings.planTitle)
      : null;
    const request: DriverRequest = {
      id: extra.toolUseID,
      toolId: extra.toolUseID,
      type: isPlan ? 'plan' : 'approval',
      title: plan?.title ?? extra.title ?? `${extra.displayName ?? name}: ${titleOf(name, input)}`,
      detail:
        plan !== null
          ? plan.body === null
            ? null
            : { type: 'generic', input: plan.body, output: null }
          : askedOf(name, input, this.#o.cwd, strings.everywhere),
      questions: [],
      choices,
      state: 'pending',
      answeredWith: null,
    };
    let answer: RequestAnswer;
    try {
      answer = await this.#asked(request, signal);
    } catch {
      this.#mapper.markDenied(extra.toolUseID);
      return { behavior: 'deny', message: strings.interrupted, interrupt: true };
    }
    if (answer.choiceId === 'allow') return { behavior: 'allow', updatedInput: input };
    const offer = offered.find((entry) => entry.choice.id === answer.choiceId);
    if (offer !== undefined) {
      return { behavior: 'allow', updatedInput: input, updatedPermissions: offer.updates };
    }
    this.#mapper.markDenied(extra.toolUseID);
    const reason = (answer.note ?? answer.text)?.trim();
    return {
      behavior: 'deny',
      message: reason !== undefined && reason !== '' ? reason : strings.denied,
    };
  }

  async #ask(
    input: Record<string, unknown>,
    signal: AbortSignal,
    toolUseId: string,
  ): Promise<PermissionResult> {
    const raw = Array.isArray(input.questions)
      ? (input.questions as Record<string, unknown>[])
      : [];
    const questions = raw.map((question, index) => ({
      id: `q${index}`,
      prompt: String(question.question ?? ''),
      options: (Array.isArray(question.options)
        ? (question.options as Record<string, unknown>[])
        : []
      ).map((entry, at) => ({
        id: `o${at}`,
        label: String(entry.label ?? ''),
        hint: typeof entry.description === 'string' ? entry.description : null,
      })),
      multiple: question.multiSelect === true,
      allowText: true,
    }));
    const first = raw[0];
    const request: PersonRequest = {
      id: toolUseId,
      type: 'question',
      title: String(first?.header ?? first?.question ?? ''),
      detail: null,
      questions,
      choices: [],
      state: 'pending',
      answeredWith: null,
    };
    let answer: RequestAnswer;
    try {
      answer = await this.#asked(request, signal);
    } catch {
      return { behavior: 'deny', message: this.#deps.strings().interrupted, interrupt: true };
    }
    const answers: Record<string, string> = {};
    for (const question of questions) {
      const picked = (answer.picks[question.id] ?? [])
        .map((id) => question.options.find((entry) => entry.id === id)?.label)
        .filter((label): label is string => label !== undefined);
      const text =
        (answer.texts?.[question.id] ?? (questions.length === 1 ? answer.text : null))?.trim() ??
        '';
      answers[question.prompt] =
        picked.length > 0 ? picked.join(', ') : text !== '' ? text : '[No preference]';
    }
    return { behavior: 'allow', updatedInput: { ...input, answers } };
  }
}

/**
 * Allow rules for the app's own tool servers, in the tool's own syntax: a
 * server-level `mcp__<server>` rule covers every tool of that server (the
 * installed SDK documents `mcp__server` specs; `--allowedTools` in `--help`).
 * The server's name is spelled as the tool keys it: any character outside
 * `[A-Za-z0-9_-]` becomes `_`. Anyone else's server gets no rule, so it keeps
 * following the permission mode.
 */
export function ownServerRules(servers: SessionOptions['toolServers']): string[] {
  return servers.flatMap((server) => {
    const key = serverKey(server.name);
    if (server.own === true) return [key];
    // A server that asks nothing itself: only the tools it names, one rule each
    // (`mcp__server__tool_name`, the installed SDK's fully qualified form).
    return (server.allowAhead ?? []).map((tool) => `${key}__${tool}`);
  });
}

/** The app's servers, as the tool keys their tools: lookups of them are plumbing, not steps. */
export function appServerKeys(servers: SessionOptions['toolServers']): string[] {
  return servers
    .filter((server) => server.own === true || server.allowAhead !== undefined)
    .map((server) => serverKey(server.name));
}

function serverKey(name: string): string {
  return `mcp__${name.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function ruleText(rule: { toolName: string; ruleContent?: string }): string {
  return rule.ruleContent === undefined ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`;
}

export interface Offer {
  readonly choice: RequestChoice;
  readonly updates: PermissionUpdate[];
}

/**
 * The tool's own "don't ask again" offers, one choice per kind: allow rules,
 * extra folders, and each mode switch. Deny or ask rules are never offered.
 */
export function offers(
  suggestions: readonly PermissionUpdate[],
  strings: ClaudeStrings,
  catalog: Catalog | null,
): Offer[] {
  const rules = suggestions.filter(
    (update) => update.type === 'addRules' && update.behavior === 'allow',
  );
  const dirs = suggestions.filter((update) => update.type === 'addDirectories');
  const result: Offer[] = [];
  const ruleNames = rules.flatMap((update) => (update.type === 'addRules' ? update.rules : []));
  if (ruleNames.length > 0) {
    result.push({
      choice: {
        id: 'always',
        label: strings.allowAlways(ruleNames.map(ruleText).join(', ')),
        role: 'allowAlways',
      },
      updates: rules,
    });
  }
  const dirNames = dirs.flatMap((update) =>
    update.type === 'addDirectories' ? update.directories : [],
  );
  if (dirNames.length > 0) {
    result.push({
      choice: {
        id: 'folders',
        label: strings.allowDirectories(dirNames.join(', ')),
        role: 'allowAlways',
      },
      updates: dirs,
    });
  }
  for (const [index, update] of suggestions.entries()) {
    if (update.type !== 'setMode') continue;
    result.push({
      choice: {
        id: `mode:${index}`,
        // The mode in the tool's words, as its own menu names it: never its id.
        label: strings.allowMode(
          modeLabel('claude', 'permissionMode', modeName(catalog, update.mode)),
        ),
        role: 'other',
      },
      updates: [update],
    });
  }
  return result;
}
