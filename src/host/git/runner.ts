import { spawn } from 'node:child_process';
import { RpcError } from '../../shared/rpc/errors';
import { classifyGitFailure } from './errors';
import { killTree } from './process';

/**
 * Runs the system `git` with an argument array: hidden, no shell, no prompts,
 * stdin closed unless input is given. Output is bounded; a run can be
 * cancelled (the whole process tree stops) and times out.
 */

export interface GitCall {
  readonly cwd: string;
  readonly args: readonly string[];
  readonly input?: string | Buffer;
  /** Extra environment for this call only. */
  readonly env?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  /** Default 60 s. */
  readonly timeoutMs?: number;
  /** Stdout cap in bytes; above it the process is stopped and `truncated` is set. Default 64 MB. */
  readonly maxBytes?: number;
  /** Exit codes that are not failures. Default `[0]`. */
  readonly okCodes?: readonly number[];
  /** Receives output as it arrives (hook output, push progress). */
  readonly onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  /** Reads that must not take git's optional locks (status). */
  readonly noOptionalLocks?: boolean;
}

export interface GitOutput {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly ms: number;
}

/** Applied to every call: stable, parseable output whatever the person's config says. */
const GLOBAL_ARGS = [
  '-c',
  'core.quotepath=false',
  '-c',
  'color.ui=false',
  '-c',
  'core.longpaths=true',
  '-c',
  'advice.detachedHead=false',
];

const MAX_PARALLEL = 6;
/** How long output may still arrive after git exited. */
const EXIT_GRACE_MS = 2000;

export class GitRunner {
  readonly path: string;
  readonly #env: NodeJS.ProcessEnv;
  #running = 0;
  readonly #queue: (() => void)[] = [];

  constructor(path: string, env: NodeJS.ProcessEnv = process.env) {
    this.path = path;
    this.#env = {
      ...env,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: '',
      SSH_ASKPASS: '',
      LC_MESSAGES: 'C',
      LANGUAGE: '',
      GIT_PAGER: 'cat',
      PAGER: 'cat',
      GIT_EDITOR: 'false',
    };
  }

  async run(call: GitCall): Promise<GitOutput> {
    await this.#acquire();
    try {
      return await this.#spawn(call);
    } finally {
      this.#release();
    }
  }

  /** Stdout as UTF-8 text. */
  async text(
    cwd: string,
    args: readonly string[],
    options: Partial<GitCall> = {},
  ): Promise<string> {
    const output = await this.run({ ...options, cwd, args });
    return output.stdout.toString('utf8');
  }

  /** Stdout split on NUL, without the empty tail. */
  async nulFields(
    cwd: string,
    args: readonly string[],
    options: Partial<GitCall> = {},
  ): Promise<string[]> {
    const text = await this.text(cwd, args, options);
    const fields = text.split('\0');
    if (fields.at(-1) === '') fields.pop();
    return fields;
  }

  /** True when git exits 0; false for any other exit code (no throw). */
  async ok(cwd: string, args: readonly string[], options: Partial<GitCall> = {}): Promise<boolean> {
    const output = await this.run({ ...options, cwd, args, okCodes: [0, 1, 2, 128, 129] });
    return output.code === 0;
  }

  #acquire(): Promise<void> {
    if (this.#running < MAX_PARALLEL) {
      this.#running++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#queue.push(resolve));
  }

  #release(): void {
    const next = this.#queue.shift();
    if (next !== undefined) next();
    else this.#running--;
  }

  #spawn(call: GitCall): Promise<GitOutput> {
    const started = performance.now();
    const okCodes = call.okCodes ?? [0];
    const maxBytes = call.maxBytes ?? 64 * 1024 * 1024;
    const timeoutMs = call.timeoutMs ?? 60_000;
    const env: NodeJS.ProcessEnv = { ...this.#env, ...call.env };
    if (call.noOptionalLocks) env.GIT_OPTIONAL_LOCKS = '0';

    return new Promise<GitOutput>((resolve, reject) => {
      if (call.signal?.aborted) {
        reject(new RpcError('git.cancelled', 'The git action was cancelled'));
        return;
      }
      const child = spawn(this.path, [...GLOBAL_ARGS, ...call.args], {
        cwd: call.cwd,
        env,
        windowsHide: true,
        stdio: [call.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let bytes = 0;
      let truncated = false;
      let stderr = '';
      let settled = false;
      let ending: 'timeout' | 'cancelled' | null = null;
      let lastOutput = 0;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        call.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const onAbort = (): void => {
        ending = 'cancelled';
        killTree(child);
      };
      const timer = setTimeout(() => {
        ending = 'timeout';
        killTree(child);
      }, timeoutMs);
      call.signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (chunk: Buffer) => {
        lastOutput = performance.now();
        if (truncated) return;
        if (bytes + chunk.length > maxBytes) {
          chunks.push(chunk.subarray(0, maxBytes - bytes));
          bytes = maxBytes;
          truncated = true;
          killTree(child);
          return;
        }
        chunks.push(chunk);
        bytes += chunk.length;
        call.onOutput?.('stdout', chunk.toString('utf8'));
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        lastOutput = performance.now();
        const text = chunk.toString('utf8');
        if (stderr.length < 256 * 1024) stderr += text;
        call.onOutput?.('stderr', text);
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        finish(() =>
          reject(
            error.code === 'ENOENT'
              ? new RpcError('git.not_found', 'The git executable could not be started', {
                  path: this.path,
                })
              : new RpcError('git.failed', `git could not be started: ${error.message}`),
          ),
        );
      });
      // Output ends when every holder of the pipes is gone. A hook can leave a
      // grandchild behind that keeps them open (MSYS processes can escape the
      // Windows process tree a kill walks), so once git itself has exited the
      // output is given a short grace and then taken as complete.
      let exitTimer: ReturnType<typeof setTimeout> | undefined;
      child.on('exit', (code) => {
        const grace = ending === null ? EXIT_GRACE_MS : 250;
        const check = (): void => {
          // Output still flowing (a large result being drained): wait on.
          if (performance.now() - lastOutput < grace) {
            exitTimer = setTimeout(check, grace);
            return;
          }
          child.stdout?.destroy();
          child.stderr?.destroy();
          done(code);
        };
        exitTimer = setTimeout(check, grace);
      });
      child.on('close', (code) => {
        clearTimeout(exitTimer);
        done(code);
      });
      const done = (code: number | null): void => {
        clearTimeout(exitTimer);
        finish(() => {
          const ms = Math.round(performance.now() - started);
          if (ending === 'cancelled') {
            reject(new RpcError('git.cancelled', 'The git action was cancelled'));
            return;
          }
          if (ending === 'timeout') {
            reject(
              new RpcError(
                'git.timeout',
                `git ${call.args[0] ?? ''} took longer than ${timeoutMs} ms`,
              ),
            );
            return;
          }
          const stdout = Buffer.concat(chunks);
          if (truncated) {
            resolve({ code: code ?? 0, stdout, stderr, truncated, ms });
            return;
          }
          const exit = code ?? -1;
          if (!okCodes.includes(exit)) {
            reject(classifyGitFailure(call.args, exit, stderr, stdout.toString('utf8')));
            return;
          }
          resolve({ code: exit, stdout, stderr, truncated, ms });
        });
      };
      if (call.input !== undefined && child.stdin) {
        child.stdin.on('error', () => undefined);
        child.stdin.end(call.input);
      }
    });
  }
}
