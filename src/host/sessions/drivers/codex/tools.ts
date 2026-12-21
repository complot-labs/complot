/**
 * The tool's thread items as tool calls. Names are the tool's own item and
 * tool names; titles are one short line naming the target.
 */

import type { ToolCall, ToolCategory, ToolDetail } from '../../../../shared/sessions.ts';
import { isPageServer } from '../../../../shared/tools.ts';
import type { DriverMedia } from '../../driver.ts';
import { contentMedia, partMedia } from '../../media/wire.ts';
import type { CommandAction, FileUpdateChange, ThreadItem } from './protocol.ts';

export const OUTPUT_LIMIT = 64 * 1024;
export const PATCH_LIMIT = 256 * 1024;
const INPUT_LIMIT = 8 * 1024;
const TITLE_LIMIT = 200;

/** The last part of a growing output, bounded. */
export class OutputTail {
  private text = '';
  private dropped = false;

  append(delta: string): void {
    this.text += delta;
    if (this.text.length > OUTPUT_LIMIT * 2) this.trim();
  }

  set(full: string): void {
    this.text = full;
    this.dropped = false;
    this.trim();
  }

  get value(): string {
    this.trim();
    return this.text;
  }

  get truncated(): boolean {
    this.trim();
    return this.dropped;
  }

  private trim(): void {
    if (this.text.length <= OUTPUT_LIMIT) return;
    this.text = this.text.slice(this.text.length - OUTPUT_LIMIT);
    this.dropped = true;
  }
}

function oneLine(text: string): string {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const trimmed = first.trim();
  return trimmed.length > TITLE_LIMIT ? `${trimmed.slice(0, TITLE_LIMIT - 1)}…` : trimmed;
}

