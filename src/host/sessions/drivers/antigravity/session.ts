/**
 * One Antigravity conversation: `agy` in print mode reading one message per
 * line (`--input-format stream-json`), one process for many turns. Its flags
 * (model, mode) are fixed for a process, so a control change starts a new
 * process at the next turn that resumes the conversation by id
 * (`--conversation`). Antigravity has no cancel message: an interrupt stops
 * the process tree, and the next message resumes the conversation the same
 * way.
 *
 * Antigravity cannot ask for approval here. In the chosen mode, whatever it
 * would ask about is refused; the result lists the refused actions
 * (`denied_actions`), which are shown as refused calls and a notice with
 * Antigravity's own explanation from its stderr.
 */

import { randomUUID } from 'node:crypto';
import type { DriverEvent, DriverSession, SessionOptions, TurnInput } from '../../driver.ts';
import { plainText } from '../acp/content.ts';
import type { ProcessStarter, ToolProcess } from '../acp/process.ts';
import { isRecord } from '../acp/protocol.ts';
import type { AcpWords } from '../acp/session.ts';
import { CONTROL, DEFAULT_MODE } from './controls.ts';
import type { AgyStrings } from './strings.ts';
import { displayName, type StepState, toolFromStep } from './tools.ts';

/** Keeps `agy` from starting its background self-updater, which flashes a console window. */
export const AGY_ENV: Readonly<Record<string, string>> = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
export const STREAM_ARGS = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
/** Print mode with no prompt of its own: every message comes from stdin. */
const PRINT = '-p=';
const WARNING = /^warning:/i;

/** What the driver decides about controls; the session only applies it. */
export interface AgyControlSource {
  resolve(values: Readonly<Record<string, string>>): Record<string, string>;
  /** The model and mode flags for resolved values. */
  args(resolved: Readonly<Record<string, string>>): string[];
  /** The exact model id that runs, or null. */
  model(resolved: Readonly<Record<string, string>>): string | null;
  /** Why a change is not possible, or null. */
  check(id: string, value: string, current: Readonly<Record<string, string>>): string | null;
  /** Antigravity refused a mode for this account, in its own words. */
  refusedMode(mode: string, text: string): void;
}

export interface AgySessionConfig {
  readonly path: string;
  readonly options: SessionOptions;
  /** Flags that stay for every process (`--add-dir`). */
  readonly extraArgs: readonly string[];
  readonly controls: AgyControlSource;
  readonly start: ProcessStarter;
  readonly words: AcpWords;
  readonly agyWords: AgyStrings;
  readonly now: () => number;
  readonly initTimeoutMs: number;
  readonly graceMs: number;
}

interface TextBlock {
  readonly id: string;
  text: string;
  emitted: boolean;
  done: boolean;
}

interface Turn {
  readonly number: number;
  readonly model: string | null;
  readonly texts: Map<number, TextBlock>;
  readonly tools: Map<number, StepState>;
  readonly stderrBefore: readonly string[];
  usage: number | null;
}

function lines(process: ToolProcess): string[] {
  return process
    .stderrTail()
    .split('\n')
    .filter((line) => line.trim() !== '');
}

