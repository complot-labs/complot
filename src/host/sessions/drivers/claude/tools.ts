import type { PlanStep, ToolCategory, ToolDetail } from '../../../../shared/sessions';
import { isPageServer } from '../../../../shared/tools';
import { lineDiff } from '../acp/diff';

/**
 * How Claude Code's tools show up in a thread: category, a one-line target
 * and a detail. Names stay exactly as the tool reports them.
 */

type Input = Readonly<Record<string, unknown>>;

const COMMAND = new Set(['Bash', 'PowerShell']);
const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ = new Set(['Read', 'LS']);
const SEARCH = new Set(['Grep', 'Glob', 'WebSearch', 'ToolSearch']);
const AGENT = new Set(['Agent', 'Task']);

/** Tools that reach the person as a request, a plan or nothing at all, never as a tool row. */
export const NOT_A_ROW = new Set(['TodoWrite', 'AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']);

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function oneLine(value: string, max = 200): string {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * A plan offered to the person, in words: the plan's own first heading names
 * it (and is not drawn again above the plan), else `word`. The call that
 * offers it (`ExitPlanMode`) is the tool's identifier and never its name.
 */
export function planRequest(
  plan: string | null,
  word: string,
): { readonly title: string; readonly body: string | null } {
  if (plan === null || plan.trim() === '') return { title: word, body: null };
  const heading = /^\s*#{1,6}[ \t]+(.+?)[ \t#]*(?:\r?\n|$)/.exec(plan);
  const title = heading?.[1] === undefined ? '' : oneLine(heading[1], 120);
  if (heading === null || title === '') return { title: word, body: plan.trim() };
  const body = plan.slice(heading[0].length).trim();
  return { title, body: body === '' ? null : body };
}

function lineCount(value: string | null): number {
  if (value === null || value === '') return 0;
  return value.split('\n').length;
}

export function categoryOf(name: string): ToolCategory {
  if (COMMAND.has(name)) return 'command';
  if (EDIT.has(name)) return 'edit';
  if (READ.has(name)) return 'read';
  if (SEARCH.has(name)) return 'search';
  if (name === 'WebFetch') return 'fetch';
  if (AGENT.has(name)) return 'agent';
  if (name === 'TodoWrite') return 'todo';
  if (name.startsWith('mcp__')) {
    const server = name.split('__')[1] ?? '';
    if (/browser|chrome/i.test(server) || isPageServer(server)) return 'browser';
  }
  return 'other';
}

function pathOf(input: Input): string | null {
  return text(input.file_path) ?? text(input.notebook_path) ?? text(input.path);
}

/** A short title naming the target: a command, a path, a pattern, a URL. */
export function titleOf(name: string, input: Input): string {
  const category = categoryOf(name);
  switch (category) {
    case 'command':
      return oneLine(text(input.command) ?? name);
    case 'edit':
    case 'read':
      return oneLine(pathOf(input) ?? name);
    case 'search':
      return oneLine(text(input.pattern) ?? text(input.query) ?? name);
    case 'fetch':
      return oneLine(text(input.url) ?? name);
    case 'agent':
      return oneLine(text(input.description) ?? text(input.prompt) ?? name);
    default: {
      const first = Object.values(input).find((value) => typeof value === 'string');
      return oneLine(typeof first === 'string' ? first : name);
    }
  }
}

/** The detail known when the call starts (before any result). */
export function detailOf(name: string, input: Input, cwd: string | null): ToolDetail | null {
  switch (categoryOf(name)) {
    case 'command':
      return {
        type: 'command',
        command: text(input.command) ?? '',
        cwd,
        output: '',
        truncated: false,
        exitCode: null,
      };
    case 'edit': {
      const path = pathOf(input) ?? '';
      if (name === 'Write') {
        return {
          type: 'edit',
          path,
          added: lineCount(text(input.content)),
          removed: 0,
          patch: null,
        };
      }
      if (name === 'MultiEdit' && Array.isArray(input.edits)) {
        let added = 0;
        let removed = 0;
        for (const edit of input.edits as Input[]) {
          added += lineCount(text(edit.new_string));
          removed += lineCount(text(edit.old_string));
        }
        return { type: 'edit', path, added, removed, patch: null };
      }
      const oldText = text(input.old_string);
      const newText = text(input.new_string) ?? text(input.new_source);
      return {
        type: 'edit',
        path,
        added: lineCount(newText),
        removed: lineCount(oldText),
        patch: null,
      };
    }
    case 'read':
      return { type: 'read', path: pathOf(input) ?? '' };
    case 'search':
      return {
        type: 'search',
        query: text(input.pattern) ?? text(input.query) ?? '',
        matches: null,
      };
    case 'fetch':
      return { type: 'fetch', url: text(input.url) ?? '' };
    default:
      return { type: 'generic', input: safeJson(input), output: null };
  }
}

/**
 * What the person is asked about, which has not happened yet: with what an edit takes away and what
 * it puts there, as the call has them. The place in the file is not in the call, so a piece of one
 * has no line numbers (`-0,3 +0,4`).
 */
export function askedOf(
  name: string,
  input: Input,
  cwd: string | null,
  everywhere: string,
): ToolDetail | null {
  const detail = detailOf(name, input, cwd);
  if (detail?.type !== 'edit') return detail;
  const { path } = detail;
  if (name === 'Write') return { ...detail, patch: whole(path, text(input.content)) };
  const edits: readonly Input[] = Array.isArray(input.edits) ? (input.edits as Input[]) : [input];
  const parts: string[] = [];
  for (const edit of edits) {
    const patch = lineDiff(
      path,
      text(edit.old_string) ?? '',
      text(edit.new_string) ?? text(edit.new_source) ?? '',
    ).patch;
    // One that cannot be drawn is never left out in silence: then none of it is.
    if (patch === null) return detail;
    const note = edit.replace_all === true ? ` ${everywhere}` : '';
    for (const line of patch.split('\n').slice(2)) {
      parts.push(line.replace(/^@@ -\d+(,\d+) \+\d+(,\d+) @@/, `@@ -0$1 +0$2 @@${note}`));
    }
  }
  if (parts.length === 0) return detail;
  return { ...detail, patch: [`--- a/${path}`, `+++ b/${path}`, ...parts].join('\n') };
}

const whole = (path: string, content: string | null): string | null =>
  content === null ? null : lineDiff(path, null, content).patch;

interface Hunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly string[];
}

