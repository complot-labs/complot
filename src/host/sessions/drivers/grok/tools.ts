/**
 * What Grok adds to its tool calls beyond the protocol, as seen on the wire:
 * `_meta["x.ai/tool"]` carries its own tool name and kind on the first
 * report (the protocol `kind` comes only with later updates), and a shell
 * call keeps its output in `rawOutput` while `content` holds the call's
 * description.
 */

import { isRecord, type ToolCallFields } from '../acp/protocol.ts';
import type { ToolHooks } from '../acp/tools.ts';

function meta(fields: ToolCallFields): Record<string, unknown> {
  return isRecord(fields._meta) ? fields._meta : {};
}

function tool(fields: ToolCallFields): Record<string, unknown> {
  const value = meta(fields)['x.ai/tool'];
  return isRecord(value) ? value : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function chunkText(chunk: unknown): string {
  if (typeof chunk === 'string') return chunk;
  if (!isRecord(chunk)) return '';
  for (const key of ['text', 'data', 'content', 'line']) {
    if (typeof chunk[key] === 'string') return chunk[key];
  }
  return '';
}

export const grokToolHooks: ToolHooks = {
  kind: (fields) => text(tool(fields).kind),
  name: (fields) => text(tool(fields).name),
  category: (_fields, name) => {
    if (name === 'todo_write') return 'todo';
    if (name === 'spawn_subagent') return 'agent';
    return null;
  },
  parent: (fields) => {
    const m = meta(fields);
    return text(m.parentToolCallId) ?? text(m.parent_tool_call_id) ?? null;
  },
  output: (fields) => {
    const raw = fields.rawOutput;
    // Before it runs, a shell call's content is its description, not output;
    // a call Grok refused carries the refusal there instead.
    const execute = (fields.kind ?? tool(fields).kind) === 'execute';
    if (!isRecord(raw)) return execute && fields.status !== 'failed' ? '' : null;
    if (raw.type !== 'Bash') return null;
    if (Array.isArray(raw.output)) {
      const joined = raw.output.map(chunkText).join('');
      if (joined !== '') return joined;
    }
    return typeof raw.output === 'string' ? raw.output : '';
  },
};