/** The lines of `after` that were not in `before` (a bounded tail that may have rolled). */
export function freshLines(before: readonly string[], after: readonly string[]): string[] {
  for (let k = Math.min(before.length, after.length); k > 0; k--) {
    const tail = before.slice(before.length - k);
    if (tail.every((line, at) => line === after[at])) return after.slice(k);
  }
  return [...after];
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export class AgySession implements DriverSession {
  readonly #config: AgySessionConfig;
  readonly #nonce = randomUUID().slice(0, 8);
  #values: Record<string, string>;
  #proc: ToolProcess | null = null;
  #launched: string | null = null;
  #conversation: string | null;
  #announced: string | null = null;
  #model: string | null = null;
  #waiting: { resolve(): void; reject(error: Error): void } | null = null;
  #turn: Turn | null = null;
  #turns = 0;
  #closed = false;
  #starting: Promise<ToolProcess> | null = null;
  readonly #warned = new Set<string>();

  constructor(config: AgySessionConfig) {
    this.#config = config;
    this.#values = config.controls.resolve(config.options.controls);
    this.#conversation = config.options.resume;
  }

  /** The values the session runs with. */
  get values(): Readonly<Record<string, string>> {
    return this.#values;
  }

  /** Starts the first process and waits until Antigravity names the conversation. */
  async start(): Promise<void> {
    await this.#ensure();
  }

  #emit(event: DriverEvent): void {
    try {
      this.#config.options.onEvent(event);
    } catch {
      // The engine's listener never breaks the session.
    }
  }

  #ensure(): Promise<ToolProcess> {
    this.#starting ??= this.#replace().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  async #replace(): Promise<ToolProcess> {
    const args = this.#config.controls.args(this.#values);
    const key = JSON.stringify(args);
    if (this.#proc && this.#launched === key) return this.#proc;
    const old = this.#proc;
    this.#proc = null;
    this.#launched = null;
    if (old) await old.stop(this.#config.graceMs);
    return this.#spawn(args, key);
  }

  async #spawn(args: readonly string[], key: string): Promise<ToolProcess> {
    const { words } = this.#config;
    const full = [
      ...STREAM_ARGS,
      ...args,
      ...this.#config.extraArgs,
      ...(this.#conversation ? ['--conversation', this.#conversation] : []),
      PRINT,
    ];
    let proc: ToolProcess;
    try {
      proc = this.#config.start({
        path: this.#config.path,
        args: full,
        cwd: this.#config.options.cwd,
        env: { ...this.#config.options.env, ...AGY_ENV },
      });
    } catch (error) {
      throw new Error(words.startFailed(error instanceof Error ? error.message : String(error)));
    }
    this.#proc = proc;
    this.#launched = key;
    this.#model = null;
    const ready = new Promise<void>((resolve, reject) => {
      this.#waiting = { resolve, reject };
    });
    const timer = setTimeout(
      () => this.#waiting?.reject(new Error(words.startFailed('no answer'))),
      this.#config.initTimeoutMs,
    );
    proc.transport.onLine((line) => {
      if (this.#proc === proc) this.#onLine(line, proc);
    });
    proc.transport.onClose((error) => {
      if (this.#proc !== proc) return;
      this.#proc = null;
      this.#launched = null;
      this.#onExit(error, proc);
    });
    try {
      await ready;
    } catch (error) {
      if (this.#proc === proc) {
        this.#proc = null;
        this.#launched = null;
      }
      await proc.kill();
      throw error;
    } finally {
      clearTimeout(timer);
      this.#waiting = null;
    }
    return proc;
  }

  #onLine(line: string, proc: ToolProcess): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message)) return;
    if (message.event === 'init') this.#onInit(message, proc);
    else if (message.event === 'step_update' && isRecord(message.step_update)) {
      this.#onStep(message.step_update);
    } else if (message.event === 'result' && isRecord(message.result)) {
      this.#onResult(message.result, proc);
    }
  }

  #onInit(message: Record<string, unknown>, proc: ToolProcess): void {
    const init = isRecord(message.init) ? message.init : {};
    if (typeof init.model === 'string' && init.model !== '') this.#model = init.model;
    const id = message.conversation_id;
    if (typeof id === 'string' && id !== '') {
      this.#conversation = id;
      if (this.#announced !== id) {
        this.#announced = id;
        this.#emit({ type: 'session', providerSessionId: id });
      }
    }
    this.#warnings(proc);
    this.#waiting?.resolve();
  }

  /** Antigravity's startup warnings, in its words; a refused mode falls back to the default. */
  #warnings(proc: ToolProcess): void {
    for (const line of lines(proc).filter((entry) => WARNING.test(entry))) {
      if (this.#warned.has(line)) continue;
      this.#warned.add(line);
      this.#emit({ type: 'notice', level: 'warn', code: 'warning', text: line, resetsAt: null });
      const mode = this.#values[CONTROL.permissionMode];
      if (mode && mode !== DEFAULT_MODE && line.includes(`--mode ${mode} `)) {
        this.#config.controls.refusedMode(mode, line);
        this.#values = { ...this.#values, [CONTROL.permissionMode]: DEFAULT_MODE };
        // The running process already fell back: it matches the default now.
        this.#launched = JSON.stringify(this.#config.controls.args(this.#values));
        this.#emit({ type: 'control', id: CONTROL.permissionMode, value: DEFAULT_MODE });
      }
    }
  }

  #onStep(step: Record<string, unknown>): void {
    const turn = this.#turn;
    if (!turn) return;
    const index = typeof step.step_index === 'number' ? step.step_index : -1;
    if (step.step_type === 'agent_response') {
      let block = turn.texts.get(index);
      if (!block) {
        block = {
          id: `${this.#nonce}:${turn.number}:s${index}`,
          text: '',
          emitted: false,
          done: false,
        };
        turn.texts.set(index, block);
      }
      if (typeof step.text_delta === 'string' && step.text_delta !== '') {
        block.text += step.text_delta;
        if (block.emitted) {
          this.#emit({ type: 'text', id: block.id, delta: step.text_delta });
        } else if (block.text.trim() !== '') {
          // Leading blank deltas wait, so a block never shows as empty.
          block.emitted = true;
          this.#emit({ type: 'text', id: block.id, delta: block.text });
        }
      }
      if (step.state === 'DONE') {
        this.#closeText(block);
        if (isRecord(step.usage)) {
          const { usage } = step;
          turn.usage =
            count(usage.input_tokens) + count(usage.cache_read_tokens) + count(usage.output_tokens);
        }
      }
    } else if (step.step_type === 'tool') {
      const next = toolFromStep(step, turn.tools.get(index) ?? null, this.#config.now());
      turn.tools.set(index, next);
      this.#emit({ type: 'tool', id: `${this.#nonce}:${turn.number}:${index}`, tool: next.call });
    }
  }

  #closeText(block: TextBlock): void {
    if (block.done) return;
    block.done = true;
    if (block.emitted) this.#emit({ type: 'textDone', id: block.id, text: block.text });
  }

  #onResult(result: Record<string, unknown>, proc: ToolProcess): void {
    const error =
      typeof result.error === 'string' && result.error !== ''
        ? result.error
        : String(result.status ?? 'error');
    if (this.#waiting && !this.#turn) {
      this.#waiting.reject(new Error(this.#config.words.startFailed(error)));
      return;
    }
    const turn = this.#turn;
    if (!turn) return;
    this.#refusals(turn, result.denied_actions, proc);
    const ok = result.status === 'SUCCESS';
    this.#end(turn, ok ? 'completed' : 'failed', ok ? null : error);
  }

  /** Refused actions: the call each names is marked refused, and the person is told why. */
  #refusals(turn: Turn, denied: unknown, proc: ToolProcess): void {
    if (!Array.isArray(denied) || denied.length === 0) return;
    const names: string[] = [];
    const now = this.#config.now();
    for (const entry of denied) {
      if (!isRecord(entry)) continue;
      const name =
        typeof entry.display_name === 'string'
          ? entry.display_name
          : typeof entry.action === 'string'
            ? entry.action
            : null;
      if (!name) continue;
      if (!names.includes(name)) names.push(name);
      const match = [...turn.tools.entries()]
        .reverse()
        .find(
          ([, state]) =>
            displayName(state.call.name) === name &&
            state.call.status !== 'denied' &&
            !state.hadOutput,
        );
      if (!match) continue;
      const [index, state] = match;
      const call = {
        ...state.call,
        status: 'denied' as const,
        deniedBy: 'tool' as const,
        endedAt: state.call.endedAt ?? now,
      };
      turn.tools.set(index, { call, hadOutput: false });
      this.#emit({ type: 'tool', id: `${this.#nonce}:${turn.number}:${index}`, tool: call });
    }
    if (names.length === 0) return;
    const explained = freshLines(turn.stderrBefore, lines(proc)).filter(
      (line) => !WARNING.test(line),
    );
    this.#emit({
      type: 'notice',
      level: 'warn',
      code: 'refused',
      text: [this.#config.agyWords.refused(names.join(', ')), ...explained].join('\n'),
      resetsAt: null,
    });
  }

  #end(turn: Turn, status: 'completed' | 'interrupted' | 'failed', error: string | null): void {
    if (this.#turn !== turn) return;
    for (const block of turn.texts.values()) this.#closeText(block);
    if (status !== 'completed') {
      const now = this.#config.now();
      for (const [index, state] of turn.tools) {
        if (state.call.status !== 'running') continue;
        const call = { ...state.call, status: 'failed' as const, endedAt: now };
        turn.tools.set(index, { ...state, call });
        this.#emit({ type: 'tool', id: `${this.#nonce}:${turn.number}:${index}`, tool: call });
      }
    }
    if (turn.usage !== null && turn.usage > 0) {
      this.#emit({ type: 'context', usedTokens: turn.usage, windowTokens: null });
    }
    this.#turn = null;
    this.#emit({ type: 'turnEnded', status, model: turn.model, error });
  }

  #onExit(error: string | null, proc: ToolProcess): void {
    const detail = error ?? lines(proc).at(-1) ?? null;
    if (this.#waiting) {
      // A process that could not start; the next message tries again.
      this.#waiting.reject(new Error(this.#config.words.startFailed(detail ?? 'exit')));
      return;
    }
    if (this.#turn) this.#end(this.#turn, 'failed', this.#config.words.exited(detail ?? 'exit'));
    if (this.#closed) return;
    this.#closed = true;
    this.#emit({ type: 'closed', error });
  }

  async send(input: TurnInput): Promise<void> {
    const { words } = this.#config;
    if (this.#closed) throw new Error(words.notRunning);
    if (this.#turn) throw new Error(words.turnRunning);
    const proc = await this.#ensure();
    if (this.#closed || this.#proc !== proc) throw new Error(words.notRunning);
    if (this.#turn) throw new Error(words.turnRunning);
    const turn: Turn = {
      number: ++this.#turns,
      model: this.#model ?? this.#config.controls.model(this.#values),
      texts: new Map(),
      tools: new Map(),
      stderrBefore: lines(proc),
      usage: null,
    };
    this.#turn = turn;
    try {
      proc.transport.write(
        JSON.stringify({ event: 'user', message: { content: plainText(input) } }),
      );
    } catch (error) {
      this.#turn = null;
      throw new Error(words.exited(error instanceof Error ? error.message : String(error)));
    }
    this.#emit({ type: 'turnStarted', model: turn.model });
  }

  async interrupt(): Promise<void> {
    const turn = this.#turn;
    if (!turn) return;
    const proc = this.#proc;
    this.#proc = null;
    this.#launched = null;
    // No cancel message exists: the process tree stops, and the next message resumes.
    await proc?.kill();
    this.#end(turn, 'interrupted', null);
  }

  async setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'> {
    if (this.#closed) throw new Error(this.#config.words.notRunning);
    const problem = this.#config.controls.check(id, value, this.#values);
    if (problem) throw new Error(problem);
    this.#values = this.#config.controls.resolve({ ...this.#values, [id]: value });
    // The next message starts a process with the new flags, resuming the conversation.
    return 'nextTurn';
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#turn) this.#end(this.#turn, 'interrupted', null);
    const proc = this.#proc;
    this.#proc = null;
    this.#launched = null;
    this.#waiting?.reject(new Error(this.#config.words.notRunning));
    await proc?.stop(this.#config.graceMs);
    this.#emit({ type: 'closed', error: null });
  }
}
