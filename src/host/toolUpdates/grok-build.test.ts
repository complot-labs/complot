/**
 * Grok's update done by the app (`grok-build.ts`) against a stand-in of the maker's address: a
 * `latest-windows`, a `.sha256` and a gzipped program served from memory. Windows' signature check
 * and the program's own `--version` are stand-ins too; nothing is downloaded and nothing of a real
 * install is touched.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Fetcher,
  GROK_SIGNER,
  type GrokBuild,
  nameParts,
  type Runner,
  type Signature,
  signatureRefusal,
  startGrokBuild,
  versionWord,
} from './grok-build';
import { startLaunch } from './unpack';

const BASE = 'https://x.ai/cli/unified';
const NEW = '2.0.21';
const PROGRAM = Buffer.from('grok 2.0.21 program');
const SIGNED: Signature = { status: 'Valid', timestamped: true, subject: GROK_SIGNER };

let scratch: string;
let exe: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'complot-grok-build-'));
  exe = join(scratch, 'bin-grok.exe');
  writeFileSync(exe, 'grok 1.0.112 program');
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface Maker {
  version?: string;
  platforms?: readonly string[];
  program?: Buffer;
  sum?: string;
}

/** What the maker's address answers, and every address asked, in order. */
function maker(given: Maker = {}) {
  const version = given.version ?? NEW;
  const program = given.program ?? PROGRAM;
  const sum = given.sum ?? createHash('sha256').update(program).digest('hex');
  const platforms = given.platforms ?? ['windows-x86_64'];
  const asked: string[] = [];
  const fetcher: Fetcher = async (url) => {
    asked.push(url);
    if (url === `${BASE}/latest-windows`) return new Response(`${version}\n`);
    for (const platform of platforms) {
      const name = `${BASE}/agent-host-${version}-${platform}.exe`;
      if (url === `${name}.sha256`) return new Response(`${sum}  agent-host.exe\n`);
      if (url === `${name}.gz`) {
        const body = gzipSync(program);
        return new Response(body, { headers: { 'content-length': String(body.length) } });
      }
    }
    return new Response('not found', { status: 404 });
  };
  return { fetcher, asked };
}

/** A stand-in for the programs the steps start: `--version` says `says`, the rest succeed. */
function runner(says = `grok ${NEW} (87734434fd21, public 1.0.112) [unified]`) {
  const ran: string[] = [];
  const run: Runner = async (file, args) => {
    ran.push(`${file === exe ? 'grok.exe' : 'staged'} ${args.join(' ')}`);
    return { code: 0, output: args[0] === '--version' ? `${says}\n` : '' };
  };
  return { run, ran };
}

function build(arch: GrokBuild['arch'] = 'x64'): GrokBuild {
  return { kind: 'grok', base: BASE, exe, arch };
}

