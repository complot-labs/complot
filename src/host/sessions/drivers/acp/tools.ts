/**
 * Turning the agent's tool calls into the app's `ToolCall`: the agent's own
 * title and kind, a category for placement, and a bounded detail (command
 * and output, edit with its diff, read path, search query, fetched URL).
 * Updates to the same call merge into what is already known.
 */

import type { ToolCall, ToolCategory, ToolDetail } from '../../../../shared/sessions.ts';
import type { DriverMedia } from '../../driver.ts';
import { contentMedia } from '../../media/wire.ts';
import { lineDiff } from './diff.ts';
import { asString, isRecord, type ToolCallContent, type ToolCallFields } from './protocol.ts';

/** Output kept per tool call: the last part, so the end of a long log is visible. */
export const MAX_OUTPUT = 16 * 1024;
const MAX_INPUT = 4 * 1024;
const MAX_TITLE = 240;

const KIND_CATEGORY: Readonly<Record<string, ToolCategory>> = {
  execute: 'command',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  read: 'read',
  search: 'search',
  fetch: 'fetch',
  think: 'other',
  switch_mode: 'other',
  other: 'other',
};

/** Tool-specific refinements a driver may supply. */
export interface ToolHooks {
  /** The protocol kind, when the agent reports it somewhere other than `kind`. */
  kind?(fields: ToolCallFields): string | null;
  /** The tool's own name for the action, when the agent reports one beside the kind. */
  name?(fields: ToolCallFields, previous: string | null): string | null;
  /** A better category than the kind alone gives (todo lists, sub-agents, browser). */
  category?(fields: ToolCallFields, name: string): ToolCategory | null;
  /** The driver id of the call that started the sub-agent which made this call. */
  parent?(fields: ToolCallFields): string | null;
  /** The call's output, when the agent keeps it somewhere the protocol does not say. */
  output?(fields: ToolCallFields): string | null;
  /** True when the agent decided this call by its own settings, without asking the person. */
  decidedAlone?(toolCallId: string): boolean;
}

export function boundTail(text: string, max = MAX_OUTPUT): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(text.length - max), truncated: true };
}

function oneLine(text: string, max = MAX_TITLE): string {
  const first =
    text
      .replace(/\r/g, '')
      .split('\n')
      .find((line) => line.trim() !== '') ?? '';
  const trimmed = first.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function field(input: unknown, ...keys: string[]): unknown {
  if (!isRecord(input)) return undefined;
  for (const key of keys) {
    if (input[key] !== undefined && input[key] !== null) return input[key];
  }
  return undefined;
}

function commandOf(input: unknown): string | null {
  const value = field(input, 'command', 'cmd', 'commandLine', 'CommandLine');
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((part) => typeof part === 'string'))
    return value.join(' ');
  return null;
}

function pathOf(fields: ToolCallFields): string | null {
  const location = fields.locations?.[0]?.path;
  if (typeof location === 'string' && location !== '') return location;
  const value = field(
    fields.rawInput,
    'path',
    'file_path',
    'filePath',
    'file',
    'target_file',
    'AbsolutePath',
  );
  return typeof value === 'string' ? value : null;
}

/** Pictures and links to files the agent attached to the call; a file linked by an edit was made. */
export function toolContentMedia(
  content: readonly ToolCallContent[] | null | undefined,
  category: ToolCategory,
): DriverMedia[] {
  if (!content) return [];
  const blocks = content.flatMap((entry) => (entry.type === 'content' ? [entry.content] : []));
  return contentMedia(blocks, category === 'edit' ? 'made' : 'seen');
}

/** Text the agent attached to the call (its output), joined. */
export function contentText(content: readonly ToolCallContent[] | null | undefined): string {
  if (!content) return '';
  const parts: string[] = [];
  for (const entry of content) {
    if (entry.type !== 'content' || !isRecord(entry.content)) continue;
    const block = entry.content as Record<string, unknown>;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type === 'resource' && isRecord(block.resource)) {
      const text = asString(block.resource.text);
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

function rawOutputText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (!isRecord(raw)) return '';
  const pieces = ['output', 'stdout', 'formatted_output', 'result', 'content', 'text']
    .map((key) => raw[key])
    .filter((value): value is string => typeof value === 'string' && value !== '');
  const stderr = asString(raw.stderr);
  if (stderr) pieces.push(stderr);
  return pieces.join('\n');
}

function exitCodeOf(raw: unknown): number | null {
  const value = field(raw, 'exit_code', 'exitCode', 'code', 'status_code');
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  const metadata = field(raw, 'metadata');
  const nested = field(metadata, 'exit', 'exitCode', 'exit_code');
  return typeof nested === 'number' && Number.isInteger(nested) ? nested : null;
}

function jsonOf(value: unknown, max = MAX_INPUT): string {
  if (value === undefined || value === null) return '';
  let text: string;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function statusOf(status: unknown): ToolCall['status'] {
  if (status === 'completed') return 'done';
  if (status === 'failed') return 'failed';
  return 'running';
}

/** The merged state of one tool call across its updates. */
export interface ToolState {
  fields: ToolCallFields;
  call: ToolCall;
  /** Set once the person refused it; later updates keep it refused. */
  denied: boolean;
}

function mergeFields(previous: ToolCallFields | null, next: ToolCallFields): ToolCallFields {
  if (previous === null) return next;
  const merged: Record<string, unknown> = { ...previous };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined && value !== null) merged[key] = value;
  }
  // A diff stays with the call when a later update (a refusal, say) brings only text.
  const diffs = (previous.content ?? []).filter((entry) => entry.type === 'diff');
  if (next.content && diffs.length > 0 && !next.content.some((entry) => entry.type === 'diff')) {
    merged.content = [...diffs, ...next.content];
  }
  return merged as unknown as ToolCallFields;
}

