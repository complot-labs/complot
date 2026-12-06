import { afterEach, describe, expect, it } from 'vitest';
import type { DriverEvent, SessionOptions } from '../sessions/driver';
import { createDemoDriver } from '../sessions/drivers/demo';
import { callSteps } from '../sessions/drivers/demo/script';
import { silent } from '../sessions/engine/testing';
import { testHub } from '../tools/testing';
import { ToolError } from '../tools/types';

/** The demo tool's `call` lines: real calls to the tool hub over HTTP, as a coding tool makes them. */

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

describe('demo tool calls', () => {
  it('reads call lines with their arguments and an optional time limit', () => {
    expect(
      callSteps('hello\ncall memory.remember {"text":"kiwi"}\n  call person.ask {} within 50'),
    ).toEqual([
      {
        type: 'call',
        id: 'call-1',
        server: 'memory',
        tool: 'remember',
        args: { text: 'kiwi' },
        withinMs: null,
      },
      { type: 'call', id: 'call-2', server: 'person', tool: 'ask', args: {}, withinMs: 50 },
    ]);
    expect(callSteps('please call me later')).toEqual([]);
  });

  it('calls a granted tool through the hub and gives up on a slow call like a tool would', async () => {
    const { hub, stop } = testHub();
    cleanup.push(stop);
    let aborted = false;
    hub.register({
      id: 'echo',
      parseOptions: () => null,
      tools: [
        {
          name: 'say',
          description: 'Says it back.',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
          run: async (input) => `heard ${String(input.text)}`,
        },
        {
          name: 'hang',
          description: 'Never answers.',
          inputSchema: { type: 'object', properties: {} },
          run: (_input, context) =>
            new Promise((_resolve, reject) => {
              context.signal.addEventListener('abort', () => {
                aborted = true;
                reject(new ToolError('gone'));
              });
            }),
        },
      ],
    });
    const grant = await hub.grant({ sessionKey: 'test:demo', toolsets: ['echo'], label: 'Demo' });
    const driver = createDemoDriver(
      { cacheDir: '', log: silent, executableOverride: null },
      { delayMs: 0 },
    );
    cleanup.push(() => driver.dispose());
    const events: DriverEvent[] = [];
    let ended: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const options: SessionOptions = {
      cwd: '.',
      env: {},
      controls: {},
      resume: null,
      instructions: null,
      toolServers: grant.servers,
      additionalDirectories: [],
      onEvent: (event) => {
        events.push(event);
        if (event.type === 'turnEnded') ended();
      },
      onRequest: () => Promise.reject(new Error('no requests here')),
    };
    const session = await driver.open(options);
    await session.send({
      text: 'call complot-echo.say {"text":"kiwi"}\ncall complot-echo.hang {} within 100',
      attachments: [],
    });
    await done;
    const texts = events
      .filter((e): e is Extract<DriverEvent, { type: 'textDone' }> => e.type === 'textDone')
      .map((e) => e.text);
    // The tool's result stays in its card; the agent says something of its own.
    const outputs = events.flatMap((e) => {
      const detail = e.type === 'tool' && e.tool.status !== 'running' ? e.tool.detail : null;
      return e.type === 'tool' && detail?.type === 'generic'
        ? [`${e.tool.name}: ${detail.output}`]
        : [];
    });
    expect(outputs).toEqual([
      'complot-echo.say: heard kiwi',
      'complot-echo.hang: The call timed out after 100 ms.',
    ]);
    expect(texts).toEqual(['Done.', 'That did not work. I will try another way.']);
    await expect.poll(() => aborted).toBe(true);
  });
});
