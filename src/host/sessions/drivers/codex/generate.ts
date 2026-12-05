/**
 * One-shot writing (thread titles, branch names, commit messages, pull
 * requests) through `codex exec`: ephemeral, read-only, no user
 * configuration (so no tool servers and no hooks), no web search, with an
 * output schema so the answer is plain JSON.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  GeneratePurpose,
  GenerateRequest,
  GenerateResult,
} from '../../../../shared/sessions.ts';
import type { Executable } from './executable.ts';
import { killTree } from './process.ts';
import { maskSecrets } from './sanitize.ts';
import type { CodexStrings } from './strings.ts';

const INPUT_LIMIT = 60_000;
const TIMEOUT_MS = 120_000;

const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, body: { type: 'string' } },
  required: ['title', 'body'],
  additionalProperties: false,
};

const TASK: Readonly<Record<GeneratePurpose, string>> = {
  threadTitle:
    'Write a short title, at most six words, for a coding conversation that starts with the message below. Use the language of the message. Put it in "title" and leave "body" empty.',
  branchName:
    'Write a git branch name for the work described below: lowercase words joined by hyphens, at most five words, no prefix. Put it in "title" and leave "body" empty.',
  commitMessage:
    'Write a commit message for the changes described below in the Conventional Commits style: a subject of at most 72 characters in "title", and a body in "body" only when the subject is not enough (otherwise leave it empty).',
  pullRequest:
    'Write a pull request for the changes described below: a title of at most 72 characters in "title", and a short description in Markdown in "body".',
};

export function generatePrompt(request: GenerateRequest): string {
  const input =
    request.input.length > INPUT_LIMIT
      ? `${request.input.slice(0, INPUT_LIMIT)}\n…`
      : request.input;
  return [
    TASK[request.purpose],
    'Answer from the text alone: do not run commands and do not read files.',
    '',
    '<<<',
    input,
    '>>>',
  ].join('\n');
}

export function execArgs(
  paths: { schema: string; output: string },
  model: string | null,
  effort: string | null,
): string[] {
  const args = [
    'exec',
    '--ephemeral',
    '--sandbox',
    'read-only',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--color',
    'never',
    '--json',
    '--output-schema',
    paths.schema,
    '--output-last-message',
    paths.output,
    '-c',
    'web_search="disabled"',
    '-c',
    'features.hooks=false',
    '-c',
    'features.apps=false',
    '-c',
    'features.plugins=false',
  ];
  if (model) args.push('--model', model);
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
  args.push('-');
  return args;
}

/** The tool's error from its JSONL events, when it reported one. */
export function execError(stdout: string): string | null {
  let found: string | null = null;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const event = JSON.parse(line) as {
        type?: unknown;
        message?: unknown;
        error?: { message?: unknown };
      };
      if (event.type === 'error' && typeof event.message === 'string') found = event.message;
      if (event.type === 'turn.failed' && typeof event.error?.message === 'string')
        found = event.error.message;
    } catch {
      // Not an event line.
    }
  }
  return found;
}

export function parseResult(purpose: GeneratePurpose, text: string): GenerateResult | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const record = value as { title?: unknown; body?: unknown } | null;
  if (typeof record?.title !== 'string') return null;
  let title = record.title.trim();
  const body = typeof record.body === 'string' ? record.body.trim() : '';
  if (purpose === 'branchName') {
    title = title
      .toLowerCase()
      .replace(/[^a-z0-9/._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-|-$/g, '');
  }
  if (title === '') return null;
  return { title, body: purpose === 'commitMessage' || purpose === 'pullRequest' ? body : '' };
}

export async function runGenerate(
  executable: Executable,
  request: GenerateRequest,
  options: {
    readonly cacheDir: string;
    readonly model: string | null;
    readonly effort: string | null;
    readonly strings: CodexStrings;
    /** Aborting stops the tool's tree by PID; the call then rejects once it is gone. */
    readonly signal?: AbortSignal;
  },
): Promise<GenerateResult> {
  if (options.signal?.aborted) throw new Error(options.strings.generateFailed('stopped'));
  const folder = join(options.cacheDir, 'generate', randomUUID());
  await mkdir(folder, { recursive: true });
  const schema = join(folder, 'schema.json');
  const output = join(folder, 'answer.json');
  try {
    await writeFile(schema, JSON.stringify(SCHEMA));
    const { code, stdout, stderr, timedOut } = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
      timedOut: boolean;
    }>((resolve) => {
      const child = spawn(
        executable.path,
        execArgs({ schema, output }, options.model, options.effort),
        {
          cwd: folder,
          env: { ...process.env, ...executable.env },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        },
      );
      let out = '';
      let err = '';
      let timedOut = false;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        if (out.length < 4 * 1024 * 1024) out += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        err = (err + chunk).slice(-4_000);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid !== undefined) void killTree(child.pid);
      }, TIMEOUT_MS);
      const stop = () => {
        if (child.pid !== undefined) void killTree(child.pid);
      };
      options.signal?.addEventListener('abort', stop, { once: true });
      child.on('error', (error) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', stop);
        resolve({ code: null, stdout: out, stderr: error.message, timedOut });
      });
      child.on('close', (exitCode) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', stop);
        resolve({ code: exitCode, stdout: out, stderr: err, timedOut });
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(generatePrompt(request));
    });
    if (options.signal?.aborted) throw new Error(options.strings.generateFailed('stopped'));
    const answer = await readFile(output, 'utf8').catch(() => '');
    const result = parseResult(request.purpose, answer);
    if (result) return result;
    const reason = timedOut
      ? `timed out after ${TIMEOUT_MS / 1000} s`
      : (execError(stdout) ?? (stderr.trim().split('\n').pop() || `exit code ${code}`));
    throw new Error(options.strings.generateFailed(maskSecrets(reason)));
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
