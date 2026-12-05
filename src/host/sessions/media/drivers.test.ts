import { describe, expect, it } from 'vitest';
import type { DriverEvent } from '../driver';
import { TurnStream } from '../drivers/acp/turn';
import { ClaudeLimits } from '../drivers/claude/limits';
import { ClaudeMapper } from '../drivers/claude/mapper';
import { claudeStrings } from '../drivers/claude/strings';
import type { ThreadItem } from '../drivers/codex/protocol';
import { toolsFromItem } from '../drivers/codex/tools';
import { contentMedia, fileUriPath, partMedia } from './wire';

/**
 * Each driver's mapping of pictures, fed the shapes the tools send. No recorded
 * session of these tools holds a picture yet, so the shapes are the wire
 * formats themselves: a stream-json tool result with an image block, a
 * tool-server result as the app-server reports it, an ACP tool call content.
 */

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==';

function toolEvents(events: readonly DriverEvent[]) {
  return events.filter((e): e is Extract<DriverEvent, { type: 'tool' }> => e.type === 'tool');
}

describe('picture shapes', () => {
  it('reads both inline shapes and a file link, and nothing else', () => {
    expect(partMedia({ type: 'image', data: PNG, mimeType: 'image/png' })).toEqual({
      type: 'inline',
      mime: 'image/png',
      data: PNG,
    });
    expect(
      partMedia({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PNG } }),
    ).toEqual({ type: 'inline', mime: 'image/jpeg', data: PNG });
    expect(
      partMedia({ type: 'image', source: { type: 'url', url: 'https://x.test/a.png' } }),
    ).toBeNull();
    expect(
      partMedia({ type: 'resource_link', uri: 'file:///C:/work/out/a.png', name: 'a.png' }),
    ).toEqual({ type: 'path', path: 'C:\\work\\out\\a.png', origin: 'seen' });
    expect(
      partMedia({ type: 'resource_link', uri: 'file:///C:/work/a.ts', name: 'a.ts' }),
    ).toBeNull();
    expect(
      partMedia({ type: 'resource_link', uri: 'https://x.test/a.png', name: 'a.png' }),
    ).toBeNull();
    expect(partMedia({ type: 'text', text: 'hello' })).toBeNull();
    expect(contentMedia('a string result')).toEqual([]);
    expect(fileUriPath('file:///C:/my%20pictures/a.png')).toBe('C:\\my pictures\\a.png');
  });
});

describe('claude: a tool result with a picture', () => {
  it('reports the picture as media and keeps its bytes out of the output', () => {
    const mapper = new ClaudeMapper({
      cwd: 'C:/work',
      limits: new ClaudeLimits(),
      strings: () => claudeStrings.en,
      modeName: (mode) => mode,
      now: () => 1000,
    });
    const events = [
      {
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            {
              type: 'tool_use',
              id: 'shot',
              name: 'mcp__complot-browser__screenshot',
              input: {},
            },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'shot',
              content: [
                { type: 'text', text: 'Screenshot of the page' },
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
              ],
            },
          ],
        },
      },
    ].flatMap((message) => mapper.map(message));
    const done = toolEvents(events).at(-1);
    expect(done?.tool.status).toBe('done');
    expect(done?.media).toEqual([{ type: 'inline', mime: 'image/png', data: PNG }]);
    expect(JSON.stringify(done?.tool)).not.toContain(PNG);
  });
});

describe('codex: a tool server returned a picture', () => {
  it('reports it as media, and the output no longer spells its bytes', () => {
    const item = {
      type: 'mcpToolCall',
      id: 'call-1',
      server: 'complot-browser',
      tool: 'screenshot',
      status: 'completed',
      arguments: {},
      result: {
        content: [
          { type: 'text', text: 'Screenshot of the page' },
          { type: 'image', data: PNG, mimeType: 'image/png' },
        ],
      },
      error: null,
    } as unknown as ThreadItem;
    const [event] = toolsFromItem(item, { startedAt: 1, endedAt: 2 }, null);
    expect(event?.media).toEqual([{ type: 'inline', mime: 'image/png', data: PNG }]);
    expect(event?.tool.category).toBe('browser');
    expect(JSON.stringify(event?.tool)).not.toContain(PNG);
  });

  it('names the picture a view call looked at', () => {
    const item = { type: 'imageView', id: 'v1', path: 'C:\\work\\shot.png' } as ThreadItem;
    const [event] = toolsFromItem(item, { startedAt: 1, endedAt: 2 }, null);
    // The engine finds the file from the read detail; the driver adds nothing.
    expect(event?.tool.detail).toEqual({ type: 'read', path: 'C:\\work\\shot.png' });
  });
});

describe('acp: pictures and file links in a tool call', () => {
  it('reports an image block as media and a linked file an edit wrote as made', () => {
    const events: DriverEvent[] = [];
    const stream = new TurnStream(
      't',
      (event) => events.push(event),
      {},
      () => 1,
    );
    stream.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c1',
      title: 'Screenshot',
      kind: 'fetch',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: PNG } }],
    } as never);
    stream.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'c2',
      title: 'Write chart.png',
      kind: 'edit',
      status: 'completed',
      content: [
        {
          type: 'content',
          content: { type: 'resource_link', uri: 'file:///C:/work/chart.png', name: 'chart.png' },
        },
      ],
    } as never);
    const tools = toolEvents(events);
    expect(tools.find((e) => e.id === 'c1')?.media).toEqual([
      { type: 'inline', mime: 'image/png', data: PNG },
    ]);
    expect(tools.find((e) => e.id === 'c2')?.media).toEqual([
      { type: 'path', path: 'C:\\work\\chart.png', origin: 'made' },
    ]);
  });
});
