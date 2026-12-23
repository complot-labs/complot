import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { maskAddress } from '../../../../shared/accounts';
import type {
  GenerateRequest,
  GenerateResult,
  ProviderLimits,
  SessionControl,
  ToolCall,
} from '../../../../shared/sessions';
import { appServerName } from '../../../../shared/tools';
import type {
  DriverContext,
  DriverMedia,
  DriverRequest,
  DriverSession,
  HomeAccount,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
  TurnInput,
} from '../../driver';
import { contentMedia } from '../../media/wire';
import { DriverLife, killProcessTree } from '../lifecycle';
import { type RecordedBlock, recordedStream } from './recorded';
import {
  callSteps,
  chunks,
  PROPOSAL,
  PROPOSAL_TITLE,
  type Step,
  saidAfterCall,
  scriptFor,
} from './script';
import type { StandIn } from './stand-ins';
import { type DemoStrings, demoWords } from './strings';

/**
 * A scripted tool for tests and interface work: deterministic turns that use
 * every item kind, without spending anyone's quota. Registered only when
 * `COMPLOT_DEMO_DRIVER=1`, and never in a packaged build.
 */

export function enabled(): boolean {
  return process.env.COMPLOT_DEMO_DRIVER === '1' && !isPackaged();
}

/**
 * `COMPLOT_TEST_DEMO_CALLS` (JSON: words → call lines): a prompt that holds those words plays
 * those calls, as if the lines had been written (or, given one of the script's own words such
 * as `approve`, that turn). A picture's person then writes plain words and the conversation
 * never shows a call or a script word. An empty entry plays a turn that says nothing. Never
 * read in a packaged build (the demo tool is not in one). A prompt that writes its own call lines plays those: its arguments may quote
 * the very words (a routine's prompt, offered in a call).
 */
export function scriptedCalls(text: string): string | null {
  const raw = process.env.COMPLOT_TEST_DEMO_CALLS;
  if (raw === undefined || raw === '') return null;
  if (callSteps(text).length > 0) return null;
  try {
    const table: unknown = JSON.parse(raw);
    if (typeof table !== 'object' || table === null) return null;
    for (const [words, calls] of Object.entries(table as Record<string, unknown>)) {
      if (typeof calls === 'string' && words !== '' && text.includes(words)) return calls;
    }
  } catch {
    return null;
  }
  return null;
}

/** A packaged app runs from inside an asar archive. */
function isPackaged(): boolean {
  return /\.asar[\\/]/i.test(import.meta.url) || /\.asar[\\/]/i.test(process.argv[1] ?? '');
}

export interface DemoOptions {
  /** Pause between stream deltas. 0 plays a turn as fast as possible. */
  readonly delayMs?: number;
  /**
   * Each session starts a harmless idle process, so tests can check by PID
   * that stopping the app leaves none behind. Off unless a test asks.
   */
  readonly child?: boolean;
  /** In place of another tool, for tests (`stand-ins.ts`): its id, name, state and usage. */
  readonly standIn?: StandIn & { readonly id: string };
}

/**
 * The person's message of a turn whose text carries the conversation so far in front of it (a
 * new session after a move or a lost session: the engine's "## The new message" heading).
 */
