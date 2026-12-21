import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../../node/log';
import type { Item, ProviderId, SessionControl } from '../../shared/sessions';
import type { SessionsService } from '../sessions/engine/service';
import type {
  ApprovalDecision,
  ApprovalRequest,
  ToolDefinition,
  ToolsService,
} from '../tools/types';
import { type BrowserToolOptions, parsePanelOptions } from './toolset';

/**
 * Test hooks of the browser domain. Main never forwards `COMPLOT_TEST_*`
 * variables to a packaged build, so none of this runs for a person.
 */

interface TestGrant {
  readonly name: string;
  readonly profile: string;
  readonly mode: string;
  readonly approval: ApprovalDecision;
  readonly evaluate?: boolean;
  readonly uploadRoots?: readonly string[];
}

/**
 * `COMPLOT_TEST_TOOL_GRANTS` (a JSON list) grants the browser toolset to
 * scripted protocol clients; `COMPLOT_TEST_TOOL_DIR` is where each grant's
 * address goes (`<name>.json`, alive as long as this host) and its approval
 * requests are logged (`<name>.approvals.jsonl`, each answered with the
 * grant's fixed decision).
 */
export async function grantTestHook(tools: ToolsService, log: Logger): Promise<void> {
  const raw = process.env.COMPLOT_TEST_TOOL_GRANTS;
  const dir = process.env.COMPLOT_TEST_TOOL_DIR;
  if (raw === undefined || raw === '' || dir === undefined || dir === '') return;
  try {
    const grants = JSON.parse(raw) as TestGrant[];
    for (const spec of grants) {
      if (!/^[a-z0-9-]{1,32}$/.test(spec.name)) throw new Error('bad test grant name');
      const approvals = path.join(dir, `${spec.name}.approvals.jsonl`);
      const requestApproval = async (request: ApprovalRequest): Promise<ApprovalDecision> => {
        appendFileSync(approvals, `${JSON.stringify(request)}\n`);
        return spec.approval;
      };
      const grant = await tools.grant({
        sessionKey: `test:${spec.name}`,
        toolsets: ['browser'],
        label: `Test ${spec.name}`,
        options: {
          browser: {
            profile: spec.profile,
            mode: spec.mode,
            evaluate: spec.evaluate ?? false,
            uploadRoots: spec.uploadRoots ?? [],
          },
        },
        requestApproval,
      });
      const server = grant.servers[0];
      writeFileSync(
        path.join(dir, `${spec.name}.json`),
        JSON.stringify({ url: server?.url, headers: server?.headers }),
      );
    }
    log.info('test tool grants written', { count: grants.length });
  } catch (error) {
    log.error('invalid COMPLOT_TEST_TOOL_GRANTS', { error });
  }
}

/** How long the live turn may run before it is interrupted. */
const LIVE_TURN_MS = 150_000;

interface LiveTurn {
  readonly providerId: ProviderId;
  readonly cwd: string;
  readonly text: string;
  /** Where the outcome and the thread's tool calls are written. */
  readonly out: string;
}

/**
 * `COMPLOT_TEST_LIVE_TURN` (JSON: providerId, cwd, text, out) runs one real
 * turn of an installed coding tool in a scratch thread, with the cheapest
 * model and the lowest effort the tool offers, and allows only its browser
 * tool calls. Writes what happened to `out`. For the one tiny live check of
 * the browser toolset; the caller sets `COMPLOT_PROVIDERS` itself.
 */
export async function liveTurnHook(sessions: SessionsService, log: Logger): Promise<void> {
  const raw = process.env.COMPLOT_TEST_LIVE_TURN;
  if (raw === undefined || raw === '') return;
  let spec: LiveTurn;
  try {
    spec = JSON.parse(raw) as LiveTurn;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_LIVE_TURN', { error });
    return;
  }
  const write = (value: unknown): void => writeFileSync(spec.out, JSON.stringify(value, null, 1));
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const controls = await sessions.controls({ providerId: spec.providerId, values: {} });
    const values = cheapest(controls);
    const thread = await sessions.createThread({
      scope: { kind: 'scratch' },
      cwd: spec.cwd,
      providerId: spec.providerId,
      controls: values,
      title: 'Browser live check',
      instructions: null,
    });
    const answered = new Set<string>();
    // Requests follow the tool call they are about: only a browser tool's are allowed.
    let lastCategory: string | null = null;
    const off = sessions.subscribe(
      (event) => {
        if (event.type !== 'itemsChanged') return;
        for (const op of event.ops) {
          if (op.op === 'append') continue;
          const item = op.item;
          if (item.kind === 'tool') lastCategory = item.tool.category;
          if (item.kind !== 'request' || item.request.state !== 'pending') continue;
          if (answered.has(item.request.id)) continue;
          answered.add(item.request.id);
          const role = lastCategory === 'browser' ? 'allow' : 'deny';
          const choice = item.request.choices.find((c) => c.role === role);
          // The request is announced before the engine starts waiting for its answer.
          setTimeout(() => {
            try {
              sessions.answer({
                threadId: thread.id,
                requestId: item.request.id,
                answer: { choiceId: choice?.id ?? null, text: null, picks: {} },
                via: 'test',
              });
            } catch (error) {
              log.warn('live turn: answer failed', { error });
            }
          }, 50);
        }
      },
      { threadId: thread.id },
    );
    // A turn that does not end in time is interrupted, so the app can quit without asking.
    const timer = setTimeout(() => {
      void sessions.interrupt({ threadId: thread.id }).catch(() => undefined);
    }, LIVE_TURN_MS);
    const outcome = await sessions.sendAndWait({ threadId: thread.id, text: spec.text });
    clearTimeout(timer);
    off();
    const { items } = sessions.items({ threadId: thread.id, beforeSeq: null, limit: 200 });
    const calls = items
      .filter((item): item is Extract<Item, { kind: 'tool' }> => item.kind === 'tool')
      .map((item) => ({ name: item.tool.name, status: item.tool.status, title: item.tool.title }));
    write({ controls: values, outcome, calls });
  } catch (error) {
    write({ error: error instanceof Error ? error.message : String(error) });
  }
}

