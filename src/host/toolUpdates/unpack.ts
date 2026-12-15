/**
 * Cursor's update, done by the app itself, step by step, instead of `agent update`.
 *
 * Why not the tool's own command (read from its installed program, 2026.09.02-c22c1a3, chunk
 * `3726.index.js`, on 2026-12-14): `agent update` first asks Cursor's server for the newest
 * version through its signed-in client, then starts a hidden PowerShell that runs the maker's
 * update script (`irm 'https://cursor.com/install?win32=true&update=true…' | iex`) with all of
 * its output thrown away. A failure there reaches the app as one line ("Installation failed:
 * PowerShell exited with code 1") and nothing says how far the download got. The owner's update
 * on 2026-12-14 ended inside the first step, before any download (the Windows PowerShell log
 * shows no install script started), and the tool's own record of why was gone by the time it was
 * looked for.
 *
 * What the app does instead is what that script does to an install, with its own words at every
 * step and the bytes as they arrive:
 * 1. Reads the maker's install script (`https://cursor.com/install?win32=true`, the feed the
 *    check already reads) for `$version` and `$downloadUrl`. The app never runs it: without
 *    `update=true` it starts by deleting `%LOCALAPPDATA%\cursor-agent`.
 * 2. Fetches `<downloadUrl>windows/<x64|arm64>/agent-cli-package.zip` into
 *    `versions\<version>.download`, counting bytes against the reply's length.
 * 3. Unpacks it with Windows' own `tar.exe` (the maker's script uses it too: the package's tree is
 *    deeper than `Expand-Archive` handles) into `versions\<version>.partial`.
 * 4. Checks the unpacked `dist-package` holds `index.js` and `node.exe`, and renames it to
 *    `versions\<version>`.
 * 5. Leaves the launchers (`agent.cmd`, `cursor-agent.ps1`) as they are: they start the newest
 *    version folder by the date in its name, and so does the app's driver. The two leftovers are
 *    removed whatever happens; neither name is one the launcher takes for a version.
 *
 * Each step's failure is said in its own words: the address and the status a server answered,
 * the network error's code, `tar.exe`'s own output and exit code, Windows' words for a refused
 * rename. They are the update's output (`output()`), which the card's Details and the host log
 * read, and its last line is what the card shows.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { killProcessTree } from '../sessions/drivers/lifecycle';
import { type GrokBuild, type GrokBuildOptions, startGrokBuild } from './grok-build';
import type { Launch } from './plans';
import {
  OUTPUT_LIMIT,
  type RunEnd,
  type RunOptions,
  startUpdate,
  UPDATE_LIMIT_MS,
  type UpdateProcess,
} from './runner';
import { startSteps } from './steps';

/**
 * The app's own steps for an install that is updated by unpacking the maker's package: Cursor's
 * (here) or Grok's (`grok-build.ts`).
 */
export type Unpack = CursorUnpack | GrokBuild;

/** Cursor's package, unpacked beside the installed version. */
export interface CursorUnpack {
  readonly kind: 'cursor';
  /** The maker's install script, read for `$version` and `$downloadUrl`; never run. */
  readonly script: string;
  /** The install folder: the one that holds `versions` and the launchers. */
  readonly root: string;
  /** The package's architecture as the maker's script names it. */
  readonly arch: 'x64' | 'arm64';
}

export type Fetcher = (
  url: string,
  init: { signal: AbortSignal; headers?: Record<string, string> },
) => Promise<Response>;

export interface UnpackOptions {
  readonly fetch?: Fetcher;
  readonly limitMs?: number;
  readonly onProgress?: (percent: number) => void;
  /** Windows' own `tar.exe`. */
  readonly tar?: string;
  /** Stand-ins for Grok's signature check and the programs its steps start (tests). */
  readonly grok?: Pick<GrokBuildOptions, 'run' | 'signature'>;
}