function newMessageOf(text: string): string {
  let end = -1;
  for (const match of text.matchAll(/\n## (?:The new message|El mensaje nuevo)\n\n/g)) {
    end = match.index + match[0].length;
  }
  return end < 0 ? text : text.slice(end);
}

const MODELS = [
  { id: 'demo-swift', label: 'Demo Swift', efforts: ['low', 'medium'] },
  { id: 'demo-deep', label: 'Demo Deep', efforts: ['low', 'medium', 'high'] },
] as const;

interface DemoModel {
  readonly id: string;
  readonly label: string;
  readonly efforts: readonly string[];
}

/** The models of a stand-in that names its own, else the demo tool's. */
function modelsOf(standIn: StandIn | null): readonly DemoModel[] {
  return (
    standIn?.models?.map((label) => ({
      id: label.toLowerCase().replaceAll(/[^a-z0-9.]+/g, '-'),
      label,
      efforts: ['low', 'medium', 'high'],
    })) ?? MODELS
  );
}

const ACCESS = [
  { id: 'ask', name: 'askFirst', risk: 'none' },
  { id: 'edits', name: 'acceptEdits', risk: 'elevated' },
  { id: 'never-ask', name: 'neverAsk', risk: 'unrestricted' },
] as const;

/**
 * How far its commands reach: a second access control, as a tool that asks when and how far
 * (two of them) has. Only with `COMPLOT_TEST_DEMO_REACH=1`, for the longest forms and for a
 * level set by a pair of modes.
 */
const REACH = [
  { id: 'folder', name: 'reachFolder', risk: 'none' },
  { id: 'everywhere', name: 'reachEverywhere', risk: 'unrestricted' },
] as const;

function reaches(): boolean {
  return process.env.COMPLOT_TEST_DEMO_REACH === '1';
}

function demoControls(
  values: Readonly<Record<string, string>>,
  words: DemoStrings,
  models: readonly DemoModel[] = MODELS,
): SessionControl[] {
  const model = models.find((m) => m.id === values.model) ?? models[0] ?? MODELS[0];
  const efforts: readonly string[] = model.efforts;
  const effort =
    values.effort !== undefined && efforts.includes(values.effort) ? values.effort : 'low';
  const access = ACCESS.find((a) => a.id === values.access) ?? ACCESS[0];
  const reach = REACH.find((r) => r.id === values.reach) ?? REACH[0];
  return [
    {
      id: 'model',
      role: 'model',
      label: words.model,
      options: models.map((m) => ({
        id: m.id,
        label: m.label,
        hint: null,
        risk: 'none',
        group: null,
        unavailable: null,
      })),
      value: model.id,
      defaultValue: (models[0] ?? MODELS[0]).id,
      applies: 'now',
    },
    {
      id: 'effort',
      role: 'effort',
      label: words.effort,
      options: efforts.map((level) => ({
        id: level,
        label: words[level as 'low' | 'medium' | 'high'],
        hint: null,
        risk: 'none',
        group: null,
        unavailable: null,
      })),
      value: effort,
      defaultValue: 'low',
      applies: 'nextTurn',
    },
    {
      id: 'access',
      role: 'access',
      label: words.mode,
      options: ACCESS.map((a) => ({
        id: a.id,
        label: words[a.name],
        hint: null,
        risk: a.risk,
        group: null,
        unavailable: null,
      })),
      value: access.id,
      defaultValue: 'ask',
      applies: 'now',
    },
    ...(reaches()
      ? [
          {
            id: 'reach',
            role: 'access',
            label: words.reach,
            options: REACH.map((r) => ({
              id: r.id,
              label: words[r.name],
              hint: null,
              risk: r.risk,
              group: null,
              unavailable: null,
            })),
            value: reach.id,
            defaultValue: 'folder',
            applies: 'now',
          } satisfies SessionControl,
        ]
      : []),
  ];
}

/** The demo's usual time between two pieces of a turn, in ms. */
const DEMO_PACE = 20;

class Aborted extends Error {}

/**
 * Calls one tool on the session's tool servers the way a coding tool does:
 * a JSON-RPC `tools/call` over HTTP with the server's own headers. `withinMs`
 * drops the call after that long, like a tool's own call timeout.
 */
async function callToolServer(
  servers: SessionOptions['toolServers'],
  step: Extract<Step, { type: 'call' }>,
  signal: AbortSignal,
): Promise<{ ok: boolean; text: string; media?: DriverMedia[] }> {
  const server = servers.find((s) => s.name === step.server);
  if (server === undefined) {
    return { ok: false, text: `This session has no tool server named ${step.server}.` };
  }
  const signals = [signal];
  if (step.withinMs !== null) signals.push(AbortSignal.timeout(step.withinMs));
  try {
    const response = await fetch(server.url, {
      method: 'POST',
      headers: {
        ...server.headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: step.tool, arguments: step.args },
      }),
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) return { ok: false, text: `HTTP ${response.status}` };
    const answer = (await response.json()) as {
      result?: { content?: { type: string; text?: string }[]; isError?: boolean };
      error?: { message?: string };
    };
    if (answer.error !== undefined) return { ok: false, text: answer.error.message ?? 'error' };
    const text = (answer.result?.content ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('\n');
    // Pictures in the result (a screenshot) travel as media, the way a coding tool reports them.
    const media = contentMedia(answer.result?.content);
    return { ok: answer.result?.isError !== true, text, ...(media.length > 0 ? { media } : {}) };
  } catch (error) {
    if (signal.aborted) return { ok: false, text: 'Interrupted.' };
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      text: timedOut ? `The call timed out after ${step.withinMs} ms.` : 'The call failed.',
    };
  }
}

/** A turn the tool refused, its sentence already said in a notice: it ends with no other. */
class Refused extends Error {}

