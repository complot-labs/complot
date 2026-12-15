/**
 * Cursor's update done by the app (`unpack.ts`) against a loopback stand-in of the maker: an
 * install script that names a version and a download folder, and a package built here with
 * Windows' own `tar.exe`. Nothing leaves this computer and nothing of a real install is touched.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classify } from './classify';
import { packageUrl, scriptFacts, startLaunch, startUnpack } from './unpack';

const OLD = '2026.09.02-c22c1a3';
const NEW = '2026.12.20-abc1234';
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

let scratch: string;
let server: Server;
let base: string;
/** What each address answers: a body, a status, or a reply held open. */
const answers = new Map<string, { status?: number; body?: Buffer | string; hold?: boolean }>();

/** A package as the maker ships it: `dist-package` with the program in it. */
function zipOf(name: string, files: Record<string, string>): Buffer {
  const dir = join(scratch, 'build', name);
  rmSync(dir, { recursive: true, force: true });
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  const zip = join(scratch, 'build', `${name}.zip`);
  rmSync(zip, { force: true });
  execFileSync(TAR, ['-a', '-c', '-f', zip, '-C', dir, '.'], { windowsHide: true });
  return readFileSync(zip);
}

/** An install as Cursor's installer leaves it: launchers beside `versions\<old>`. */
function install(): string {
  const root = mkdtempSync(join(scratch, 'root-'));
  mkdirSync(join(root, 'versions', OLD), { recursive: true });
  writeFileSync(join(root, 'versions', OLD, 'index.js'), '// old');
  writeFileSync(join(root, 'agent.cmd'), '@echo off');
  return root;
}

function script(version = NEW): string {
  return [
    `$downloadUrl = '${base}/lab/${version}/'`,
    `$version = '${version}'`,
    'function Get-Architecture { }',
  ].join('\n');
}

const zipPath = (version = NEW) => `/lab/${version}/windows/x64/agent-cli-package.zip`;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'complot-unpack-'));
  server = createServer((request, response) => {
    const answer = answers.get(request.url ?? '');
    if (answer === undefined) {
      response.writeHead(404).end();
      return;
    }
    if (answer.hold === true) {
      // Half the package, then nothing: a download that hangs.
      response.writeHead(200, { 'content-length': String(4_000_000) });
      response.write(Buffer.alloc(1_000_000));
      return;
    }
    const body = answer.body ?? '';
    response.writeHead(answer.status ?? 200, { 'content-length': String(Buffer.byteLength(body)) });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(scratch, { recursive: true, force: true });
});

function steps(root: string) {
  return { kind: 'cursor', script: `${base}/install`, root, arch: 'x64' } as const;
}

