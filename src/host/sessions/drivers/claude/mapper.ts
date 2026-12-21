import type { ToolCall } from '../../../../shared/sessions';
import type { DriverEvent } from '../../driver';
import { contentMedia } from '../../media/wire';
import { type ClaudeLimits, epochMs, type RateLimitInfo } from './limits';
import type { ClaudeStrings } from './strings';
import {
  categoryOf,
  detailOf,
  finishedDetail,
  NOT_A_ROW,
  planOf,
  resultText,
  titleOf,
} from './tools';

/**
 * Turns Claude Code's stream (the agent SDK's messages) into driver events.
 * Pure: no process, no timers, so recorded streams replay exactly.
 *
 * Messages are read structurally rather than through the SDK's types: the
 * stream carries more kinds than any one version declares, and an unknown
 * kind is simply ignored.
 */

type Json = Record<string, unknown>;

interface Block {
  readonly kind: 'text' | 'thinking' | 'tool';
  readonly id: string;
  text: string;
}

export interface MapperOptions {
  readonly cwd: string;
  readonly limits: ClaudeLimits;
  readonly strings: () => ClaudeStrings;
  /** The installed version's spelling of a permission mode the stream reports. */
  readonly modeName: (mode: string) => string;
  /** The app's own servers, as the tool keys their tools (`mcp__complot-agents`). */
  readonly ownTools?: readonly string[];
  readonly now?: () => number;
}