describe('Grok’s update, the app’s own steps', () => {
  it('puts the checked build in place of the program the app starts, then readies it', async () => {
    const { fetcher, asked } = maker();
    const { run, ran } = runner();
    const marks: number[] = [];
    const update = startGrokBuild(build(), {
      fetch: fetcher,
      run,
      signature: async () => SIGNED,
      onProgress: (percent) => marks.push(percent),
    });
    expect(await update.ended).toEqual({ code: 0, how: 'exit', error: null });
    expect(readFileSync(exe)).toEqual(PROGRAM);
    expect(asked).toEqual([
      `${BASE}/latest-windows`,
      `${BASE}/agent-host-${NEW}-windows-x86_64.exe.sha256`,
      `${BASE}/agent-host-${NEW}-windows-x86_64.exe.gz`,
    ]);
    expect(ran).toEqual([
      'staged --version',
      'grok.exe agent-host unpack',
      'grok.exe agent-host warm',
    ]);
    expect(marks.at(-1)).toBe(95);
    expect(marks).toContain(90);
    expect(update.output()).toContain(`Installed Grok ${NEW}`);
    // Nothing is left beside it.
    expect(readdirSync(scratch)).toEqual(['bin-grok.exe']);
  });

  it('starts through the update’s launch, as the other tools’ steps do', async () => {
    const { fetcher } = maker();
    const { run } = runner();
    const update = startLaunch(
      { file: exe, args: ['update'], unpack: build() },
      { fetch: fetcher, grok: { run, signature: async () => SIGNED } },
    );
    expect(await update.ended).toMatchObject({ code: 0, how: 'exit' });
    expect(readFileSync(exe)).toEqual(PROGRAM);
  });

  it('takes the x86_64 build on ARM when the maker has no ARM one, as its script does', async () => {
    const { fetcher, asked } = maker();
    const { run } = runner();
    const update = startGrokBuild(build('arm64'), {
      fetch: fetcher,
      run,
      signature: async () => SIGNED,
    });
    expect((await update.ended).code).toBe(0);
    expect(asked.slice(1, 3)).toEqual([
      `${BASE}/agent-host-${NEW}-windows-aarch64.exe.sha256`,
      `${BASE}/agent-host-${NEW}-windows-x86_64.exe.sha256`,
    ]);
  });

  it('refuses a build whose checksum is not the one published, and leaves the program', async () => {
    const { fetcher } = maker({ sum: 'a'.repeat(64) });
    const { run, ran } = runner();
    const update = startGrokBuild(build(), { fetch: fetcher, run, signature: async () => SIGNED });
    expect(await update.ended).toEqual({ code: 1, how: 'exit', error: null });
    expect(update.output()).toContain(`but its .sha256 says ${'a'.repeat(64)}`);
    expect(readFileSync(exe, 'utf8')).toBe('grok 1.0.112 program');
    expect(ran).toEqual([]);
    expect(readdirSync(scratch)).toEqual(['bin-grok.exe']);
  });

  it('refuses a build that is not signed by the maker', async () => {
    for (const signature of [
      { ...SIGNED, status: 'NotSigned' },
      { ...SIGNED, timestamped: false },
      { ...SIGNED, subject: 'CN=Someone Else' },
    ]) {
      const { fetcher } = maker();
      const update = startGrokBuild(build(), {
        fetch: fetcher,
        run: runner().run,
        signature: async () => signature,
      });
      expect((await update.ended).code).toBe(1);
      expect(update.output()).toContain('is refused');
      expect(readFileSync(exe, 'utf8')).toBe('grok 1.0.112 program');
    }
  });

  it('refuses a build that runs as another version, or does not run', async () => {
    for (const [says, words] of [
      ['grok 2.0.20 (87734434fd21) [unified]', 'runs as 2.0.20, not 2.0.21'],
      ['', 'does not run on this computer'],
    ] as const) {
      const { fetcher } = maker();
      const update = startGrokBuild(build(), {
        fetch: fetcher,
        run: runner(says).run,
        signature: async () => SIGNED,
      });
      expect((await update.ended).code).toBe(1);
      expect(update.output()).toContain(words);
      expect(readFileSync(exe, 'utf8')).toBe('grok 1.0.112 program');
    }
  });

  it('says when the maker names no version or has no build for it', async () => {
    const bad = maker({ version: 'soon' });
    const none = startGrokBuild(build(), { fetch: bad.fetcher, run: runner().run });
    expect((await none.ended).code).toBe(1);
    expect(none.output()).toContain('latest-windows names no version');

    const missing = maker({ platforms: [] });
    const update = startGrokBuild(build(), { fetch: missing.fetcher, run: runner().run });
    expect((await update.ended).code).toBe(1);
    expect(update.output()).toContain(`${NEW} has no windows-x86_64 build`);
  });

  it('says what the network said when the address cannot be reached', async () => {
    const update = startGrokBuild(build(), {
      fetch: async () => {
        throw new Error('fetch failed', {
          cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
        });
      },
      run: runner().run,
    });
    expect((await update.ended).code).toBe(1);
    expect(update.output()).toContain('fetch failed: ENOTFOUND getaddrinfo');
  });

  it('stops when asked, and leaves the program as it was', async () => {
    let release: () => void = () => undefined;
    const update = startGrokBuild(build(), {
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          release = () => reject(new Error('aborted'));
          init.signal.addEventListener('abort', () => release(), { once: true });
        }),
      run: runner().run,
    });
    await update.stop();
    expect(await update.ended).toEqual({ code: null, how: 'stopped', error: null });
    expect(readFileSync(exe, 'utf8')).toBe('grok 1.0.112 program');
    expect(existsSync(`${exe}.old`)).toBe(false);
  });
});

describe('the maker’s checks, as its script makes them', () => {
  it('accepts the maker’s signer however Windows orders and names its parts', () => {
    expect(signatureRefusal(SIGNED)).toBeNull();
    expect(
      signatureRefusal({
        ...SIGNED,
        subject: 'CN=X Corp., O=X Corp., L=Bastrop, S=Texas, C=US',
      }),
    ).toBeNull();
    expect(nameParts('CN="X Corp., Inc", C=US')).toBe('C=US\nCN=X Corp., Inc');
  });

  it('reads the version a program names', () => {
    expect(versionWord('grok 2.0.21 (87734434fd21, public 1.0.112) [unified]')).toBe('2.0.21');
    expect(versionWord('grok 1.0.112 (87734434fd21)')).toBe('1.0.112');
    expect(versionWord('error: no such file')).toBeNull();
  });
});