class DemoSession implements DriverSession {
  readonly #options: SessionOptions;
  readonly #driver: DemoDriver;
  readonly #sessionId: string;
  readonly #controls: Record<string, string>;
  #abort: AbortController | null = null;
  #steered: string[] = [];
  /** The message of the turn that plays now, as the tool got it. */
  #heard = '';
  /** Calls a `start` step left running, until their `finish` step. */
  readonly #started = new Map<string, ToolCall>();
  #closed = false;
  #closing: Promise<void> | null = null;
  readonly #child: ChildProcess | null;

  constructor(
    driver: DemoDriver,
    options: SessionOptions,
    sessionId: string,
    child: ChildProcess | null,
  ) {
    this.#driver = driver;
    this.#options = options;
    this.#sessionId = sessionId;
    this.#controls = { ...options.controls };
    this.#child = child;
  }

  async send(input: TurnInput): Promise<void> {
    if (this.#closed) throw new Error('The demo session is closed');
    if (this.#abort !== null) throw new Error('A turn is already running');
    const abort = new AbortController();
    this.#abort = abort;
    void this.#play(input, abort.signal);
  }

  async steer(input: TurnInput): Promise<void> {
    if (this.#abort === null) throw new Error('No turn is running');
    this.#steered.push(input.text);
  }

  async interrupt(): Promise<void> {
    this.#abort?.abort();
  }

  async setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'> {
    this.#controls[id] = value;
    return id === 'effort' ? 'nextTurn' : 'applied';
  }

  close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close(): Promise<void> {
    this.#closed = true;
    this.#abort?.abort();
    if (this.#child !== null) await killProcessTree(this.#child);
    this.#driver.forget(this);
    this.#emit({ type: 'closed', error: null });
  }

  #emit(event: Parameters<SessionOptions['onEvent']>[0]): void {
    this.#options.onEvent(event);
  }

  /** A file of the demo turn, in the session's folder (never outside it). */
  #writeFile(
    file: { readonly path: string; readonly bytes: () => Buffer },
    replace: boolean,
  ): void {
    const root = resolve(this.#options.cwd);
    const target = resolve(root, file.path);
    if (!target.startsWith(root + sep)) return;
    if (!replace && existsSync(target)) return;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.bytes());
  }

  async #wait(signal: AbortSignal, ms = this.#driver.delayMs): Promise<void> {
    if (signal.aborted) throw new Aborted();
    if (ms <= 0) {
      await Promise.resolve();
    } else {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (signal.aborted) throw new Aborted();
  }

  async #play(input: TurnInput, signal: AbortSignal): Promise<void> {
    this.#heard = input.text;
    const models = this.#driver.models;
    const model = models.find((m) => m.id === this.#controls.model) ?? models[0] ?? MODELS[0];
    const memory = this.#driver.conversations.get(this.#sessionId) ?? 0;
    this.#driver.conversations.set(this.#sessionId, memory + 1);
    this.#emit({ type: 'turnStarted', model: model.label });
    let block = 0;
    try {
      // An entry with no calls at all plays a turn that says nothing (a wake with no news).
      // A new session that heard the conversation so far plays the person's new message only.
      const own = newMessageOf(input.text);
      const scripted = scriptedCalls(own);
      // A recorded answer (`recorded.ts`) plays in place of the script.
      const recorded = recordedStream(own);
      for (const part of recorded ?? []) {
        block++;
        await this.#replay(part, `${block}`, signal);
      }
      const steps = recorded !== null || scripted === '' ? [] : scriptFor(scripted ?? own);
      for (const step of steps) {
        block++;
        await this.#step(step, `${block}`, signal);
        while (this.#steered.length > 0) {
          const text = this.#steered.shift() ?? '';
          block++;
          await this.#step({ type: 'text', text: `Noted: ${text}` }, `${block}`, signal);
        }
      }
      this.#emit({
        type: 'context',
        usedTokens: 1200 * (memory + 1),
        windowTokens: 200_000,
      });
      this.#emit({ type: 'turnEnded', status: 'completed', model: model.label, error: null });
    } catch (error) {
      if (error instanceof Aborted || signal.aborted) {
        this.#emit({ type: 'turnEnded', status: 'interrupted', model: model.label, error: null });
      } else {
        const message = error instanceof Error ? error.message : 'failed';
        if (!(error instanceof Refused)) {
          this.#emit({
            type: 'notice',
            level: 'error',
            code: 'failed',
            text: message,
            resetsAt: null,
          });
        }
        this.#emit({ type: 'turnEnded', status: 'failed', model: model.label, error: message });
      }
    } finally {
      this.#abort = null;
      this.#steered = [];
      this.#started.clear();
    }
  }

  /** A recorded block, each piece at the moment it came. */
  async #replay(part: RecordedBlock, block: string, signal: AbortSignal): Promise<void> {
    const id = `${part.kind}-${block}`;
    const started = performance.now();
    let text = '';
    for (const [at, delta] of part.deltas) {
      await this.#wait(signal, started + at - performance.now());
      text += delta;
      this.#emit({ type: part.kind, id, delta });
    }
    if (part.kind === 'text') this.#emit({ type: 'textDone', id, text });
    else this.#emit({ type: 'reasoningDone', id, text });
  }

  async #step(step: Step, block: string, signal: AbortSignal): Promise<void> {
    switch (step.type) {
      case 'reasoning':
      case 'text': {
        const id = `${step.type}-${block}`;
        for (const delta of chunks(step.text)) {
          await this.#wait(signal);
          this.#emit({ type: step.type, id, delta });
        }
        if (step.type === 'text') this.#emit({ type: 'textDone', id, text: step.text });
        else this.#emit({ type: 'reasoningDone', id, text: step.text });
        return;
      }
      case 'tool': {
        if (step.call.category === 'todo') return;
        const startedAt = Date.now();
        const running: ToolCall = { ...step.call, status: 'running', startedAt, endedAt: null };
        if (step.ensure !== undefined) this.#writeFile(step.ensure, false);
        this.#emit({ type: 'tool', id: step.id, tool: running });
        await this.#wait(signal);
        if (step.write !== undefined) this.#writeFile(step.write, true);
        const detail =
          step.call.detail?.type === 'command'
            ? { ...step.call.detail, output: step.output ?? '', exitCode: 0 }
            : step.call.detail;
        this.#emit({
          type: 'tool',
          id: step.id,
          tool: { ...running, detail, status: step.result, endedAt: Date.now() },
          ...(step.media === undefined ? {} : { media: step.media }),
        });
        return;
      }
      case 'start': {
        const running: ToolCall = {
          ...step.call,
          status: 'running',
          startedAt: Date.now(),
          endedAt: null,
        };
        this.#started.set(step.id, running);
        this.#emit({ type: 'tool', id: step.id, tool: running });
        await this.#wait(signal);
        return;
      }
      case 'finish': {
        const running = this.#started.get(step.id);
        if (running === undefined) return;
        this.#started.delete(step.id);
        const detail =
          running.detail?.type === 'generic'
            ? { ...running.detail, output: step.output }
            : running.detail;
        this.#emit({
          type: 'tool',
          id: step.id,
          tool: { ...running, detail, status: step.result, endedAt: Date.now() },
        });
        await this.#wait(signal);
        return;
      }
      case 'plan':
        await this.#wait(signal);
        this.#emit({ type: 'plan', steps: step.steps });
        return;
      case 'approval': {
        const words = this.#driver.words();
        const startedAt = Date.now();
        const call: ToolCall = {
          name: 'Bash',
          category: 'command',
          title: step.command,
          status: 'running',
          detail: {
            type: 'command',
            command: step.command,
            cwd: this.#options.cwd,
            output: '',
            truncated: false,
            exitCode: null,
          },
          startedAt,
          endedAt: null,
          parentItemId: null,
        };
        this.#emit({ type: 'tool', id: step.id, tool: call });
        const request: DriverRequest = {
          id: step.id,
          toolId: step.id,
          type: 'approval',
          title: words.runCommand(step.command),
          detail: call.detail,
          questions: [],
          choices:
            step.decisions === true
              ? [
                  { id: 'accept', label: words.allow, role: 'allow' },
                  { id: 'acceptForSession', label: words.allowSession, role: 'allowAlways' },
                  { id: 'cancel', label: words.denyStop, role: 'other', dismisses: true },
                ]
              : [
                  { id: 'allow', label: words.allow, role: 'allow' },
                  { id: 'always', label: words.allowAlways, role: 'allowAlways' },
                  { id: 'deny', label: words.deny, role: 'deny' },
                ],
          state: 'pending',
          answeredWith: null,
        };
        const answer = await this.#ask(request, signal);
        const allowed = ['allow', 'always', 'accept', 'acceptForSession'].includes(
          answer.choiceId ?? '',
        );
        this.#emit({
          type: 'tool',
          id: step.id,
          tool: {
            ...call,
            status: allowed ? 'done' : 'denied',
            detail:
              call.detail?.type === 'command'
                ? {
                    ...call.detail,
                    output: allowed ? 'nothing to commit\n' : '',
                    exitCode: allowed ? 0 : null,
                  }
                : call.detail,
            endedAt: Date.now(),
          },
        });
        await this.#step(
          { type: 'text', text: allowed ? 'The command ran.' : 'I will not run it.' },
          `${block}-after`,
          signal,
        );
        return;
      }
      case 'question': {
        const answer = await this.#ask(
          {
            id: 'question',
            type: 'question',
            title: this.#driver.words().question,
            detail: null,
            questions: [
              {
                id: 'color',
                prompt: 'Which color should the button be?',
                options: [
                  { id: 'blue', label: 'Blue', hint: 'Matches the accent' },
                  { id: 'gray', label: 'Gray', hint: null },
                ],
                multiple: false,
                allowText: true,
              },
            ],
            choices: [],
            state: 'pending',
            answeredWith: null,
          },
          signal,
        );
        const picked = answer.texts?.color ?? answer.picks.color?.[0] ?? answer.text ?? 'nothing';
        await this.#step({ type: 'text', text: `You picked ${picked}.` }, `${block}-after`, signal);
        return;
      }
      case 'proposal': {
        const words = this.#driver.words();
        const answer = await this.#ask(
          {
            id: 'proposal',
            type: 'plan',
            title: PROPOSAL_TITLE,
            detail: { type: 'generic', input: PROPOSAL, output: null },
            questions: [],
            choices: [
              { id: 'allow', label: words.startPlan, role: 'allow' },
              { id: 'deny', label: words.keepPlanning, role: 'deny' },
            ],
            state: 'pending',
            answeredWith: null,
          },
          signal,
        );
        const starts = answer.choiceId === 'allow';
        await this.#step(
          { type: 'text', text: starts ? 'I start with the first step.' : 'I keep planning.' },
          `${block}-after`,
          signal,
        );
        return;
      }
      case 'secret': {
        const answer = await this.#ask(
          {
            id: 'secret',
            type: 'question',
            title: this.#driver.words().accessToken,
            detail: null,
            questions: [
              {
                id: 'token',
                prompt: 'Paste the access token for the demo service.',
                options: [],
                multiple: false,
                allowText: true,
                secret: true,
              },
            ],
            choices: [],
            state: 'pending',
            answeredWith: null,
          },
          signal,
        );
        const received = (answer.texts?.token ?? answer.text ?? '') !== '';
        await this.#step(
          { type: 'text', text: received ? 'The token was received.' : 'No token was given.' },
          `${block}-after`,
          signal,
        );
        return;
      }
      case 'setup':
        await this.#wait(signal);
        this.#emit({
          type: 'notice',
          level: 'warn',
          code: 'sandboxSetup',
          text: 'Commands cannot run until the demo sandbox is set up once on this machine.',
          resetsAt: null,
          action: { label: this.#driver.words().setUpSandbox, command: 'demo sandbox setup' },
        });
        return;
      case 'limit': {
        await this.#wait(signal);
        const reached = step.reached === true;
        const refuses = this.#driver.refuses();
        if (reached && refuses !== null) {
          // A tool with no figure, as OpenCode does it: its sentence, and the turn ends.
          this.#emit({
            type: 'notice',
            level: 'error',
            code: 'limitReached',
            text: refuses,
            resetsAt: null,
          });
          throw new Refused(refuses);
        }
        const limits = this.#driver.reach(reached ? 'reached' : 'warning', step.liftMs ?? null);
        this.#emit({ type: 'limits', limits });
        this.#emit({
          type: 'notice',
          level: 'warn',
          code: reached ? 'limitReached' : 'limitWarning',
          text: reached ? this.#driver.words().limitReached : this.#driver.words().limitWarning,
          resetsAt: limits.windows[0]?.resetsAt ?? null,
        });
        return;
      }
      case 'fail':
        await this.#wait(signal);
        throw new Error(step.error);
      case 'pause':
        await this.#wait(
          signal,
          step.paced === true ? Math.round((step.ms * this.#driver.delayMs) / DEMO_PACE) : step.ms,
        );
        return;
      case 'whoami': {
        const given = this.#options.instructions;
        const text =
          given === null || given.trim() === ''
            ? 'I was given no instructions.'
            : `My instructions:\n\n${given}`;
        // And the message as it reached the tool (what a new session hears before it).
        const heard = this.#heard.trim() === 'whoami' ? '' : `\n\nI heard:\n\n${this.#heard}`;
        await this.#step({ type: 'text', text: `${text}${heard}` }, block, signal);
        return;
      }
      case 'whichAccount': {
        const added = this.#driver.addedIn(this.#options.env);
        const home = added?.home ?? null;
        const account = added === null ? this.#driver.ownAccount() : accountIn(added.accountFile);
        // What a real tool reads in the home it runs in: its settings file, and this
        // conversation as far as it has gone (turns counted across every account).
        const settings = settingsModel(home ?? process.env.CLAUDE_CONFIG_DIR ?? null);
        const turns = this.#driver.conversations.get(this.#sessionId) ?? 0;
        const text =
          account === null
            ? 'Nobody is signed in here.'
            : // Half hidden, as the app draws an address: the thread is kept on disk.
              `Signed in as ${account.label === null ? 'an account with no name' : maskAddress(account.label)}${home === null ? ' in my own home' : ' in an added home'}. Turn ${turns} of this conversation.${settings === null ? '' : ` My settings say model ${settings}.`}`;
        await this.#step({ type: 'text', text }, block, signal);
        return;
      }
      case 'call': {
        const startedAt = Date.now();
        const input = JSON.stringify(step.args);
        const running: ToolCall = {
          name: `${step.server}.${step.tool}`,
          category: step.server === appServerName('browser') ? 'browser' : 'other',
          title: step.tool,
          status: 'running',
          detail: { type: 'generic', input, output: null },
          startedAt,
          endedAt: null,
          parentItemId: null,
        };
        this.#emit({ type: 'tool', id: step.id, tool: running });
        const result = await callToolServer(this.#options.toolServers, step, signal);
        if (signal.aborted) throw new Aborted();
        this.#emit({
          type: 'tool',
          id: step.id,
          tool: {
            ...running,
            status: result.ok ? 'done' : 'failed',
            detail: { type: 'generic', input, output: result.text },
            endedAt: Date.now(),
          },
          ...(result.media === undefined ? {} : { media: result.media }),
        });
        const after = saidAfterCall(step.tool, step.args, result.ok, result.text);
        if (after !== '') await this.#step({ type: 'text', text: after }, `${block}-after`, signal);
        return;
      }
      default:
        return;
    }
  }

  async #ask(request: DriverRequest, signal: AbortSignal) {
    try {
      return await this.#options.onRequest(request, signal);
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new Aborted();
      }
      throw error;
    }
  }
}

