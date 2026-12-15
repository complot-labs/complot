/**
 * Grok's update, done by the app itself: the maker's newest build put in place of the `grok.exe`
 * the app starts, with the maker's own checks, and nothing else of the install touched.
 *
 * What the maker publishes (its install script `https://x.ai/cli/unified/install.ps1`, read as
 * text on 2026-12-15, never run): `latest-windows` names the version; the program is
 * `agent-host-<version>-<platform>.exe` (`windows-x86_64`, or `windows-aarch64` with x86_64 as its
 * fallback), with a `.gz` of it and a `.sha256`. The script checks the program against the
 * `.sha256`, refuses it unless its Authenticode signature is Valid, timestamped and X Corp.'s, and
 * refuses a program whose `--version` names another version. Then it copies it over
 * `bin\grok.exe` (renaming a running one aside), unpacks the runtime the first start would
 * (`agent-host unpack`, `agent-host warm`), and also selects its channel in `config.toml`, records
 * the copies in `channel-switch.json`, installs helper programs and a bundled Git, and puts `bin`
 * on the user's PATH. The app does the first part, step by step, and none of the last.
 *
 * Only a Grok 2 install is updated this way, within the unified build (`plans.ts`): a Grok 1
 * install is never moved to it, which is the person's own choice by the maker's command. On a
 * scratch copy (2026-12-15) Grok 2's own `grok update` said it is not updating ("config defines
 * no custom channel"), so the app's Update brings its next version; the `grok` typed in a
 * terminal runs the same file (npm's launcher starts `bin\grok.exe` whenever it exists).
 *
 * Each step's failure is said in its own words; they are the update's output (`output()`).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { killProcessTree } from '../sessions/drivers/lifecycle';
import { OUTPUT_LIMIT, type RunEnd, UPDATE_LIMIT_MS, type UpdateProcess } from './runner';

/** The app's own steps for a Grok 2 update. */
export interface GrokBuild {
  readonly kind: 'grok';
  /** Where the maker publishes the builds: `latest-windows` and the programs beside it. */
  readonly base: string;
  /** The program the app starts, replaced by the new build. */
  readonly exe: string;
  readonly arch: 'x64' | 'arm64';
}

/** What Windows says of a file's Authenticode signature. */
export interface Signature {
  readonly status: string;
  readonly timestamped: boolean;
  readonly subject: string;
}

export type Fetcher = (
  url: string,
  init: { signal: AbortSignal; headers?: Record<string, string> },
) => Promise<Response>;

/** Starts a program and gives its output and exit code (`null` when it could not run). */
export type Runner = (
  file: string,
  args: readonly string[],
  signal: AbortSignal,
  limitMs: number,
) => Promise<{ readonly code: number | null; readonly output: string }>;

export interface GrokBuildOptions {
  readonly fetch?: Fetcher;
  readonly limitMs?: number;
  readonly onProgress?: (percent: number) => void;
  readonly signature?: (path: string, signal: AbortSignal) => Promise<Signature>;
  readonly run?: Runner;
}

/** The signer the maker's script accepts (its `$acceptedSigners`), as a set of name parts. */
export const GROK_SIGNER = 'C=US, ST=Texas, L=Bastrop, O=X Corp., CN=X Corp.';
/** The script's own cap on a decoded program. */
const MAX_DECODED = 1024 * 1024 * 1024;
/** The runtime's unpacking took 16 s and its warming 9 s on this computer: room for a slow one. */
const PREPARE_MS = 3 * 60_000;
const SEMVER = /^\d+\.\d+\.\d+$/;