/** The version and package folder a maker's install script names, or null for each it lacks. */
export function scriptFacts(text: string): { version: string | null; downloadUrl: string | null } {
  const value = (name: string): string | null =>
    new RegExp(`^\\s*\\$${name}\\s*=\\s*['"]([^'"]+)['"]`, 'm').exec(text)?.[1] ?? null;
  return { version: value('version'), downloadUrl: value('downloadUrl') };
}

/** Where the package of this version and architecture is, from the script's folder address. */
export function packageUrl(downloadUrl: string, arch: CursorUnpack['arch']): string {
  const base = downloadUrl.endsWith('/') ? downloadUrl : `${downloadUrl}/`;
  return `${base}windows/${arch}/agent-cli-package.zip`;
}

/** A failure of one step: what to say and the code the update ends with. */
class StepFailed extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

function words(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // Node's fetch says "fetch failed" and keeps the reason (ENOTFOUND, ECONNRESET…) in `cause`.
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return `${error.message}: ${typeof code === 'string' ? `${code} ` : ''}${cause.message}`;
  }
  return error.message;
}

/**
 * Starts the steps. Never throws: what fails ends the update with its own words. `stop()` ends
 * it at once and leaves nothing half-written behind.
 */
export function startUnpack(steps: CursorUnpack, options: UnpackOptions = {}): UpdateProcess {
  const fetcher: Fetcher = options.fetch ?? ((url, init) => fetch(url, init));
  const limitMs = options.limitMs ?? UPDATE_LIMIT_MS;
  const tar = options.tar ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const abort = new AbortController();
  let text = '';
  let child: ChildProcess | null = null;
  let stoppedAs: RunEnd['how'] | null = null;
  let lastPercent: number | null = null;
  const say = (line: string): void => {
    text += `${line.trimEnd()}\n`;
    if (text.length > OUTPUT_LIMIT) text = text.slice(text.length - OUTPUT_LIMIT);
  };
  const progress = (percent: number): void => {
    if (percent === lastPercent) return;
    lastPercent = percent;
    options.onProgress?.(percent);
  };
  const stopAs = async (how: RunEnd['how']): Promise<void> => {
    stoppedAs ??= how;
    abort.abort();
    if (child !== null && child.exitCode === null) await killProcessTree(child);
  };
  const limit = setTimeout(() => void stopAs('timeout'), limitMs);

  const versions = join(steps.root, 'versions');
  let download: string | null = null;
  let partial: string | null = null;
  const tidy = (): void => {
    for (const leftover of [download, partial]) {
      if (leftover === null) continue;
      try {
        rmSync(leftover, { recursive: true, force: true });
      } catch (error) {
        say(`Could not remove ${leftover}: ${words(error)}`);
      }
    }
  };

  const run = async (): Promise<number> => {
    say(`Reading ${steps.script}`);
    let script: Response;
    try {
      script = await fetcher(steps.script, {
        signal: abort.signal,
        headers: { accept: 'text/plain' },
      });
    } catch (error) {
      throw new StepFailed(words(error), 1);
    }
    if (!script.ok)
      throw new StepFailed(`${new URL(steps.script).host} answered ${script.status}`, 1);
    const facts = scriptFacts(await script.text());
    if (facts.version === null || facts.downloadUrl === null) {
      throw new StepFailed('The install script names no version or no download address', 1);
    }
    const version = facts.version;
    const target = join(versions, version);
    if (existsSync(join(target, 'index.js'))) {
      say(`${version} is already in ${versions}`);
      return 0;
    }

    const url = packageUrl(facts.downloadUrl, steps.arch);
    download = join(versions, `${version}.download`);
    partial = join(versions, `${version}.partial`);
    rmSync(download, { force: true });
    rmSync(partial, { recursive: true, force: true });
    say(`Downloading ${url}`);
    let reply: Response;
    try {
      reply = await fetcher(url, { signal: abort.signal });
    } catch (error) {
      throw new StepFailed(words(error), 1);
    }
    if (!reply.ok || reply.body === null) {
      throw new StepFailed(`${new URL(url).host} answered ${reply.status}`, 1);
    }
    const total = Number(reply.headers.get('content-length') ?? '');
    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        if (Number.isFinite(total) && total > 0) {
          progress(Math.min(100, Math.floor((received * 100) / total)));
        }
        done(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(reply.body as unknown as WebReadableStream<Uint8Array>),
        counter,
        createWriteStream(download),
        { signal: abort.signal },
      );
    } catch (error) {
      throw new StepFailed(words(error), 1);
    }
    if (Number.isFinite(total) && total > 0 && received !== total) {
      throw new StepFailed(`The download ended at ${received} of ${total} bytes`, 1);
    }
    say(`Downloaded ${received} bytes`);

    say(`Unpacking into ${partial}`);
    const unpacked = await new Promise<{
      code: number | null;
      output: string;
      error: string | null;
    }>((resolve) => {
      let output = '';
      try {
        rmSync(partial ?? '', { recursive: true, force: true });
        const made = partial ?? '';
        mkdirSync(made, { recursive: true });
        child = spawn(tar, ['-xf', download ?? '', '-C', made], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (error) {
        resolve({ code: null, output, error: words(error) });
        return;
      }
      child.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
      });
      child.once('error', (error) => resolve({ code: null, output, error: words(error) }));
      child.once('close', (code) => resolve({ code, output, error: null }));
    });
    child = null;
    if (unpacked.output.trim() !== '') say(unpacked.output.trim());
    if (unpacked.error !== null)
      throw new StepFailed(`tar.exe could not start: ${unpacked.error}`, 1);
    if (stoppedAs !== null) throw new StepFailed('Stopped', 1);
    if (unpacked.code !== 0) {
      throw new StepFailed(`tar.exe exited with code ${unpacked.code}`, unpacked.code ?? 1);
    }
    const tree = join(partial, 'dist-package');
    if (!existsSync(join(tree, 'index.js')) || !existsSync(join(tree, 'node.exe'))) {
      throw new StepFailed('The package holds no dist-package with index.js and node.exe', 1);
    }
    try {
      renameSync(tree, target);
    } catch (error) {
      throw new StepFailed(words(error), 1);
    }
    say(`Installed ${version} in ${target}`);
    return 0;
  };

  const ended = run()
    .then(
      (code): RunEnd =>
        stoppedAs === null
          ? { code, how: 'exit', error: null }
          : { code: null, how: stoppedAs, error: null },
      (error: unknown): RunEnd => {
        if (stoppedAs !== null) return { code: null, how: stoppedAs, error: null };
        say(words(error));
        return { code: error instanceof StepFailed ? error.code : 1, how: 'exit', error: null };
      },
    )
    .finally(() => {
      clearTimeout(limit);
      tidy();
    });

  return {
    pid: null,
    ended,
    output: () => text,
    stop: async () => {
      await stopAs('stopped');
      await ended;
    },
  };
}

/** Starts what a plan's launch says: the app's own steps when it carries them, else the program. */
export function startLaunch(
  launch: Launch,
  options: RunOptions & UnpackOptions = {},
): UpdateProcess {
  if (launch.steps !== undefined) {
    const { limitMs, questionMs, onProgress, env, cwd } = options;
    return startSteps(launch.steps, {
      ...(limitMs === undefined ? {} : { limitMs }),
      ...(questionMs === undefined ? {} : { questionMs }),
      ...(onProgress === undefined ? {} : { onProgress }),
      ...(env === undefined ? {} : { env }),
      ...(cwd === undefined ? {} : { cwd }),
    });
  }
  if (launch.unpack === undefined) return startUpdate(launch, options);
  if (launch.unpack.kind === 'grok') {
    return startGrokBuild(launch.unpack, {
      ...options.grok,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.limitMs === undefined ? {} : { limitMs: options.limitMs }),
      ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
    });
  }
  return startUnpack(launch.unpack, {
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.limitMs === undefined ? {} : { limitMs: options.limitMs }),
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
    ...(options.tar === undefined ? {} : { tar: options.tar }),
  });
}