/** Effort names from the lowest up, as the tools spell them. */
const LOW_EFFORTS = ['none', 'minimal', 'low', 'medium'];

/**
 * The cheapest model and the lowest effort a tool offers. The effort is picked by
 * name, never by position: some tools list their efforts highest first.
 */
export function cheapest(controls: readonly SessionControl[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const control of controls) {
    const ids = control.options.map((option) => option.id);
    if (control.role === 'model') {
      values[control.id] =
        ids.find((id) => /haiku/i.test(id)) ??
        ids.find((id) => /mini|flash|small|nano|fast/i.test(id)) ??
        control.defaultValue;
    }
    if (control.role === 'effort') {
      values[control.id] = LOW_EFFORTS.find((id) => ids.includes(id)) ?? control.defaultValue;
    }
  }
  return values;
}

interface PanelCheck {
  readonly providerId: ProviderId;
  /** Part of a model's id, the free one the run may spend. */
  readonly model: string;
  readonly cwd: string;
  /** One Code thread per access mode, each with its turns. */
  readonly threads: readonly { readonly mode: string; readonly turns: readonly string[] }[];
  /** Turn `n` of thread `t` starts once the file `<go>.<t>.<n>` exists. */
  readonly go: string;
  readonly out: string;
}

/**
 * The side panel's tools called straight, with no model, for a run whose free models are at
 * their limit: what the session would ask first (`screen`) and the tools themselves.
 */
export interface PanelDirect {
  readonly screen: (threadId: string, name: string, input: string) => Promise<string | null>;
  readonly tools: () => readonly ToolDefinition<BrowserToolOptions>[];
}

/** A direct call in a turn's place: `{"call": "click", "input": {...}}`, or `null`. */
function directCall(text: string): { call: string; input: Record<string, unknown> } | null {
  if (!text.startsWith('{')) return null;
  try {
    const value = JSON.parse(text) as { call?: unknown; input?: unknown };
    if (typeof value.call !== 'string' || typeof value.input !== 'object' || value.input === null) {
      return null;
    }
    return { call: value.call, input: value.input as Record<string, unknown> };
  } catch {
    return null;
  }
}

/**
 * One direct call on a thread's side panel: a reference given as `@Words` is the one the last
 * answer gave the control with those words. What the session would have done first (let it
 * through without a card, or asked) and what the tool answered, with how long it took.
 */
async function runDirect(
  direct: PanelDirect,
  threadId: string,
  spec: { call: string; input: Record<string, unknown> },
  last: string,
): Promise<{ steps: string[]; output: string }> {
  const input = { ...spec.input };
  if (typeof input.ref === 'string' && input.ref.startsWith('@')) {
    const words = input.ref.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    input.ref = new RegExp(`"${words}" \\[([de]\\d+)\\]`).exec(last)?.[1] ?? input.ref;
  }
  const name = `complot-panel_${spec.call}`;
  const screened = await direct.screen(threadId, name, JSON.stringify(input));
  const tool = direct.tools().find((entry) => entry.name === spec.call);
  if (tool === undefined) throw new Error(`no panel tool ${spec.call}`);
  const context = {
    grant: {
      id: `direct-${threadId}`,
      sessionKey: `thread:${threadId}`,
      label: 'Direct',
      threadId,
    },
    options: parsePanelOptions({ thread: threadId }),
    signal: new AbortController().signal,
    requestApproval: async () => 'deny' as const,
  };
  const started = Date.now();
  let output: string;
  let status: string;
  try {
    const result = await tool.run(input, context as never);
    output =
      typeof result === 'string'
        ? result
        : (result.content ?? [])
            .map((part) => (part.type === 'text' ? part.text : `[${part.type}]`))
            .join('\n');
    status = 'done';
  } catch (error) {
    output = error instanceof Error ? error.message : String(error);
    status = 'failed';
  }
  const ms = Date.now() - started;
  return {
    steps: [
      `direct ${name} ${JSON.stringify(input)}`,
      `    asked first: ${screened === null ? 'yes, a card' : 'no card (acts on nothing)'}`,
      `    ${status}, ${ms} ms`,
      `    <= ${output.slice(0, 600)}`,
    ],
    output,
  };
}