function bounded(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function json(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Added and removed lines of one change, and its patch, bounded at a line break. */
export function changeStats(change: FileUpdateChange): {
  added: number;
  removed: number;
  patch: string | null;
} {
  const diff = change.diff ?? '';
  const lines = diff.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const unified = lines.some((line) => line.startsWith('@@'));
  let added = 0;
  let removed = 0;
  if (unified) {
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
  } else if (change.kind.type === 'add') {
    added = lines.length;
  } else if (change.kind.type === 'delete') {
    removed = lines.length;
  }
  // A new or deleted file comes as its whole text: written as the hunk it is, so a diff draws it.
  const whole =
    unified || diff === ''
      ? null
      : change.kind.type === 'add'
        ? `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}\n`
        : change.kind.type === 'delete'
          ? `@@ -1,${lines.length} +0,0 @@\n${lines.map((line) => `-${line}`).join('\n')}\n`
          : null;
  let patch: string | null = whole ?? (diff === '' ? null : diff);
  if (patch !== null && patch.length > PATCH_LIMIT) {
    const cut = patch.lastIndexOf('\n', PATCH_LIMIT);
    patch = patch.slice(0, cut > 0 ? cut + 1 : PATCH_LIMIT);
  }
  return { added, removed, patch };
}

function commandCategory(actions: readonly CommandAction[]): {
  category: ToolCategory;
  title: string | null;
} {
  if (actions.length === 0) return { category: 'command', title: null };
  if (actions.every((action) => action.type === 'read')) {
    const paths = actions.map((action) => (action.type === 'read' ? action.name : ''));
    return { category: 'read', title: paths.join(', ') };
  }
  if (actions.every((action) => action.type === 'search' || action.type === 'listFiles')) {
    const first = actions[0];
    const title =
      first?.type === 'search'
        ? (first.query ?? first.path)
        : first?.type === 'listFiles'
          ? first.path
          : null;
    return { category: 'search', title: title ?? null };
  }
  return { category: 'command', title: parsedCommand(actions) };
}

/**
 * The one command the tool parsed out of its shell wrapper, as its own interface shows it.
 * The wrapper quotes the shell's path with every backslash doubled (recorded on Windows);
 * the whole command stays in the detail. `null` for none or several.
 */
export function parsedCommand(actions: readonly CommandAction[] | null | undefined): string | null {
  const [only] = actions ?? [];
  if (actions?.length !== 1 || only === undefined) return null;
  const command = only.command.trim();
  return command === '' ? null : command;
}

export interface ItemTimes {
  readonly startedAt: number;
  readonly endedAt: number | null;
}

export interface ToolEvent {
  readonly id: string;
  readonly tool: ToolCall;
  /** Pictures the call returned (a tool server's screenshot). */
  readonly media?: readonly DriverMedia[];
}

function status(wire: string, done: boolean): ToolCall['status'] {
  switch (wire) {
    case 'completed':
      return 'done';
    case 'failed':
      return 'failed';
    case 'declined':
      return 'denied';
    case 'interrupted':
      return 'failed';
    default:
      return done ? 'done' : 'running';
  }
}

function call(
  name: string,
  category: ToolCategory,
  title: string,
  wireStatus: string,
  detail: ToolDetail | null,
  times: ItemTimes,
): ToolCall {
  const done = times.endedAt !== null;
  return {
    name,
    category,
    title: oneLine(title),
    status: status(wireStatus, done),
    detail,
    startedAt: times.startedAt,
    endedAt: times.endedAt,
    parentItemId: null,
  };
}

/** The id of one file inside a file-change item (an item can change several files). */
export function fileToolId(itemId: string, path: string): string {
  return `${itemId}:${path}`;
}

/**
 * The tool calls one item stands for; empty for items that are not tool calls
 * (messages, reasoning) or that the driver does not show.
 */
export function toolsFromItem(
  item: ThreadItem,
  times: ItemTimes,
  output: OutputTail | null,
): ToolEvent[] {
  switch (item.type) {
    case 'commandExecution': {
      const { category, title } = commandCategory(item.commandActions ?? []);
      const tail = output ?? new OutputTail();
      if (!output && item.aggregatedOutput) tail.set(item.aggregatedOutput);
      const detail: ToolDetail = {
        type: 'command',
        command: item.command,
        cwd: item.cwd ?? null,
        output: tail.value,
        truncated: tail.truncated,
        exitCode: item.exitCode ?? null,
      };
      return [
        {
          id: item.id,
          tool: call(
            'commandExecution',
            category,
            title ?? item.command,
            item.status,
            detail,
            times,
          ),
        },
      ];
    }
    case 'fileChange':
      return (item.changes ?? []).map((change) => {
        const { added, removed, patch } = changeStats(change);
        const path = change.kind.move_path ?? change.path;
        return {
          id: fileToolId(item.id, change.path),
          tool: call(
            'fileChange',
            'edit',
            path,
            item.status,
            { type: 'edit', path, added, removed, patch },
            times,
          ),
        };
      });
    case 'mcpToolCall': {
      const media = contentMedia(item.result?.content);
      const output = item.error
        ? item.error.message
        : item.result
          ? item.result.content
              .filter((part) => partMedia(part) === null)
              .map((part) =>
                typeof part === 'object' && part !== null && 'text' in part
                  ? String((part as { text: unknown }).text)
                  : json(part),
              )
              .join('\n')
          : null;
      const category: ToolCategory = isPageServer(item.server) ? 'browser' : 'other';
      return [
        {
          id: item.id,
          tool: call(
            item.tool,
            category,
            `${item.server}/${item.tool}`,
            item.status,
            {
              type: 'generic',
              input: bounded(json(item.arguments), INPUT_LIMIT),
              output: output === null ? null : bounded(output, OUTPUT_LIMIT),
            },
            times,
          ),
          ...(media.length > 0 ? { media } : {}),
        },
      ];
    }
    case 'dynamicToolCall':
      return [
        {
          id: item.id,
          tool: call(
            item.tool,
            'other',
            item.tool,
            item.status,
            { type: 'generic', input: bounded(json(item.arguments), INPUT_LIMIT), output: null },
            times,
          ),
        },
      ];
    case 'collabAgentToolCall':
      return [
        {
          id: item.id,
          tool: call(
            item.tool,
            // Only the call that starts a sub-agent stands for one; waiting for it is another step.
            item.tool === 'spawnAgent' ? 'agent' : 'other',
            item.prompt ? item.prompt : item.tool,
            item.status,
            item.prompt
              ? { type: 'generic', input: bounded(item.prompt, INPUT_LIMIT), output: null }
              : null,
            times,
          ),
        },
      ];
    case 'webSearch': {
      const action = item.action;
      if (action?.type === 'openPage' || action?.type === 'findInPage') {
        const url = action.url ?? item.query;
        return [
          {
            id: item.id,
            tool: call('webSearch', 'fetch', url, 'inProgress', { type: 'fetch', url }, times),
          },
        ];
      }
      const query = action?.query ?? item.query;
      return [
        {
          id: item.id,
          tool: call(
            'webSearch',
            'search',
            query,
            'inProgress',
            { type: 'search', query, matches: null },
            times,
          ),
        },
      ];
    }
    case 'imageView':
      return [
        {
          id: item.id,
          tool: call(
            'imageView',
            'read',
            item.path,
            'inProgress',
            { type: 'read', path: item.path },
            times,
          ),
        },
      ];
    default:
      return [];
  }
}

/** Reads the tool's loosely typed item into the driver's shape; `null` when it is not an item. */
export function readItem(raw: unknown): ThreadItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const type = record.type;
  const id = record.id;
  if (typeof type !== 'string' || typeof id !== 'string') return null;
  switch (type) {
    case 'userMessage':
    case 'agentMessage':
    case 'reasoning':
    case 'plan':
    case 'commandExecution':
    case 'fileChange':
    case 'mcpToolCall':
    case 'dynamicToolCall':
    case 'collabAgentToolCall':
    case 'webSearch':
    case 'imageView':
    case 'contextCompaction':
    case 'sleep':
      return raw as ThreadItem;
    default:
      return { type: 'other', id, wireType: type };
  }
}
