import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { Item, ProviderId } from '../../shared/sessions';
import { cheapest } from '../browser/test-hooks';
import type { SessionsService, TurnOutcome } from '../sessions/engine/service';
import type { ToolsService } from '../tools/types';
import type { AgentsCore } from './core';

/** How long one live turn may run before it is interrupted. */
const LIVE_TURN_MS = 150_000;

interface LiveCheck {
  readonly providerId: ProviderId;
  /** A word for the agent to remember and recall. */
  readonly word: string;
  /** A local test page for the agent's browser. */
  readonly pageUrl: string;
  /** Where the outcome is written. */
  readonly out: string;
}

/**
 * `COMPLOT_TEST_AGENTS_LIVE` (JSON: providerId, word, pageUrl, out) runs the
 * agents' one tiny live check: three short turns of a real tool, with the
 * cheapest model and the lowest effort. Creates an agent, has it remember a
 * word, asks for the word in a fresh main conversation, then has it open a
 * local page in its browser and report the title. Allows only the requests
 * that follow a call to the app's own memory, person or browser tools. Main never forwards `COMPLOT_TEST_*` to a
 * packaged build.
 */
export async function agentsTestHooks(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_AGENTS_LIVE;
  if (raw === undefined || raw === '') return;
  let spec: LiveCheck;
  try {
    spec = JSON.parse(raw) as LiveCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_AGENTS_LIVE', { error });
    return;
  }
  const report: Record<string, unknown> = {};
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const controls = await sessions.controls({ providerId: spec.providerId, values: {} });
    const agent = await core.create({
      name: 'Live check',
      role: 'checks the agents engine',
      color: null,
      faceSeed: null,
      instructions: 'Answer in one short line.',
      providerId: spec.providerId,
      controls: cheapest(controls),
      browserMode: 'guided',
      tools: { browser: true, memory: true, routines: false, agents: false, apps: false },
      folders: [],
    });
    report.agent = { id: agent.id, controls: agent.controls };

    const turn = async (text: string, fresh: boolean): Promise<unknown> => {
      const main = core.get(agent.id)?.mainThreadId ?? null;
      const threadId =
        fresh || main === null
          ? (await core.newConversation(agent.id, null, true)).thread.id
          : main;
      let lastTool: { name: string; category: string } | null = null;
      const answered = new Set<string>();
      const off = sessions.subscribe(
        (event) => {
          if (event.type !== 'itemsChanged') return;
          for (const op of event.ops) {
            if (op.op === 'append') continue;
            const item = op.item;
            if (item.kind === 'tool')
              lastTool = { name: item.tool.name, category: item.tool.category };
            if (item.kind !== 'request' || item.request.state !== 'pending') continue;
            if (answered.has(item.request.id)) continue;
            answered.add(item.request.id);
            // The tool asks before the app's own tool servers too: allow those, nothing else.
            const own =
              lastTool !== null &&
              (lastTool.category === 'browser' ||
                /^mcp__(memory|person|browser)__/.test(lastTool.name) ||
                /^(memory|person|browser)\./.test(lastTool.name));
            const role = own ? 'allow' : 'deny';
            const choice = item.request.choices.find((c) => c.role === role);
            setTimeout(() => {
              try {
                sessions.answer({
                  threadId,
                  requestId: item.request.id,
                  answer: { choiceId: choice?.id ?? null, text: null, picks: {} },
                });
              } catch (error) {
                log.warn('agents live: answer failed', { error });
              }
            }, 50);
          }
        },
        { threadId },
      );
      const timer = setTimeout(() => {
        void sessions.interrupt({ threadId }).catch(() => undefined);
      }, LIVE_TURN_MS);
      let outcome: TurnOutcome;
      try {
        outcome = await sessions.sendAndWait({ threadId, text });
      } finally {
        clearTimeout(timer);
        off();
      }
      const { items } = sessions.items({ threadId, beforeSeq: null, limit: 200 });
      return {
        status: outcome.status,
        text: outcome.text,
        error: outcome.error,
        calls: items
          .filter((item): item is Extract<Item, { kind: 'tool' }> => item.kind === 'tool')
          .map((item) => ({ name: item.tool.name, status: item.tool.status })),
        notices: items
          .filter((item): item is Extract<Item, { kind: 'notice' }> => item.kind === 'notice')
          .map((item) => item.notice.text),
      };
    };

    report.remember = await turn(
      `Use your remember tool to keep this word: ${spec.word}. Then reply OK.`,
      false,
    );
    report.memories = core.memories.list(agent.id, null, 10, 0).memories.map((m) => m.text);
    report.recall = await turn(
      'Which word did you keep in memory? Reply with the word only.',
      true,
    );
    report.browser = await turn(
      `Open ${spec.pageUrl} in your browser and reply with the page title only.`,
      false,
    );
    report.status = core.status.get(agent.id);
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  }
  write();
}

/**
 * `COMPLOT_TEST_AGENTS_CLEAR` (a folder) lets the smoke test exercise how an
 * agent's browser profile is erased when the agent is deleted, through the
 * product's own path. It creates an agent (demo tool), grants its browser
 * profile to the test's protocol client (`<dir>/clear.json`, evaluate on),
 * then waits for `<dir>/remove` and deletes the agent with "clear its
 * browser", writing `<dir>/removed.json`. Main never forwards `COMPLOT_TEST_*`
 * to a packaged build.
 */
export async function clearProfileTestHook(
  core: AgentsCore,
  tools: ToolsService,
  log: Logger,
): Promise<void> {
  const dir = process.env.COMPLOT_TEST_AGENTS_CLEAR;
  if (dir === undefined || dir === '') return;
  const sessionKey = 'test:clear';
  try {
    const agent = await core.create({
      name: 'Clear check',
      role: '',
      color: null,
      faceSeed: null,
      instructions: '',
      providerId: 'demo',
      controls: {},
      browserMode: 'free',
      tools: null,
      folders: [],
    });
    const profile = `agent:${agent.id}`;
    const grant = await tools.grant({
      sessionKey,
      toolsets: ['browser'],
      label: 'Test clear',
      agentId: agent.id,
      options: { browser: { profile, mode: 'free', evaluate: true, uploadRoots: [] } },
    });
    const server = grant.servers[0];
    writeFileSync(
      join(dir, 'clear.json'),
      JSON.stringify({ url: server?.url, headers: server?.headers, agentId: agent.id, profile }),
    );
    const removeFile = join(dir, 'remove');
    for (let i = 0; i < 1200 && !existsSync(removeFile); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!existsSync(removeFile)) throw new Error('No remove signal');
    await core.remove(agent.id, 'keep', true);
    tools.revoke(sessionKey);
    writeFileSync(join(dir, 'removed.json'), JSON.stringify({ ok: true }));
  } catch (error) {
    log.error('clear profile test hook failed', { error });
    writeFileSync(
      join(dir, 'removed.json'),
      JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
  }
}
