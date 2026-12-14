import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../../node/log';
import type { Item, ProviderId, SessionControl } from '../../shared/sessions';
import type { SessionsService } from '../sessions/engine/service';
import type { ApprovalDecision, ApprovalRequest, ToolsService } from '../tools/types';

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