/**
 * The home a stand-in was started in, by the variable its tool's maker documents for moving it
 * (an account the person added); `null` in the tool's own home.
 */
/** What an added account of a stand-in has used of its 5-hour window: never the own figure. */
const ADDED_HOME_USED = 33;

function homeIn(env: Readonly<Record<string, string>>): string | null {
  // Grok runs an added account in its own home, its sign-in file moved into the added folder.
  const auth = env.GROK_AUTH_PATH;
  if (typeof auth === 'string' && auth !== '') return dirname(auth);
  for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME']) {
    const value = env[name];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
}

/** The `model` of `settings.json` in a stand-in's home, as a tool would read it; `null`: none. */
function settingsModel(home: string | null): string | null {
  if (home === null) return null;
  try {
    const read = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as {
      model?: unknown;
    };
    return typeof read.model === 'string' ? read.model : null;
  } catch {
    return null;
  }
}

/** The account a stand-in's sign-in left (`{ label, plan }`), or `null` while there is none. */
function accountIn(file: string): { label: string | null; plan: string | null } | null {
  try {
    const read = JSON.parse(readFileSync(file, 'utf8')) as { label?: unknown; plan?: unknown };
    return {
      label: typeof read.label === 'string' ? read.label : null,
      plan: typeof read.plan === 'string' ? read.plan : null,
    };
  } catch {
    return null;
  }
}

