import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import type { FilesChanged } from '../../shared/files';
import { RpcClient } from '../../shared/rpc/client';
import { RpcError } from '../../shared/rpc/errors';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { type Kernel, startKernel } from '../kernel/kernel';

/**
 * The files domain booted in a real host kernel and driven over RPC, the way a
 * window would. Everything happens inside the sandbox's temp folder. There is
 * no app window process here, so the recycle bin, Explorer and default apps
 * answer `files.unavailable`.
 */

let box: Sandbox;
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
const stops: (() => Promise<void>)[] = [];

beforeAll(() => {
  box = sandbox();
  process.env.GIT_CONFIG_GLOBAL = box.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = saved.global;
  if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem;
  box.cleanup();
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function boot(): Promise<{ kernel: Kernel; client: RpcClient<Contract> }> {
  const dataDir = join(box.dir, `data-${stops.length}-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
  const kernel = await startKernel({ dataDir, log: silent });
  stops.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 20_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return { kernel, client };
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcError) return error.code;
    throw error;
  }
  throw new Error('expected the call to fail');
}

let counter = 0;
/** A repository with ignored files and heavy folders, opened as a project. */
async function project(client: RpcClient<Contract>): Promise<string> {
  const repo = box.repo(`repo-${counter++}`);
  box.write(repo, '.gitignore', 'dist/\n*.log\nnode_modules/\n');
  box.write(repo, 'dist/bundle.js', 'bundle\n');
  box.write(repo, 'debug.log', 'log\n');
  box.write(repo, 'node_modules/pkg/index.js', 'module.exports = 1;\n');
  box.write(repo, 'src/service.ts', 'export {};\n');
  box.write(repo, 'src/services/deep/cool.ts', 'export {};\n');
  box.write(repo, 'notes/untracked.md', '# untracked\n');
  await client.call('projects.add', { path: repo, name: null });
  return repo;
}

describe('files over RPC', { timeout: 60_000 }, () => {
  it('reaches the folders of projects only, one level at a time, flagging ignored and heavy entries', async () => {
    const { client } = await boot();
    const repo = await project(client);
    expect(await client.call('files.roots')).toContain(repo);

    const listing = await client.call('files.list', { path: repo });
    expect(listing.repository).toBe(true);
    const byName = new Map(listing.entries.map((entry) => [entry.name, entry]));
    expect(listing.entries.map((entry) => entry.name)).toEqual([
      '.git',
      'dist',
      'node_modules',
      'notes',
      'src',
      '.gitignore',
      'debug.log',
      'README.md',
    ]);
    expect(byName.get('dist')).toMatchObject({ kind: 'dir', ignored: true, heavy: false });
    expect(byName.get('node_modules')).toMatchObject({ kind: 'dir', ignored: true, heavy: true });
    expect(byName.get('.git')).toMatchObject({ ignored: true, heavy: true });
    expect(byName.get('debug.log')).toMatchObject({ kind: 'file', ignored: true, size: 4 });
    expect(byName.get('README.md')).toMatchObject({ kind: 'file', ignored: false });
    expect(byName.get('src')?.path).toBe(join(repo, 'src'));

    const src = await client.call('files.list', { path: join(repo, 'src') });
    expect(src.entries.map((entry) => entry.name)).toEqual(['services', 'app.ts', 'service.ts']);
  });

  it('refuses every way out of an open folder', async () => {
    const { client } = await boot();
    const repo = await project(client);
    const outside = join(box.dir, `outside-${counter++}`);
    box.write(outside, 'secret.txt', 'secret\n');
    symlinkSync(outside, join(repo, 'escape'), 'junction');

    const refused = async (path: string): Promise<string> =>
      failure(client.call('files.read', { path }));
    expect(await refused(join(outside, 'secret.txt'))).toBe('files.outside_root');
    expect(await refused(`${repo}\\..\\${outside.split('\\').pop()}\\secret.txt`)).toBe(
      'files.outside_root',
    );
    expect(await refused(join(repo, 'escape', 'secret.txt'))).toBe('files.outside_root');
    expect(await refused('README.md')).toBe('files.invalid_path');
    expect(await refused(`\\\\?\\${join(repo, 'README.md')}`)).toBe('files.invalid_path');
    expect(await refused(`\\\\.\\${join(repo, 'README.md')}`)).toBe('files.invalid_path');
    expect(await refused(`${join(repo, 'README.md')}:hidden`)).toBe('files.invalid_path');
    expect(await failure(client.call('files.list', { path: box.dir }))).toBe('files.outside_root');
    expect(
      await failure(client.call('files.write', { path: join(outside, 'x.txt'), text: 'x' })),
    ).toBe('files.outside_root');
    expect(await failure(client.call('files.list', { path: 42 as unknown as string }))).toBe(
      'invalid_params',
    );

    // Paths printed in a terminal resolve against its folder, with their position.
    expect(
      await client.call('files.resolve', { base: join(repo, 'src'), path: 'app.ts:3:5' }),
    ).toMatchObject({ entry: { path: join(repo, 'src', 'app.ts') }, line: 3, column: 5 });
    expect(
      await client.call('files.resolve', { base: repo, path: 'src\\app.ts(7,2)' }),
    ).toMatchObject({ line: 7, column: 2 });
    expect(
      await client.call('files.resolve', { base: repo, path: '..\\..\\secret.txt' }),
    ).toBeNull();
    expect(await client.call('files.resolve', { base: repo, path: 'missing.ts:1' })).toBeNull();
  });

  it('reads text in its encoding, tells binary and large files apart, and reads images', async () => {
    const { client } = await boot();
    const repo = await project(client);
    const file = (name: string, bytes: Buffer | string): string => {
      box.write(repo, name, bytes);
      return join(repo, name);
    };
    const read = (path: string, force?: boolean) => client.call('files.read', { path, force });

    expect(await read(file('utf8.txt', 'héllo\r\nworld\r\n'))).toMatchObject({
      kind: 'text',
      text: 'héllo\r\nworld\r\n',
      encoding: 'utf8',
      eol: '\r\n',
    });
    expect(
      await read(
        file('bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('ok\n')])),
      ),
    ).toMatchObject({ text: 'ok\n', encoding: 'utf8bom', eol: '\n' });
    expect(
      await read(
        file(
          'wide.txt',
          Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('wide ✓', 'utf16le')]),
        ),
      ),
    ).toMatchObject({ text: 'wide ✓', encoding: 'utf16le' });
    expect(
      await read(file('legacy.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]))),
    ).toMatchObject({
      text: 'café €',
      encoding: 'windows1252',
    });
    expect(
      await read(
        file('image.bin', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 1, 2, 0, 0])),
      ),
    ).toMatchObject({ kind: 'binary', size: 12 });

    const large = file('large.txt', 'x'.repeat(6 * 1024 * 1024));
    expect(await read(large)).toMatchObject({ kind: 'tooLarge', size: 6 * 1024 * 1024 });
    expect(await read(large, true)).toMatchObject({ kind: 'text', encoding: 'utf8' });
    expect(await failure(read(join(repo, 'src')))).toBe('files.is_directory');
    expect(await failure(read(join(repo, 'nope.txt')))).toBe('files.not_found');

    const png = file('dot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(await client.call('files.readImage', { path: png })).toEqual({
      dataUrl: 'data:image/png;base64,iVBORw==',
      mime: 'image/png',
      size: 4,
    });
    expect(await failure(client.call('files.readImage', { path: join(repo, 'README.md') }))).toBe(
      'files.not_image',
    );
  });

  it('writes atomically in the file’s encoding and refuses to overwrite a newer file', async () => {
    const { client } = await boot();
    const repo = await project(client);
    const path = join(repo, 'src', 'new.txt');
    const written = await client.call('files.write', { path, text: 'one\n' });
    expect(written).toMatchObject({ name: 'new.txt', kind: 'file', size: 4 });
    expect(readFileSync(path, 'utf8')).toBe('one\n');

    const again = await client.call('files.write', {
      path,
      text: 'two ✓\n',
      encoding: 'utf16le',
      expectedMtime: written.mtime,
    });
    expect([...readFileSync(path).subarray(0, 2)]).toEqual([0xff, 0xfe]);
    expect(await client.call('files.read', { path })).toMatchObject({
      text: 'two ✓\n',
      encoding: 'utf16le',
    });
    expect(
      await failure(
        client.call('files.write', { path, text: 'three', expectedMtime: again.mtime - 5000 }),
      ),
    ).toBe('files.changed_on_disk');
    expect(
      await failure(client.call('files.write', { path, text: '😀', encoding: 'windows1252' })),
    ).toBe('files.unencodable');
    expect(readdirSync(join(repo, 'src')).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(await failure(client.call('files.write', { path: repo, text: 'x' }))).toBe(
      'files.is_directory',
    );
  });

  it('creates and renames, with Windows naming rules; the recycle bin and Explorer need the app window', async () => {
    const { client } = await boot();
    const repo = await project(client);
    expect(
      await client.call('files.create', { path: join(repo, 'docs'), kind: 'dir' }),
    ).toMatchObject({
      kind: 'dir',
    });
    expect(
      await client.call('files.create', { path: join(repo, 'docs', 'a.md'), kind: 'file' }),
    ).toMatchObject({ kind: 'file', size: 0 });
    expect(
      await failure(
        client.call('files.create', { path: join(repo, 'docs', 'a.md'), kind: 'file' }),
      ),
    ).toBe('files.exists');
    for (const name of ['con', 'NUL.txt', 'a?b', 'trailing.', 'lpt1']) {
      expect(
        await failure(
          client.call('files.create', { path: join(repo, 'docs', name), kind: 'file' }),
        ),
      ).toBe('files.invalid_name');
    }
    expect(
      await client.call('files.rename', {
        from: join(repo, 'docs', 'a.md'),
        to: join(repo, 'docs', 'A.md'),
      }),
    ).toMatchObject({ name: 'A.md' });
    expect(readdirSync(join(repo, 'docs'))).toEqual(['A.md']);
    expect(
      await failure(
        client.call('files.rename', {
          from: join(repo, 'docs', 'A.md'),
          to: join(repo, 'README.md'),
        }),
      ),
    ).toBe('files.exists');
    expect(await failure(client.call('files.rename', { from: repo, to: `${repo}-x` }))).toBe(
      'files.is_root',
    );
    expect(await failure(client.call('files.trash', { path: repo }))).toBe('files.is_root');
    expect(await failure(client.call('files.trash', { path: join(repo, 'docs', 'A.md') }))).toBe(
      'files.unavailable',
    );
    expect(statSync(join(repo, 'docs', 'A.md')).isFile()).toBe(true);
    expect(await failure(client.call('files.reveal', { path: join(repo, 'docs') }))).toBe(
      'files.unavailable',
    );
    box.write(repo, 'run.cmd', '@echo off\n');
    expect(await failure(client.call('files.openDefault', { path: join(repo, 'run.cmd') }))).toBe(
      'files.runnable',
    );
  });

  it('searches file paths fuzzily: tracked and untracked files, never ignored ones', async () => {
    const { client } = await boot();
    const repo = await project(client);
    const search = (query: string, limit?: number) =>
      client.call('files.search', { root: repo, query, limit });

    const service = await search('service');
    expect(service.results[0]?.path).toBe('src/service.ts');
    expect(service.results.map((result) => result.path)).toContain('src/services/deep/cool.ts');
    expect((await search('untrk')).results[0]?.path).toBe('notes/untracked.md');
    expect((await search('bundle')).results).toEqual([]);
    expect((await search('index')).results).toEqual([]);
    const all = await search('', 2);
    expect(all.results).toHaveLength(2);
    expect(all.truncated).toBe(true);
    const app = (await search('sapp')).results[0];
    expect(app?.path).toBe('src/app.ts');
    expect(app?.matches).toEqual([0, 4, 5, 6]);

    // A folder that is no repository is walked, skipping heavy folders.
    const plain = join(box.dir, `plain-${counter++}`);
    box.write(plain, 'docs/guide.md', '# guide\n');
    box.write(plain, 'node_modules/guide/index.js', '');
    await client.call('projects.add', { path: plain, name: null });
    const walked = await client.call('files.search', { root: plain, query: 'guide' });
    expect(walked.results.map((result) => result.path)).toEqual(['docs/guide.md']);
  });

  it('watches a folder while someone holds a lease, coalescing changes and leaving heavy folders out', async () => {
    const { client } = await boot();
    const repo = await project(client);
    const changes: FilesChanged[] = [];
    const off = client.on('files.changed', (change) => changes.push(change));
    const lease = await client.call('files.watch', { path: repo });
    expect(lease.ttlMs).toBeGreaterThan(10_000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    writeFileSync(join(repo, 'node_modules', 'pkg', 'index.js'), 'changed');
    writeFileSync(join(repo, 'src', 'watched.ts'), 'a');
    writeFileSync(join(repo, 'src', 'watched.ts'), 'b');
    const started = Date.now();
    while (!changes.some((change) => change.paths.includes('src/watched.ts'))) {
      if (Date.now() - started > 5000) throw new Error('no change reported');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const paths = changes.flatMap((change) => change.paths);
    expect(changes[0]?.root).toBe(repo);
    expect(paths.filter((path) => path === 'src/watched.ts')).toHaveLength(1);
    expect(paths.some((path) => path.startsWith('node_modules'))).toBe(false);

    await client.call('files.unwatch', { id: lease.id });
    const count = changes.length;
    writeFileSync(join(repo, 'src', 'after.ts'), 'c');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(changes).toHaveLength(count);
    off();
  });

  it('lists the editors it finds without starting any', async () => {
    const { client } = await boot();
    const found = await client.call('files.editors');
    expect(Array.isArray(found.editors)).toBe(true);
    for (const editor of found.editors) {
      expect(editor.path).toMatch(/^[A-Za-z]:\\/);
      expect(editor.label).not.toBe('');
    }
    expect(found.defaultId).toBe(found.editors[0]?.id ?? null);
  });
});