function obj(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The strings of a list, in order; anything else in it is passed over. */
function names(value: unknown): string[] {
  return list(value).filter((entry): entry is string => typeof entry === 'string');
}

/**
 * The lookup names tools, and every one is a tool of these servers. The
 * installed tool's lookup spells a choice by name as `select:<name>,<name>`.
 */
export function selectsOnly(query: string, servers: readonly string[]): boolean {
  const text = query.trim();
  if (!text.startsWith('select:') || servers.length === 0) return false;
  const names = text
    .slice('select:'.length)
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  // A name is compared without the tool's own prefix: a model may leave it out (recorded).
  const bare = (name: string): string => (name.startsWith('mcp__') ? name.slice(5) : name);
  return (
    names.length > 0 &&
    names.every((name) =>
      servers.some(
        (server) => bare(name) === bare(server) || bare(name).startsWith(`${bare(server)}__`),
      ),
    )
  );
}

export class ClaudeMapper {
  readonly #o: MapperOptions;
  readonly #now: () => number;
  #sessionId: string | null = null;
  #model: string | null = null;
  #turnOpen = false;
  #interrupting = false;
  #messageId: string | null = null;
  /** Stream blocks of the message being streamed, by content index. */
  readonly #blocks = new Map<number, Block>();
  readonly #tools = new Map<string, ToolCall>();
  readonly #denied = new Set<string>();
  /** The turn's own calls with no result yet, also those not drawn (a sub-agent is one call). */
  readonly #calls = new Set<string>();
  #contextTokens: number | null = null;
  #counter = 0;
  /** The session's slash commands by name, once it said; null before. */
  #commands: string[] | null = null;
  #background = 0;
  #terminalCommands: ReadonlySet<string> = new Set();
  readonly #descriptions = new Map<string, string>();

  constructor(options: MapperOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }

  /** A command, a call or a sub-agent of the turn still runs. */
  get working(): boolean {
    return this.#calls.size > 0;
  }

  /** The person asked to stop: the next result ends the turn as interrupted. */
  markInterrupting(): void {
    if (this.#turnOpen) this.#interrupting = true;
  }

  /** The person declined this call; its result shows as denied. */
  markDenied(toolUseId: string): void {
    this.#denied.add(toolUseId);
  }

  /**
   * The descriptions of the tool's commands, from its answer at start
   * (`commands` of the initialization result). Returns the list again when
   * the session already said which commands it has.
   */
  described(rows: readonly unknown[]): DriverEvent[] {
    for (const row of rows) {
      const entry = obj(row);
      const name = str(entry?.name);
      const description = str(entry?.description)?.trim() ?? '';
      if (name !== null && description !== '') this.#descriptions.set(name, description);
    }
    return this.#commands === null ? [] : [this.#commandsEvent()];
  }

  /**
   * What the session's start (`system/init`) names as its slash commands, less
   * the ones it marks as bound to its own terminal (`terminal_slash_commands`):
   * the app is not that terminal, so they would do nothing here.
   */
  #commandsEvent(): DriverEvent {
    const commands = (this.#commands ?? [])
      .filter((name) => !this.#terminalCommands.has(name))
      .map((name) => ({ name, description: this.#descriptions.get(name) ?? null }));
    return { type: 'commands', commands };
  }

  /** Commands and sub-agents the session runs in the background, as the tool last listed them. */
  get background(): number {
    return this.#background;
  }

  map(message: unknown): DriverEvent[] {
    const m = obj(message);
    if (m === null) return [];
    const events: DriverEvent[] = [];
    const sessionId = str(m.session_id);
    if (sessionId !== null && sessionId !== '' && sessionId !== this.#sessionId) {
      this.#sessionId = sessionId;
      events.push({ type: 'session', providerSessionId: sessionId });
    }
    switch (m.type) {
      case 'system':
        this.#system(m, events);
        break;
      case 'stream_event':
        if (m.parent_tool_use_id === null || m.parent_tool_use_id === undefined) {
          this.#stream(obj(m.event), events);
        }
        break;
      case 'assistant':
        this.#assistant(m, events);
        break;
      case 'user':
        this.#user(m, events);
        break;
      case 'result':
        this.#result(m, events);
        break;
      case 'rate_limit_event':
        this.#rateLimit(obj(m.rate_limit_info), events);
        break;
      default:
        break;
    }
    return events;
  }

  // ------------------------------------------------------------------ system

  #system(m: Json, events: DriverEvent[]): void {
    const mode = str(m.permissionMode);
    switch (m.subtype) {
      case 'init':
        this.#model = str(m.model) ?? this.#model;
        if (mode !== null) {
          events.push({ type: 'control', id: 'permissionMode', value: this.#o.modeName(mode) });
        }
        if (Array.isArray(m.slash_commands)) {
          this.#commands = names(m.slash_commands);
          this.#terminalCommands = new Set(names(m.terminal_slash_commands));
          events.push(this.#commandsEvent());
        }
        return;
      case 'commands_changed': {
        // The full list again, after a change mid-session: it replaces the one before.
        const reported = list(m.commands).map(obj);
        this.#commands = names(reported.map((row) => row?.name));
        this.described(reported);
        if (this.#commands !== null) events.push(this.#commandsEvent());
        return;
      }
      case 'background_tasks_changed':
        // Every task still going on, each time that changes; the ones that are no work are marked.
        this.#background = list(m.tasks)
          .map(obj)
          .filter((task) => task !== null && task.ambient !== true).length;
        return;
      case 'status':
        if (mode !== null) {
          events.push({ type: 'control', id: 'permissionMode', value: this.#o.modeName(mode) });
        }
        return;
      case 'compact_boundary':
        events.push({
          type: 'notice',
          level: 'info',
          code: 'compacted',
          text: this.#o.strings().compacted,
          resetsAt: null,
        });
        return;
      default:
        return;
    }
  }

  // ----------------------------------------------------------------- streaming

  #openTurn(model: string | null, events: DriverEvent[]): void {
    if (model !== null) this.#model = model;
    if (this.#turnOpen) return;
    this.#turnOpen = true;
    events.push({ type: 'turnStarted', model: this.#model });
  }

  #stream(event: Json | null, events: DriverEvent[]): void {
    if (event === null) return;
    switch (event.type) {
      case 'message_start': {
        const message = obj(event.message);
        this.#messageId = str(message?.id) ?? `m${++this.#counter}`;
        this.#blocks.clear();
        this.#openTurn(str(message?.model), events);
        this.#readUsage(obj(message?.usage));
        return;
      }
      case 'content_block_start': {
        const index = num(event.index);
        const block = obj(event.content_block);
        if (index === null || block === null) return;
        const base = `${this.#messageId ?? 'm'}:${index}`;
        if (block.type === 'text') {
          const entry: Block = { kind: 'text', id: `t:${base}`, text: '' };
          this.#blocks.set(index, entry);
          const text = str(block.text) ?? '';
          if (text !== '') this.#textDelta(entry, text, events);
        } else if (block.type === 'thinking') {
          const entry: Block = { kind: 'thinking', id: `r:${base}`, text: '' };
          this.#blocks.set(index, entry);
          const text = str(block.thinking) ?? '';
          if (text !== '') this.#thinkingDelta(entry, text, events);
        } else if (block.type === 'tool_use' || block.type === 'server_tool_use') {
          const id = str(block.id);
          const name = str(block.name);
          if (id === null || name === null) return;
          this.#blocks.set(index, { kind: 'tool', id, text: '' });
          if (!this.#tools.has(id))
            this.#toolStarted(id, name, obj(block.input) ?? {}, null, events);
        }
        return;
      }
      case 'content_block_delta': {
        const block = this.#blocks.get(num(event.index) ?? -1);
        const delta = obj(event.delta);
        if (block === undefined || delta === null) return;
        if (delta.type === 'text_delta' && block.kind === 'text') {
          this.#textDelta(block, str(delta.text) ?? '', events);
        } else if (delta.type === 'thinking_delta' && block.kind === 'thinking') {
          this.#thinkingDelta(block, str(delta.thinking) ?? '', events);
        }
        return;
      }
      case 'content_block_stop': {
        const index = num(event.index) ?? -1;
        const block = this.#blocks.get(index);
        if (block === undefined) return;
        this.#blocks.delete(index);
        if (block.kind === 'text') {
          events.push({ type: 'textDone', id: block.id, text: block.text });
        } else if (block.kind === 'thinking') {
          events.push({ type: 'reasoningDone', id: block.id, text: null });
        }
        return;
      }
      default:
        return;
    }
  }

  #textDelta(block: Block, delta: string, events: DriverEvent[]): void {
    if (delta === '') return;
    block.text += delta;
    events.push({ type: 'text', id: block.id, delta });
  }

  #thinkingDelta(block: Block, delta: string, events: DriverEvent[]): void {
    if (delta === '') return;
    block.text += delta;
    events.push({ type: 'reasoning', id: block.id, delta });
  }

  #readUsage(usage: Json | null): void {
    if (usage === null) return;
    const input = num(usage.input_tokens);
    if (input === null) return;
    this.#contextTokens =
      input +
      (num(usage.cache_read_input_tokens) ?? 0) +
      (num(usage.cache_creation_input_tokens) ?? 0) +
      (num(usage.output_tokens) ?? 0);
  }

  // ---------------------------------------------------------------- messages

  #assistant(m: Json, events: DriverEvent[]): void {
    const message = obj(m.message);
    if (message === null) return;
    const parent = str(m.parent_tool_use_id);
    const content = list(message.content);
    if (parent !== null) {
      // A sub-agent's work: only its tool calls are shown, under the agent's call.
      for (const block of content.map(obj)) {
        if (block?.type !== 'tool_use') continue;
        const id = str(block.id);
        const name = str(block.name);
        if (id !== null && name !== null) {
          this.#toolStarted(id, name, obj(block.input) ?? {}, parent, events);
        }
      }
      return;
    }
    for (const block of content.map(obj)) {
      const id = block?.type === 'tool_use' ? str(block.id) : null;
      if (id !== null) this.#calls.add(id);
    }
    const messageId = str(message.id) ?? `m${++this.#counter}`;
    // The full message can arrive before its stream closes the block: when
    // this message was streamed, its text and thinking are already covered.
    const streamed = messageId === this.#messageId;
    this.#openTurn(str(message.model), events);
    this.#readUsage(obj(message.usage));
    for (const block of content.map(obj)) {
      if (block === null) continue;
      if (streamed && (block.type === 'text' || block.type === 'thinking')) continue;
      if (block.type === 'text') {
        const text = str(block.text) ?? '';
        if (text.trim() === '') continue;
        const id = `t:${messageId}:full${++this.#counter}`;
        events.push({ type: 'text', id, delta: text }, { type: 'textDone', id, text });
      } else if (block.type === 'thinking') {
        const text = str(block.thinking) ?? '';
        if (text.trim() === '') continue;
        const id = `r:${messageId}:full${++this.#counter}`;
        events.push({ type: 'reasoning', id, delta: text }, { type: 'reasoningDone', id, text });
      } else if (block.type === 'tool_use' || block.type === 'server_tool_use') {
        const id = str(block.id);
        const name = str(block.name);
        if (id !== null && name !== null) {
          this.#toolStarted(id, name, obj(block.input) ?? {}, null, events);
        }
      }
    }
  }

  #toolStarted(
    id: string,
    name: string,
    input: Json,
    parent: string | null,
    events: DriverEvent[],
  ): void {
    if (name === 'TodoWrite') {
      if (parent !== null) return;
      const steps = planOf(input);
      if (steps !== null && steps.length > 0) events.push({ type: 'plan', steps });
      return;
    }
    if (NOT_A_ROW.has(name)) return;
    if (name === 'ToolSearch') {
      // What it looks up is known only with the whole call: until then it is not drawn.
      // A lookup of the app's own tools is plumbing, never a step.
      const query = typeof input.query === 'string' ? input.query : '';
      if (query.trim() === '' || selectsOnly(query, this.#o.ownTools ?? [])) return;
    }
    const existing = this.#tools.get(id);
    if (existing !== undefined && existing.status !== 'running') return;
    const call: ToolCall = {
      name,
      category: categoryOf(name),
      title: titleOf(name, input),
      status: 'running',
      detail: detailOf(name, input, this.#o.cwd),
      startedAt: existing?.startedAt ?? this.#now(),
      endedAt: null,
      parentItemId: parent ?? existing?.parentItemId ?? null,
    };
    this.#tools.set(id, call);
    events.push({ type: 'tool', id, tool: call });
  }

  #user(m: Json, events: DriverEvent[]): void {
    if (m.isReplay === true) return;
    const message = obj(m.message);
    const results = list(message?.content)
      .map(obj)
      .filter((block): block is Json => block?.type === 'tool_result');
    for (const block of results) {
      const id = str(block.tool_use_id);
      if (id === null) continue;
      this.#calls.delete(id);
      const call = this.#tools.get(id);
      if (call === undefined || call.status !== 'running') continue;
      const failed = block.is_error === true;
      const denied = this.#denied.has(id);
      const output = resultText(block.content);
      const structured = results.length === 1 ? m.tool_use_result : undefined;
      const finished: ToolCall = {
        ...call,
        status: denied ? 'denied' : failed ? 'failed' : 'done',
        detail: finishedDetail(call.detail, output, structured, failed),
        endedAt: this.#now(),
      };
      this.#tools.set(id, finished);
      const media = contentMedia(block.content);
      events.push({ type: 'tool', id, tool: finished, ...(media.length > 0 ? { media } : {}) });
    }
  }

  #result(m: Json, events: DriverEvent[]): void {
    const usage = obj(m.modelUsage);
    if (this.#contextTokens !== null) {
      events.push({
        type: 'context',
        usedTokens: this.#contextTokens,
        windowTokens: this.#contextWindow(usage),
      });
    }
    if ((num(m.queued_turn_count) ?? 0) > 0 && !this.#interrupting) {
      // More sends are waiting in the tool's queue: the turn goes on.
      return;
    }
    let status: 'completed' | 'interrupted' | 'failed';
    let error: string | null = null;
    if (this.#interrupting) {
      status = 'interrupted';
    } else if (m.subtype === 'success' && m.is_error !== true) {
      status = 'completed';
    } else {
      status = 'failed';
      const errors = list(m.errors).filter((e): e is string => typeof e === 'string');
      error =
        (m.subtype === 'success' ? str(m.result) : null) ??
        (errors.length > 0 ? errors.join('\n') : null) ??
        str(m.subtype) ??
        'error';
    }
    if (!this.#turnOpen) events.push({ type: 'turnStarted', model: this.#model });
    events.push({ type: 'turnEnded', status, model: this.#model, error });
    this.#turnOpen = false;
    this.#interrupting = false;
    this.#tools.clear();
    this.#denied.clear();
    this.#calls.clear();
    this.#blocks.clear();
  }

  #contextWindow(usage: Json | null): number | null {
    if (usage === null) return null;
    const entries = Object.entries(usage);
    const model = this.#model;
    const match =
      (model === null
        ? undefined
        : (entries.find(([name]) => name === model) ??
          entries.find(([name]) => name.startsWith(model) || model.startsWith(name)))) ??
      (entries.length === 1 ? entries[0] : undefined);
    return num(obj(match?.[1])?.contextWindow);
  }

  #rateLimit(info: Json | null, events: DriverEvent[]): void {
    if (info === null) return;
    const limits = this.#o.limits.update(info as RateLimitInfo, this.#now());
    events.push({ type: 'limits', limits });
    if (info.status === 'rejected') {
      events.push({
        type: 'notice',
        level: 'error',
        code: 'limitReached',
        text: this.#o.strings().limitReached,
        resetsAt: epochMs(num(info.resetsAt) ?? undefined),
      });
    }
  }
}