/** A distinguished name as sorted `KEY=value` parts, keys in capitals and `S` read as `ST`. */
export function nameParts(dn: string): string {
  const parts = dn.match(/(?:[^,"]|"[^"]*")+/g) ?? [];
  return parts
    .map((part) => {
      const at = part.indexOf('=');
      if (at < 0) return part.trim();
      let key = part.slice(0, at).trim().toUpperCase();
      if (key === 'S') key = 'ST';
      const value = part
        .slice(at + 1)
        .trim()
        .replace(/^"(.*)"$/, '$1');
      return `${key}=${value}`;
    })
    .filter((part) => part !== '')
    .sort()
    .join('\n');
}

/** Why a signature is refused, as the maker's script says it; null when it is accepted. */
export function signatureRefusal(signature: Signature): string | null {
  if (signature.status !== 'Valid') return `its signature is ${signature.status}, not Valid`;
  if (!signature.timestamped) return 'its signature has no timestamp';
  if (nameParts(signature.subject) !== nameParts(GROK_SIGNER)) {
    return `it is signed by "${signature.subject}", not by the maker`;
  }
  return null;
}

/** The platforms to try, best first, as the maker's script names them. */
export function grokPlatforms(arch: GrokBuild['arch']): string[] {
  return arch === 'arm64' ? ['windows-aarch64', 'windows-x86_64'] : ['windows-x86_64'];
}

/** The version a program's `--version` names: `grok 2.0.21 (…)` → `2.0.21`. */
export function versionWord(output: string): string | null {
  const word = output.trim().split(/\s+/)[1] ?? '';
  return SEMVER.test(word) ? word : null;
}

function words(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return `${error.message}: ${typeof code === 'string' ? `${code} ` : ''}${cause.message}`;
  }
  return error.message;
}

class StepFailed extends Error {}

const POWERSHELL = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

/** Windows' own reading of a file's signature (`Get-AuthenticodeSignature`), the script's check. */
export function windowsSignature(path: string, signal: AbortSignal): Promise<Signature> {
  const script =
    '$s = Get-AuthenticodeSignature -LiteralPath $env:COMPLOT_SIGNED_FILE; ' +
    '[pscustomobject]@{ status = [string]$s.Status; ' +
    'timestamped = ($null -ne $s.TimeStamperCertificate); ' +
    'subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress';
  return new Promise((resolve, reject) => {
    let output = '';
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, COMPLOT_SIGNED_FILE: path },
    });
    const stop = () => void killProcessTree(child);
    signal.addEventListener('abort', stop, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', () => {
      signal.removeEventListener('abort', stop);
      try {
        const read = JSON.parse(output) as Partial<Signature>;
        resolve({
          status: String(read.status ?? ''),
          timestamped: read.timestamped === true,
          subject: String(read.subject ?? ''),
        });
      } catch {
        reject(new Error('Windows did not say how the build is signed'));
      }
    });
  });
}

/** Starts a program hidden, with Grok's updater off, and gives its output and exit code. */
export const runProgram: Runner = (file, args, signal, limitMs) =>
  new Promise((resolve) => {
    let output = '';
    let child: ChildProcess;
    try {
      child = spawn(file, [...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, GROK_DISABLE_AUTOUPDATER: '1' },
      });
    } catch (error) {
      resolve({ code: null, output: words(error) });
      return;
    }
    const stop = () => void killProcessTree(child);
    const limit = setTimeout(stop, limitMs);
    signal.addEventListener('abort', stop, { once: true });
    const take = (chunk: Buffer) => {
      output = `${output}${chunk.toString('utf8')}`.slice(-OUTPUT_LIMIT);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const done = (code: number | null, extra = '') => {
      clearTimeout(limit);
      signal.removeEventListener('abort', stop);
      resolve({ code, output: `${output}${extra}` });
    };
    child.once('error', (error) => done(null, words(error)));
    child.once('close', (code) => done(code));
  });

/** `staged` in place of `exe`; a running `exe` cannot be replaced but can be renamed aside. */
function place(staged: string, exe: string): void {
  try {
    renameSync(staged, exe);
    return;
  } catch (error) {
    if (!existsSync(exe)) throw error;
  }
  let aside = `${exe}.old`;
  try {
    rmSync(aside, { force: true });
  } catch {
    aside = `${exe}.old.${process.pid}-${Date.now()}.old`;
  }
  try {
    renameSync(exe, aside);
  } catch (error) {
    throw new StepFailed(
      `Cannot replace ${exe} (${words(error)}): close every running Grok and try again`,
    );
  }
  try {
    renameSync(staged, exe);
  } catch (error) {
    renameSync(aside, exe);
    throw error;
  }
}