/**
 * `COMPLOT_TEST_PANEL` (JSON: providerId, model, cwd, threads, go, out): Code threads with no
 * project, one per access mode, made for a run that opens their side panel on a page and
 * watches. Each turn waits for the run's word (a file). Nothing is answered here: a card the
 * tool raises waits for the person's press, and every card that came is counted in `out`. A
 * turn written as a direct call (`directCall`) runs that tool straight, with no model.
 */
export async function panelTestHook(
  sessions: SessionsService,
  log: Logger,
  direct: PanelDirect | null = null,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_PANEL;
  if (raw === undefined || raw === '') return;
  let spec: PanelCheck;
  try {
    spec = JSON.parse(raw) as PanelCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_PANEL', { error });
    return;
  }
  const report: Record<string, unknown> = { status: 'starting', threads: [] };
  const threads = report.threads as { id: string; mode: string; turns: unknown[] }[];
  const write = (): void => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  const wait = async (file: string): Promise<void> => {
    for (let i = 0; i < 3000 && !existsSync(file); i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const available = await sessions.controls({ providerId: spec.providerId, values: {} });
    const models = available.find((control) => control.role === 'model');
    const pick = models?.options.find((option) => option.id.includes(spec.model));
    if (models === undefined || pick === undefined) throw new Error(`no model ${spec.model}`);
    for (const wanted of spec.threads) {
      const controls = {
        ...cheapest(available),
        [models.id]: pick.id,
        permissionMode: wanted.mode,
      };
      const thread = await sessions.createThread({
        scope: { kind: 'scratch' },
        cwd: spec.cwd,
        providerId: spec.providerId,
        controls,
        title: `Side panel, ${wanted.mode}`,
        instructions: null,
      });
      threads.push({ id: thread.id, mode: wanted.mode, turns: [] });
    }
    Object.assign(report, { status: 'ready', model: pick.id });
    write();
    for (const [t, wanted] of spec.threads.entries()) {
      const entry = threads[t];
      if (entry === undefined) continue;
      let last = '';
      for (const [n, text] of wanted.turns.entries()) {
        await wait(`${spec.go}.${t + 1}.${n + 1}`);
        const call = direct === null ? null : directCall(text);
        if (direct !== null && call !== null) {
          report.status = `thread ${t + 1} turn ${n + 1}`;
          write();
          const done = await runDirect(direct, entry.id, call, last);
          if (call.call === 'read' || call.call === 'find') last = done.output;
          entry.turns.push({
            status: 'completed',
            error: null,
            requests: 0,
            steps: done.steps,
            answer: '',
          });
          write();
          continue;
        }
        const before = sessions.items({ threadId: entry.id, beforeSeq: null, limit: 400 }).items
          .length;
        report.status = `thread ${t + 1} turn ${n + 1}`;
        write();
        const timer = setTimeout(() => {
          void sessions.interrupt({ threadId: entry.id }).catch(() => undefined);
        }, LIVE_TURN_MS);
        let outcome: Awaited<ReturnType<SessionsService['sendAndWait']>>;
        try {
          outcome = await sessions.sendAndWait({ threadId: entry.id, text });
        } finally {
          clearTimeout(timer);
        }
        const items = sessions
          .items({ threadId: entry.id, beforeSeq: null, limit: 400 })
          .items.slice(before);
        entry.turns.push({
          status: outcome.status,
          error: outcome.error,
          requests: items.filter((item) => item.kind === 'request').length,
          steps: items.flatMap((item) => {
            if (item.kind === 'tool') {
              const took =
                item.tool.endedAt === null ? '' : `, ${item.tool.endedAt - item.tool.startedAt} ms`;
              return [
                `${item.tool.name} [${item.tool.category}]: ${item.tool.title} (${item.tool.status}${took})`,
                // What a side panel tool returned: the evidence of what the agent was told.
                ...(item.tool.name.includes('complot-panel') && item.tool.detail?.type === 'generic'
                  ? [`    <= ${(item.tool.detail.output ?? '').slice(0, 600)}`]
                  : []),
              ];
            }
            if (item.kind === 'request') {
              return [`request: ${item.request.title} -> ${item.request.answeredWith ?? '-'}`];
            }
            return [];
          }),
          answer: outcome.text.slice(0, 400),
        });
        write();
      }
    }
    report.status = 'done';
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    report.status = 'failed';
  }
  write();
}