export class DemoDriver implements ProviderDriver {
  readonly id: string;
  readonly name: string;
  readonly delayMs: number;
  /** Turn count per conversation id: what "resume" brings back. */
  readonly conversations = new Map<string, number>();
  readonly sessions = new Set<DemoSession>();
  /** PIDs of the harmless processes its sessions started (option `child`), in order. */
  readonly pids: number[] = [];
  readonly #child: boolean;
  readonly #life = new DriverLife('Demo');
  readonly #releases = new Map<DemoSession, () => void>();
  readonly #context: DriverContext;
  readonly #standIn: (StandIn & { readonly id: string }) | null;

  constructor(context: DriverContext, options: DemoOptions = {}) {
    this.#context = context;
    this.#standIn = options.standIn ?? null;
    this.id = this.#standIn?.id ?? 'demo';
    this.name = this.#standIn?.name ?? 'Demo';
    this.delayMs = options.delayMs ?? DEMO_PACE;
    this.#child = options.child === true;
  }

  get models(): readonly DemoModel[] {
    return modelsOf(this.#standIn);
  }

  /** Where the program of a stand-in is, when it has one (a terminal opens it). */
  where(): string | null {
    return this.#standIn?.program ?? null;
  }

  /** Its words in the language set right now. */
  words(): DemoStrings {
    return demoWords(this.#context.language);
  }

  /** A session is gone: it no longer holds the driver open. */
  forget(session: DemoSession): void {
    this.sessions.delete(session);
    this.#releases.get(session)?.();
    this.#releases.delete(session);
  }

  #spawnChild(): ChildProcess {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('error', () => undefined);
    if (child.pid !== undefined) this.pids.push(child.pid);
    return child;
  }

  async probe(): Promise<ProviderProbe> {
    this.#life.check();
    const standIn = this.#standIn;
    if (standIn?.state !== undefined) {
      return {
        state: standIn.state,
        reason: standIn.reason ?? null,
        version: null,
        path: null,
        account: null,
        capabilities: [],
        missing: {},
      };
    }
    const account = standIn?.accountFile === undefined ? undefined : accountIn(standIn.accountFile);
    if (account === null) {
      // As Claude Code: what the tool can do is said with nobody signed in in its own home.
      return {
        state: 'signedOut',
        reason: standIn?.reason ?? null,
        version: '1.0.0',
        path: null,
        account: null,
        capabilities: this.#readyProbe().capabilities.filter((c) => c !== 'limits'),
        missing: {},
      };
    }
    const ready = this.#readyProbe();
    const probe = account === undefined ? ready : { ...ready, account };
    return standIn?.usage === false
      ? { ...probe, capabilities: probe.capabilities.filter((c) => c !== 'limits') }
      : probe;
  }

  /**
   * Where an added account's sign-in is, and the home whose settings it runs with; `null` for
   * the tool's own account. A stand-in with a second store runs an added account in its own home.
   */
  addedIn(
    env: Readonly<Record<string, string>>,
  ): { readonly accountFile: string; readonly home: string } | null {
    const store = this.#standIn?.storeHome;
    if (store !== undefined && env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1') {
      return {
        accountFile: join(store, 'antigravity-cli', 'antigravity-oauth-token'),
        home: store,
      };
    }
    const home = homeIn(env);
    return home === null ? null : { accountFile: join(home, 'account.json'), home };
  }

  /** The account in the stand-in's own home, as its probe reads it. */
  ownAccount(): { label: string | null; plan: string | null } | null {
    const file = this.#standIn?.accountFile;
    return file === undefined ? { label: 'demo@example.com', plan: 'Demo' } : accountIn(file);
  }

  /**
   * Who is signed in to an added account: the file the stand-in sign-in left in that home. Only a
   * stand-in that reads its account from a file has added accounts.
   */
  async homeAccount(env: Readonly<Record<string, string>>): Promise<HomeAccount> {
    this.#life.check();
    const added = this.addedIn(env);
    if (this.#standIn?.accountFile === undefined || added === null) {
      return { state: 'error', reason: 'This tool keeps one account', account: null };
    }
    const account = accountIn(added.accountFile);
    return account === null
      ? { state: 'signedOut', reason: this.#standIn.reason ?? null, account: null }
      : { state: 'ready', reason: null, account };
  }

  /**
   * An added account's usage: its own figure (a third of its 5-hour window), apart from the tool's
   * own, while the stand-in sign-in's file says someone is signed in there.
   */
  async homeLimits(env: Readonly<Record<string, string>>): Promise<ProviderLimits | null> {
    this.#life.check();
    const added = this.addedIn(env);
    if (this.#standIn?.accountFile === undefined || added === null) return null;
    if (accountIn(added.accountFile) === null) return null;
    const figure = this.snapshot('ok');
    return {
      ...figure,
      windows: figure.windows.map((window) =>
        window.id === 'five_hour' ? { ...window, usedPercent: ADDED_HOME_USED } : window,
      ),
    };
  }

  #readyProbe(): ProviderProbe {
    return {
      state: 'ready',
      reason: null,
      version: '1.0.0',
      path: null,
      account: { label: 'demo@example.com', plan: 'Demo' },
      capabilities: [
        'approvals',
        'questions',
        'interrupt',
        'steer',
        'images',
        'resume',
        'fork',
        'limits',
        'tools',
        'instructions',
      ],
      missing: {},
    };
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.#life.check();
    return demoControls(values, this.words(), this.models);
  }

  async open(options: SessionOptions): Promise<DriverSession> {
    this.#life.check();
    let sessionId = options.resume ?? crypto.randomUUID();
    if (options.fork === true && options.resume !== null) {
      sessionId = crypto.randomUUID();
      this.conversations.set(sessionId, this.conversations.get(options.resume) ?? 0);
    }
    const session = new DemoSession(
      this,
      options,
      sessionId,
      this.#child ? this.#spawnChild() : null,
    );
    this.sessions.add(session);
    this.#releases.set(
      session,
      this.#life.hold({ stop: () => session.close(), kill: () => session.close() }),
    );
    options.onEvent({ type: 'session', providerSessionId: sessionId });
    // Its own commands, as a tool reports them when a session starts: one without a description.
    const words = this.words();
    options.onEvent({
      type: 'commands',
      commands: [
        { name: 'review', description: words.reviewCommand },
        { name: 'explain', description: words.explainCommand },
        { name: 'tidy', description: null },
      ],
    });
    return session;
  }

  /**
   * The demo account's usage, as a tool keeps it on its side: a limit reached
   * holds until its window resets, then the window starts over.
   */
  #usage: { state: ProviderLimits['state']; resetsAt: number | null } = {
    state: 'ok',
    resetsAt: null,
  };