/** Starts the steps. Never throws: what fails ends the update with its own words. */
export function startGrokBuild(build: GrokBuild, options: GrokBuildOptions = {}): UpdateProcess {
  const fetcher: Fetcher = options.fetch ?? ((url, init) => fetch(url, init));
  const signatureOf = options.signature ?? windowsSignature;
  const run = options.run ?? runProgram;
  const abort = new AbortController();
  let text = '';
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
  const stopAs = (how: RunEnd['how']): void => {
    stoppedAs ??= how;
    abort.abort();
  };
  const limit = setTimeout(() => stopAs('timeout'), options.limitMs ?? UPDATE_LIMIT_MS);
  const staged = `${build.exe}.${process.pid}.new.exe`;

  const get = async (url: string): Promise<Response> => {
    try {
      return await fetcher(url, { signal: abort.signal });
    } catch (error) {
      throw new StepFailed(words(error));
    }
  };

  const steps = async (): Promise<void> => {
    const pointer = `${build.base}/latest-windows`;
    say(`Reading ${pointer}`);
    const named = await get(pointer);
    if (!named.ok) throw new StepFailed(`${new URL(pointer).host} answered ${named.status}`);
    const version = (await named.text()).trim();
    if (!SEMVER.test(version)) throw new StepFailed(`latest-windows names no version`);

    let program: string | null = null;
    let want = '';
    for (const platform of grokPlatforms(build.arch)) {
      const name = `agent-host-${version}-${platform}.exe`;
      const sums = await get(`${build.base}/${name}.sha256`);
      if (sums.status === 404) continue;
      if (!sums.ok) throw new StepFailed(`${new URL(build.base).host} answered ${sums.status}`);
      want = (await sums.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      program = name;
      break;
    }
    if (program === null) {
      throw new StepFailed(`${version} has no ${grokPlatforms(build.arch).join(' or ')} build`);
    }
    if (!/^[0-9a-f]{64}$/.test(want)) throw new StepFailed(`${program}.sha256 holds no checksum`);

    const url = `${build.base}/${program}.gz`;
    say(`Downloading ${url}`);
    const reply = await get(url);
    if (!reply.ok || reply.body === null) {
      throw new StepFailed(`${new URL(url).host} answered ${reply.status}`);
    }
    const total = Number(reply.headers.get('content-length') ?? '');
    let received = 0;
    let decoded = 0;
    const hash = createHash('sha256');
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        // The download is most of the time; checking and placing it is the rest of the bar.
        if (Number.isFinite(total) && total > 0) {
          progress(Math.min(90, Math.floor((received * 90) / total)));
        }
        done(null, chunk);
      },
    });
    const hasher = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        decoded += chunk.length;
        if (decoded >= MAX_DECODED) {
          done(new Error('The build unpacks past 1 GB'));
          return;
        }
        hash.update(chunk);
        done(null, chunk);
      },
    });
    rmSync(staged, { force: true });
    try {
      await pipeline(
        Readable.fromWeb(reply.body as unknown as WebReadableStream<Uint8Array>),
        counter,
        createGunzip(),
        hasher,
        createWriteStream(staged),
        { signal: abort.signal },
      );
    } catch (error) {
      throw new StepFailed(words(error));
    }
    say(`Downloaded ${received} bytes, ${decoded} unpacked`);
    const got = hash.digest('hex');
    if (got !== want) throw new StepFailed(`${program} is ${got}, but its .sha256 says ${want}`);

    let signature: Signature;
    try {
      signature = await signatureOf(staged, abort.signal);
    } catch (error) {
      throw new StepFailed(words(error));
    }
    const refused = signatureRefusal(signature);
    if (refused !== null) throw new StepFailed(`${program} is refused: ${refused}`);

    const ran = await run(staged, ['--version'], abort.signal, 60_000);
    const runs = versionWord(ran.output);
    if (runs !== version) {
      throw new StepFailed(
        runs === null
          ? `${program} does not run on this computer${ran.output.trim() === '' ? '' : `: ${ran.output.trim()}`}`
          : `${program} runs as ${runs}, not ${version}`,
      );
    }
    try {
      place(staged, build.exe);
    } catch (error) {
      throw error instanceof StepFailed ? error : new StepFailed(words(error));
    }
    say(`Installed Grok ${version} in ${build.exe}`);
    progress(95);

    // What its first start would do, so that start is quick; a miss only costs that start.
    for (const step of ['unpack', 'warm']) {
      if (stoppedAs !== null) return;
      const prepared = await run(build.exe, ['agent-host', step], abort.signal, PREPARE_MS);
      if (prepared.code === 0) continue;
      const last = prepared.output.trim().split(/\r?\n/).at(-1) ?? '';
      say(
        `agent-host ${step} ended with ${prepared.code ?? 'no code'}${last === '' ? '' : `: ${last}`}`,
      );
    }
  };

  const ended = steps()
    .then(
      (): RunEnd =>
        stoppedAs === null
          ? { code: 0, how: 'exit', error: null }
          : { code: null, how: stoppedAs, error: null },
      (error: unknown): RunEnd => {
        if (stoppedAs !== null) return { code: null, how: stoppedAs, error: null };
        say(words(error));
        return { code: 1, how: 'exit', error: null };
      },
    )
    .finally(() => {
      clearTimeout(limit);
      try {
        rmSync(staged, { force: true });
      } catch (error) {
        say(`Could not remove ${staged}: ${words(error)}`);
      }
    });

  return {
    pid: null,
    ended,
    output: () => text,
    stop: async () => {
      stopAs('stopped');
      await ended;
    },
  };
}
