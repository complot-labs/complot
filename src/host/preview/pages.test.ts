import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fileOfRequest, PageServers, typeOf } from './pages';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const task of cleanup.splice(0).reverse()) task();
});

function site(): string {
  const root = mkdtempSync(join(tmpdir(), 'complot-preview-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, 'index.html'),
    '<!doctype html><link rel="stylesheet" href="/style.css"><script type="module" src="./app.js"></script>',
  );
  writeFileSync(join(root, 'style.css'), 'body { margin: 0 }');
  writeFileSync(
    join(root, 'app.js'),
    'import { name } from "./lib/name.js"; document.title = name;',
  );
  mkdirSync(join(root, 'lib'));
  writeFileSync(join(root, 'lib', 'name.js'), 'export const name = "Shop";');
  writeFileSync(join(root, '.env'), 'TOKEN=secret');
  return root;
}

function get(
  url: string,
  path: string,
  method = 'GET',
): Promise<{ status: number; type: string; body: string }> {
  const { port, hostname } = new URL(url);
  return new Promise((resolve, reject) => {
    // A raw path: the client must not tidy `..` away before the server sees it.
    const req = request({ host: hostname, port: Number(port), path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          type: String(res.headers['content-type'] ?? ''),
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

describe('PageServers', () => {
  it('serves a folder on loopback with its relative files and modules typed', async () => {
    const root = site();
    const servers = new PageServers();
    cleanup.push(() => servers.close());
    const url = await servers.urlOf(root, join(root, 'index.html'));
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await get(url, '/');
    expect(page.status).toBe(200);
    expect(page.type).toMatch(/^text\/html/);
    // A module script is refused by the page unless it comes as JavaScript.
    expect((await get(url, '/app.js')).type).toMatch(/^text\/javascript/);
    expect((await get(url, '/lib/name.js')).body).toContain('Shop');
    expect((await get(url, '/style.css')).type).toMatch(/^text\/css/);
    expect((await get(url, '/style.css', 'HEAD')).body).toBe('');
    // Another page of the same folder is on the same server.
    expect(await servers.urlOf(root, join(root, 'lib', 'name.js'))).toBe(`${url}lib/name.js`);
  });

  it('serves nothing outside the folder, nothing hidden, nothing but reads', async () => {
    const root = site();
    const servers = new PageServers();
    cleanup.push(() => servers.close());
    const url = await servers.urlOf(root, join(root, 'index.html'));
    expect((await get(url, '/.env')).status).toBe(404);
    expect((await get(url, '/../outside.txt')).status).toBe(404);
    expect((await get(url, '/%2e%2e/%2e%2e/windows/win.ini')).status).toBe(404);
    expect((await get(url, '/C:%5CWindows%5Cwin.ini')).status).toBe(404);
    expect((await get(url, '/missing.html')).status).toBe(404);
    expect((await get(url, '/', 'POST')).status).toBe(405);
  });

  it('reads paths of a request and types of files', () => {
    expect(fileOfRequest('D:/site', '/a/b.html?x=1#top')).toBe(join('D:/site', 'a', 'b.html'));
    expect(fileOfRequest('D:/site', '/a/../b')).toBeNull();
    expect(fileOfRequest('D:/site', '/%E0%A4%A')).toBeNull();
    expect(typeOf('a.MJS')).toMatch(/javascript/);
    expect(typeOf('a.unknown')).toBe('application/octet-stream');
  });
});
