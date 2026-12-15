/**
 * Antigravity's tool steps as tool calls. A step carries the tool's own name
 * (`run_command`, `read_file`), its parameters with the tool's own keys
 * (`CommandLine`, `Path`), a state (`ACTIVE`, `DONE`, `ERROR`), a short
 * output and, on `ERROR`, the tool's message.
 */

import type { ToolCall, ToolCategory, ToolDetail } from '../../../../shared/sessions.ts';
import { isRecord } from '../acp/protocol.ts';
import { boundTail, MAX_OUTPUT } from '../acp/tools.ts';

const COMMAND = new Set(['run_command', 'command_status', 'send_command_input']);
const EDIT = new Set([
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'sed_file',
  'notebook_edit',
]);
const READ = new Set(['read_file', 'view_file', 'list_dir', 'read_resource']);
const SEARCH = new Set(['grep_search', 'find_by_name', 'search_web', 'search_marketplace']);
const FETCH = new Set(['read_url_content']);
/** Calls that start a sub-agent. Defining one or managing them is another kind of step. */
const AGENT = new Set(['browser_subagent', 'invoke_subagent']);

export function categoryOf(name: string): ToolCategory {
  if (COMMAND.has(name)) return 'command';
  if (EDIT.has(name)) return 'edit';
  if (READ.has(name)) return 'read';
  if (SEARCH.has(name)) return 'search';
  if (FETCH.has(name)) return 'fetch';
  if (AGENT.has(name)) return 'agent';
  if (name.includes('browser')) return 'browser';
  return 'other';
}

/** `run_command` as the refusal list names it: `RunCommand`. */
export function displayName(name: string): string {
  return name
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function firstString(
  parameters: Record<string, unknown>,
  keys: readonly string[],
  pattern: RegExp,
): string | null {
  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  for (const [key, value] of Object.entries(parameters)) {
    if (pattern.test(key) && typeof value === 'string' && value !== '') return value;
  }
  return null;
}

export interface StepState {
  readonly call: ToolCall;
  /** Whether the step produced any output (a refused step produces none). */
  readonly hadOutput: boolean;
}

/** The call for one step update, merged over what the step said before. */
export function toolFromStep(
  step: Record<string, unknown>,
  previous: StepState | null,
  now: number,
): StepState {
  const info = isRecord(step.tool_info) ? step.tool_info : {};
  const name =
    (typeof step.tool_name === 'string' && step.tool_name) ||
    (typeof info.name === 'string' && info.name) ||
    previous?.call.name ||
    'tool';
  const parameters = isRecord(info.parameters) ? info.parameters : {};
  const state = typeof step.state === 'string' ? step.state : '';
  const error =
    isRecord(info.error) && typeof info.error.message === 'string' ? info.error.message : null;
  const rawOutput = typeof info.output === 'string' ? info.output : '';
  const output = error ?? rawOutput;
  const status: ToolCall['status'] =
    state === 'DONE'
      ? 'done'
      : state === 'ERROR' || state === 'CANCELED' || state === 'CANCELLED'
        ? 'failed'
        : 'running';
  const category = categoryOf(name);
  let detail: ToolDetail;
  let title = name;
  if (category === 'command') {
    const command = firstString(parameters, ['CommandLine', 'Command'], /command/i) ?? '';
    const bounded = boundTail(output);
    detail = {
      type: 'command',
      command,
      cwd: firstString(parameters, ['Cwd'], /^cwd$/i),
      output: bounded.text,
      truncated: bounded.truncated,
      exitCode: null,
    };
    title = command || name;
  } else if (category === 'edit' || category === 'read') {
    const path = firstString(
      parameters,
      ['TargetFile', 'Path', 'AbsolutePath', 'DirectoryPath'],
      /path|file|dir/i,
    );
    if (path && category === 'edit') {
      detail = { type: 'edit', path, added: 0, removed: 0, patch: null };
    } else if (path) {
      detail = { type: 'read', path };
    } else {
      detail = generic(parameters, output);
    }
    title = path ?? name;
  } else if (category === 'search') {
    const query = firstString(
      parameters,
      ['Query', 'Pattern', 'SearchPattern'],
      /query|pattern|search/i,
    );
    detail = query ? { type: 'search', query, matches: null } : generic(parameters, output);
    title = query ?? name;
  } else if (category === 'fetch') {
    const url = firstString(parameters, ['Url', 'URL'], /url/i);
    detail = url ? { type: 'fetch', url } : generic(parameters, output);
    title = url ?? name;
  } else {
    detail = generic(parameters, output);
  }
  const ended = status === 'running' ? null : (previous?.call.endedAt ?? now);
  return {
    call: {
      name,
      category,
      title,
      status,
      detail,
      startedAt: previous?.call.startedAt ?? now,
      endedAt: ended,
      parentItemId: null,
    },
    hadOutput: (previous?.hadOutput ?? false) || rawOutput !== '',
  };
}

function generic(parameters: Record<string, unknown>, output: string): ToolDetail {
  const input = JSON.stringify(parameters);
  return {
    type: 'generic',
    input: input.length > MAX_OUTPUT ? `${input.slice(0, MAX_OUTPUT)}…` : input,
    output: output === '' ? null : boundTail(output).text,
  };
}
