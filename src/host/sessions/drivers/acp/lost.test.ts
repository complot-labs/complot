import { describe, expect, it } from 'vitest';
import { saysSessionLost } from '../../engine/lost.ts';
import type { LineTransport } from './jsonrpc.ts';
import type { ToolProcess } from './process.ts';
import { AcpSession } from './session.ts';
import { acpWords } from './strings.ts';

const LOST = 'ses_d85c58600ffelwNyKuRNoIbdXx';

/**
 * An agent that answers `initialize`, then refuses `session/resume` the way OpenCode 2.5.1
 * did in a scratch home (2026-12-15) for a conversation its conversion never carried.
 */
function losingAgent(): { process: ToolProcess; methods: string[] } {
  const listeners: ((line: string) => void)[] = [];
  const methods: string[] = [];
  const reply = (message: object) =>
    setTimeout(() => {
      for (const listener of listeners) listener(JSON.stringify({ jsonrpc: '2.0', ...message }));
    }, 0);
  const transport: LineTransport = {
    write: (line) => {
      const message = JSON.parse(line) as { id?: number; method?: string };
      if (message.method === undefined || message.id === undefined) return;
      methods.push(message.method);
      if (message.method === 'initialize') {
        reply({
          id: message.id,
          result: {
            protocolVersion: 1,
            agentInfo: { name: 'OpenCode', version: '2.5.1' },
            agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
          },
        });
      } else {
        reply({
          id: message.id,
          error: {
            code: -32602,
            message: `Invalid params: session not found: ${LOST}`,
            data: { sessionId: LOST },
          },
        });
      }
    },
    onLine: (listener) => listeners.push(listener),
    onClose: () => undefined,
    end: () => undefined,
  };
  const process: ToolProcess = {
    pid: null,
    transport,
    stderrTail: () => '',
    stop: async () => undefined,
    kill: async () => undefined,
  };
  return { process, methods };
}

describe('a resume the agent cannot find', () => {
  it('fails to open in words the engine reads as a lost conversation', async () => {
    const agent = losingAgent();
    const opening = AcpSession.open({
      launch: { path: 'opencode', args: ['acp'], cwd: '.', env: {} },
      start: () => agent.process,
      hooks: { configIds: {} },
      words: () => acpWords('OpenCode', 'en'),
      session: {
        cwd: '.',
        env: {},
        controls: {},
        resume: LOST,
        instructions: null,
        toolServers: [],
        additionalDirectories: [],
        onEvent: () => undefined,
        onRequest: async () => ({ choiceId: 'deny', text: null, picks: {} }),
      },
      clientVersion: '0.0.0',
      graceMs: 0,
      log: { debug: () => undefined, warn: () => undefined },
    });
    const error = await opening.then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(agent.methods).toEqual(['initialize', 'session/resume']);
    expect(error).toBeInstanceOf(Error);
    const text = (error as Error).message;
    expect(text).toBe(`OpenCode could not start: Invalid params: session not found: ${LOST}`);
    expect(saysSessionLost(text, LOST)).toBe(true);
  });
});