function isHunks(value: unknown): value is Hunk[] {
  return (
    Array.isArray(value) &&
    value.every(
      (hunk) =>
        typeof hunk === 'object' &&
        hunk !== null &&
        Array.isArray((hunk as { lines?: unknown }).lines),
    )
  );
}

/** A unified diff from the tool's structured patch. */
export function patchFrom(path: string, hunks: readonly Hunk[]): string {
  const out = [`--- a/${path}`, `+++ b/${path}`];
  for (const hunk of hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    out.push(...hunk.lines);
  }
  return `${out.join('\n')}\n`;
}

/** The text of a tool result block. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) =>
      typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text'
        ? String((block as { text?: unknown }).text ?? '')
        : '',
    )
    .filter((part) => part !== '')
    .join('\n');
}

/** The detail once the call finished, from the result and the tool's structured output. */
export function finishedDetail(
  started: ToolDetail | null,
  output: string,
  structured: unknown,
  failed: boolean,
): ToolDetail | null {
  const data =
    typeof structured === 'object' && structured !== null
      ? (structured as Record<string, unknown>)
      : null;
  if (started === null) return null;
  switch (started.type) {
    case 'command': {
      const stdout = text(data?.stdout);
      const stderr = text(data?.stderr);
      const combined =
        stdout !== null || stderr !== null
          ? [stdout ?? '', stderr ?? ''].filter((part) => part !== '').join('\n')
          : output;
      const exitCode = failed ? exitCodeIn(output) : 0;
      return { ...started, output: combined, exitCode };
    }
    case 'edit': {
      if (failed || data === null) return started;
      const hunks = data.structuredPatch;
      if (!isHunks(hunks) || hunks.length === 0) {
        const created = data.type === 'create' ? lineCount(text(data.content)) : null;
        return created === null ? started : { ...started, added: created, removed: 0 };
      }
      let added = 0;
      let removed = 0;
      for (const hunk of hunks) {
        for (const line of hunk.lines) {
          if (line.startsWith('+')) added++;
          else if (line.startsWith('-')) removed++;
        }
      }
      return { ...started, added, removed, patch: patchFrom(started.path, hunks) };
    }
    case 'search': {
      const matches =
        typeof data?.numFiles === 'number'
          ? data.numFiles
          : typeof data?.numMatches === 'number'
            ? data.numMatches
            : null;
      return { ...started, matches };
    }
    case 'generic':
      return { ...started, output };
    default:
      return started;
  }
}

function exitCodeIn(output: string): number | null {
  const match = /exit code (-?\d+)/i.exec(output);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** The tool's to-do list as plan steps. */
export function planOf(input: Input): PlanStep[] | null {
  if (!Array.isArray(input.todos)) return null;
  const steps: PlanStep[] = [];
  for (const todo of input.todos as Input[]) {
    const content = text(todo.content);
    if (content === null) continue;
    const status =
      todo.status === 'completed' ? 'done' : todo.status === 'in_progress' ? 'active' : 'pending';
    steps.push({ text: content, status });
  }
  return steps;
}

export function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return '';
  }
}