function detailOf(
  fields: ToolCallFields,
  category: ToolCategory,
  title: string,
  hooks: ToolHooks,
): ToolDetail | null {
  const diff = fields.content?.find((entry) => entry.type === 'diff');
  if (diff && diff.type === 'diff') {
    const counted = lineDiff(diff.path, diff.oldText ?? null, diff.newText);
    return { type: 'edit', path: diff.path, ...counted };
  }
  const output =
    hooks.output?.(fields) ?? (contentText(fields.content) || rawOutputText(fields.rawOutput));
  switch (category) {
    case 'command': {
      const command = commandOf(fields.rawInput) ?? title;
      const bounded = boundTail(output);
      return {
        type: 'command',
        command,
        cwd:
          asString(field(fields.rawInput, 'cwd', 'workdir', 'Cwd')) ??
          asString(field(fields.rawOutput, 'current_dir', 'cwd')),
        output: bounded.text,
        truncated: bounded.truncated,
        exitCode: exitCodeOf(fields.rawOutput),
      };
    }
    case 'read': {
      const path = pathOf(fields);
      return path ? { type: 'read', path } : null;
    }
    case 'edit': {
      const path = pathOf(fields);
      return path ? { type: 'edit', path, added: 0, removed: 0, patch: null } : null;
    }
    case 'search': {
      const query = field(fields.rawInput, 'pattern', 'query', 'Query', 'regex', 'glob');
      return typeof query === 'string' ? { type: 'search', query, matches: null } : null;
    }
    case 'fetch': {
      const url = field(fields.rawInput, 'url', 'Url', 'uri');
      return typeof url === 'string' ? { type: 'fetch', url } : null;
    }
    default: {
      const input = jsonOf(fields.rawInput);
      if (input === '' && output === '') return null;
      return { type: 'generic', input, output: output === '' ? null : boundTail(output).text };
    }
  }
}

/** Builds the app's view of a tool call from its merged fields. */
export function toToolCall(
  fields: ToolCallFields,
  previous: ToolState | null,
  hooks: ToolHooks,
  now: number,
): ToolState {
  const merged = mergeFields(previous?.fields ?? null, fields);
  const kind = asString(merged.kind) ?? hooks.kind?.(merged) ?? 'other';
  const name = hooks.name?.(merged, previous?.call.name ?? null) ?? kind;
  const category = hooks.category?.(merged, name) ?? KIND_CATEGORY[kind] ?? 'other';
  const title = oneLine(asString(merged.title) ?? '') || pathOf(merged) || name;
  const denied = previous?.denied ?? false;
  const status: ToolCall['status'] = denied ? 'denied' : statusOf(merged.status);
  const startedAt = previous?.call.startedAt ?? now;
  const ended = status !== 'running';
  // A call the agent decided alone that did not go through was refused by the tool itself.
  const refusedAlone =
    (status === 'failed' || status === 'denied') &&
    hooks.decidedAlone?.(merged.toolCallId) === true;
  return {
    fields: merged,
    denied,
    call: {
      name,
      category,
      title,
      status,
      detail: detailOf(merged, category, title, hooks),
      startedAt,
      endedAt: ended ? (previous?.call.endedAt ?? now) : null,
      parentItemId: hooks.parent?.(merged) ?? previous?.call.parentItemId ?? null,
      ...(refusedAlone ? { deniedBy: 'tool' as const } : {}),
    },
  };
}

/** Marks a call as refused by the person; the refusal sticks through later updates. */
export function denyTool(state: ToolState, now: number): ToolState {
  return {
    ...state,
    denied: true,
    call: { ...state.call, status: 'denied', endedAt: state.call.endedAt ?? now },
  };
}