  async limits(): Promise<ProviderLimits | null> {
    this.#life.check();
    return this.snapshot(this.#current());
  }

  /** A stand-in with no figure: the sentence it refuses a turn with on its limit. */
  refuses(): string | null {
    const standIn = this.#standIn;
    return standIn?.usage === false ? (standIn.refuses ?? null) : null;
  }

  /** A turn used the plan up to a warning or to its limit; `liftMs` brings the reset near. */
  reach(state: 'warning' | 'reached', liftMs: number | null): ProviderLimits {
    const hour = 3_600_000;
    const resetsAt =
      liftMs === null ? Math.floor(Date.now() / hour) * hour + 5 * hour : Date.now() + liftMs;
    this.#usage = { state, resetsAt };
    return this.snapshot(state);
  }

  #current(): ProviderLimits['state'] {
    const { resetsAt } = this.#usage;
    if (resetsAt !== null && Date.now() >= resetsAt) this.#usage = { state: 'ok', resetsAt: null };
    return this.#usage.state;
  }

  snapshot(state: ProviderLimits['state']): ProviderLimits {
    const hour = 3_600_000;
    const base = Math.floor(Date.now() / hour) * hour;
    const fiveHourReset =
      state === 'ok' ? base + 5 * hour : (this.#usage.resetsAt ?? base + 5 * hour);
    return {
      providerId: this.id,
      account: null,
      state,
      windows: [
        {
          id: 'five_hour',
          label: '5-hour',
          usedPercent:
            state === 'ok' ? (this.#standIn?.used ?? 12) : state === 'reached' ? 100 : 85,
          resetsAt: fiveHourReset,
          durationMs: 5 * hour,
        },
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 40,
          resetsAt: base + 72 * hour,
          durationMs: 168 * hour,
        },
      ],
      updatedAt: Date.now(),
      unavailable: null,
    };
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    this.#life.check();
    const words = request.input.split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
    switch (request.purpose) {
      case 'threadTitle':
        return { title: `Demo: ${words}`, body: '' };
      case 'branchName':
        return { title: `demo-${words}`, body: '' };
      default:
        return { title: `Demo change: ${words}`, body: 'Written by the demo tool.' };
    }
  }

  async dispose(): Promise<void> {
    await this.#life.dispose();
  }
}

export function createDemoDriver(context: DriverContext, options?: DemoOptions): DemoDriver {
  return new DemoDriver(context, options);
}

/**
 * `COMPLOT_TEST_DEMO_PACE_MS`: the pause between stream deltas, for a picture of an answer still
 * arriving. Never read in a packaged build (the demo tool is not in one).
 */
function testPace(): DemoOptions {
  const raw = process.env.COMPLOT_TEST_DEMO_PACE_MS;
  if (raw === undefined || raw.trim() === '') return {};
  const pace = Number(raw);
  return Number.isInteger(pace) && pace >= 0 && pace <= 2000 ? { delayMs: pace } : {};
}

export default function demoDriver(context: DriverContext): ProviderDriver {
  return new DemoDriver(context, testPace());
}