describe.skipIf(process.platform !== 'win32')(
  'Cursor updated by unpacking the maker’s package',
  () => {
    it('reads the version and the download folder the maker’s script names', () => {
      expect(scriptFacts(script())).toEqual({ version: NEW, downloadUrl: `${base}/lab/${NEW}/` });
      expect(scriptFacts('Write-Host hi')).toEqual({ version: null, downloadUrl: null });
      expect(packageUrl('https://downloads.example/lab/x/', 'arm64')).toBe(
        'https://downloads.example/lab/x/windows/arm64/agent-cli-package.zip',
      );
    });

    it('puts the new version beside the old one, with the bytes as they arrive, and leaves the launchers', async () => {
      const root = install();
      answers.set('/install', { body: script() });
      answers.set(zipPath(), {
        body: zipOf('good', {
          'dist-package/index.js': '// new',
          'dist-package/node.exe': 'MZ',
          'dist-package/lib/part.js': 'x'.repeat(200_000),
        }),
      });
      const seen: number[] = [];
      const run = startUnpack(steps(root), { onProgress: (percent) => seen.push(percent) });
      const end = await run.ended;
      expect(end, run.output()).toEqual({ code: 0, how: 'exit', error: null });
      expect(readFileSync(join(root, 'versions', NEW, 'index.js'), 'utf8')).toBe('// new');
      expect(existsSync(join(root, 'versions', OLD, 'index.js'))).toBe(true);
      expect(readFileSync(join(root, 'agent.cmd'), 'utf8')).toBe('@echo off');
      expect(readdirSync(join(root, 'versions')).sort()).toEqual([OLD, NEW].sort());
      expect(seen.at(-1)).toBe(100);
      expect(seen).toEqual([...seen].sort((a, b) => a - b));
      expect(run.output()).toContain(`Downloading ${base}${zipPath()}`);
      expect(run.output().trim().split('\n').at(-1)).toBe(
        `Installed ${NEW} in ${join(root, 'versions', NEW)}`,
      );
    });

    it('says the address and the status when the package is not there, and leaves nothing', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.21-0000001') });
      const run = startUnpack(steps(root));
      const end = await run.ended;
      expect(end).toEqual({ code: 1, how: 'exit', error: null });
      expect(run.output().trim().split('\n').at(-1)).toBe(`${new URL(base).host} answered 404`);
      expect(readdirSync(join(root, 'versions'))).toEqual([OLD]);
    });

    it('says what tar.exe said, and ends with its code, when the package does not unpack', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.22-0000002') });
      answers.set(zipPath('2026.12.22-0000002'), { body: 'not a zip at all' });
      const run = startUnpack(steps(root));
      const end = await run.ended;
      expect(end.how).toBe('exit');
      expect(end.code).not.toBe(0);
      expect(run.output()).toMatch(/tar\.exe exited with code \d+/);
      expect(readdirSync(join(root, 'versions'))).toEqual([OLD]);
    });

    it('refuses a package with no program in it', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.23-0000003') });
      answers.set(zipPath('2026.12.23-0000003'), {
        body: zipOf('empty', { 'other/readme.txt': 'hi' }),
      });
      const run = startUnpack(steps(root));
      expect((await run.ended).code).toBe(1);
      expect(run.output().trim().split('\n').at(-1)).toBe(
        'The package holds no dist-package with index.js and node.exe',
      );
      expect(readdirSync(join(root, 'versions'))).toEqual([OLD]);
    });

    it('names the network error, which the card reads as no connection', async () => {
      const root = install();
      const closed = createServer();
      await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
      const port = (closed.address() as AddressInfo).port;
      await new Promise<void>((resolve) => closed.close(() => resolve()));
      const run = startUnpack({ ...steps(root), script: `http://127.0.0.1:${port}/install` });
      const end = await run.ended;
      expect(end.code).toBe(1);
      expect(run.output()).toMatch(/ECONNREFUSED/);
      const failure = classify(
        { end, output: run.output(), launch: { file: TAR, args: [] }, folder: root, limitMs: 1 },
        () => true,
      );
      expect(failure).toEqual({ kind: 'network', code: 1 });
    });

    it('stops at once when asked, and leaves nothing half-written', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.24-0000004') });
      answers.set(zipPath('2026.12.24-0000004'), { hold: true });
      const seen: number[] = [];
      const run = startUnpack(steps(root), { onProgress: (percent) => seen.push(percent) });
      await expect.poll(() => seen.at(-1), { timeout: 10_000 }).toBe(25);
      await run.stop();
      expect(await run.ended).toEqual({ code: null, how: 'stopped', error: null });
      expect(readdirSync(join(root, 'versions'))).toEqual([OLD]);
    });

    it('stops at its limit like any update', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.25-0000005') });
      answers.set(zipPath('2026.12.25-0000005'), { hold: true });
      const run = startUnpack(steps(root), { limitMs: 1500 });
      expect(await run.ended).toEqual({ code: null, how: 'timeout', error: null });
      expect(readdirSync(join(root, 'versions'))).toEqual([OLD]);
    });
    it('takes the app’s own steps when the launch carries them, never the tool’s command', async () => {
      const root = install();
      answers.set('/install', { body: script('2026.12.26-0000006') });
      answers.set(zipPath('2026.12.26-0000006'), {
        body: zipOf('launch', { 'dist-package/index.js': '// six', 'dist-package/node.exe': 'MZ' }),
      });
      const run = startLaunch({
        file: join(root, 'agent.cmd'),
        args: ['update'],
        unpack: steps(root),
      });
      expect((await run.ended).code, run.output()).toBe(0);
      expect(run.output().split('\n')[0]).toBe(`Reading ${base}/install`);
      expect(existsSync(join(root, 'versions', '2026.12.26-0000006', 'index.js'))).toBe(true);
    });
  },
);
