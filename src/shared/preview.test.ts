import { describe, expect, it } from 'vitest';
import {
  addressesIn,
  choosePage,
  choosePageFile,
  isPageAnswer,
  isShownFile,
  readWebProject,
  toolOf,
} from './preview';

const urls = (output: string): string[] => addressesIn(output).map((item) => item.url);
const ESC = '\u001b';

/*
 * What the common web tools print when their dev server is up, as they write it
 * (colors included where the tool colors its address).
 */
describe('addressesIn', () => {
  it('reads the colored address a Vite server prints, with its port in bold', () => {
    const output = [
      '',
      `  ${ESC}[32m${ESC}[1mVITE${ESC}[22m v5.4.10${ESC}[39m  ${ESC}[2mready in ${ESC}[0m${ESC}[1m312${ESC}[22m${ESC}[2m${ESC}[0m ms${ESC}[22m`,
      '',
      `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mLocal${ESC}[22m:   ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m`,
      `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mNetwork${ESC}[22m${ESC}[2m: use ${ESC}[22m${ESC}[1m--host${ESC}[22m${ESC}[2m to expose${ESC}[22m`,
    ].join('\n');
    expect(urls(output)).toEqual(['http://localhost:5173/']);
  });

  it('reads the frameworks that print a local line and a network line', () => {
    const next = [
      '  ▲ Next.js 15.0.3',
      '  - Local:        http://localhost:3000',
      '  - Network:      http://192.168.1.5:3000',
      '',
      ' ✓ Starting...',
      ' ✓ Ready in 1350ms',
    ].join('\n');
    expect(urls(next)).toEqual(['http://localhost:3000/']);
    const astro = [
      ' astro  v4.16.7 ready in 207 ms',
      '',
      '┃ Local    http://localhost:4321/',
      '┃ Network  use --host to expose',
    ].join('\n');
    expect(urls(astro)).toEqual(['http://localhost:4321/']);
    const scripts = [
      'Compiled successfully!',
      '',
      'You can now view shop in the browser.',
      '',
      '  Local:            http://localhost:3000',
      '  On Your Network:  http://192.168.1.5:3000',
    ].join('\n');
    expect(urls(scripts)).toEqual(['http://localhost:3000/']);
  });

  it('reads servers that print an address of every interface or of loopback only', () => {
    expect(urls('Serving HTTP on :: port 8000 (http://[::]:8000/) ...')).toEqual([
      'http://localhost:8000/',
    ]);
    expect(urls('Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...')).toEqual([
      'http://localhost:8000/',
    ]);
    const httpServer = [
      'Starting up http-server, serving ./',
      'Available on:',
      '  http://192.168.1.5:8080',
      '  http://127.0.0.1:8080',
      'Hit CTRL-C to stop the server',
    ].join('\n');
    expect(urls(httpServer)).toEqual(['http://localhost:8080/']);
    const webpack = '<i> [webpack-dev-server] Loopback: http://localhost:8080/, http://[::1]:8080/';
    expect(urls(webpack)).toEqual(['http://localhost:8080/']);
    expect(urls('Server running at http://localhost:1234')).toEqual(['http://localhost:1234/']);
    const boxed = [
      '   │   - Local:    http://localhost:3000    │',
      '   │   - Network:  http://192.168.1.5:3000  │',
    ].join('\n');
    expect(urls(boxed)).toEqual(['http://localhost:3000/']);
  });

  it('reads a port said in words, and keeps a printed path', () => {
    expect(urls('Example app listening on port 3000')).toEqual(['http://localhost:3000/']);
    expect(urls('Server listening on port: 8081')).toEqual(['http://localhost:8081/']);
    expect(urls('open http://127.0.0.1:4000/docs/.')).toEqual(['http://localhost:4000/docs/']);
    expect(
      urls(
        '** Angular Live Development Server is listening on localhost:4200, open your browser on http://localhost:4200/ **',
      ),
    ).toEqual(['http://localhost:4200/']);
  });

  it('never takes a port the line says someone else holds', () => {
    const vite = [
      'Port 5173 is in use, trying another one...',
      '  ➜  Local:   http://localhost:5174/',
    ].join('\n');
    expect(urls(vite)).toEqual(['http://localhost:5174/']);
    expect(urls('Something is already running on port 3000.')).toEqual([]);
    expect(urls('Error: listen EADDRINUSE: address already in use :::3000')).toEqual([]);
  });

  it('finds nothing in output without a local address', () => {
    expect(urls('npm install\nadded 12 packages in 2s')).toEqual([]);
    expect(urls('See https://example.org/docs')).toEqual([]);
  });
});

describe('choosing among several servers', () => {
  it('takes the one that answers / with a page, in the order given', () => {
    expect(
      choosePage([
        { url: 'http://localhost:4000/', answer: 'other' },
        { url: 'http://localhost:5173/', answer: 'page' },
        { url: 'http://localhost:3000/', answer: 'page' },
      ]),
    ).toBe('http://localhost:5173/');
    expect(
      choosePage([
        { url: 'http://localhost:4000/', answer: 'other' },
        { url: 'http://localhost:9000/', answer: null },
      ]),
    ).toBeNull();
  });

  it('counts HTML and redirects as pages, data as not', () => {
    expect(isPageAnswer(200, 'text/html; charset=utf-8')).toBe(true);
    expect(isPageAnswer(302, null)).toBe(true);
    expect(isPageAnswer(200, 'application/json')).toBe(false);
    expect(isPageAnswer(404, 'text/html')).toBe(false);
  });
});

describe('web projects', () => {
  const folder = (
    manifest: unknown,
    names: string[] = ['package.json'],
    appJson: unknown = null,
  ) => ({
    root: 'D:/work/site',
    manifest,
    appJson,
    names,
  });

  it('knows the dev scripts of the common web tools', () => {
    expect(
      readWebProject(folder({ name: 'shop', scripts: { dev: 'vite', build: 'vite build' } })),
    ).toMatchObject({
      name: 'shop',
      script: 'dev',
      tool: 'vite',
      refreshes: true,
    });
    expect(readWebProject(folder({ scripts: { dev: 'next dev --turbo' } }))?.tool).toBe('next');
    expect(readWebProject(folder({ scripts: { start: 'react-scripts start' } }))?.tool).toBe(
      'react-scripts',
    );
    expect(readWebProject(folder({ scripts: { serve: 'http-server -c-1' } }))).toMatchObject({
      tool: 'http-server',
      refreshes: false,
    });
  });

  it('takes a script of its own beside a page at the root', () => {
    expect(
      readWebProject(
        folder({ scripts: { dev: 'node server.js' } }, ['package.json', 'index.html', 'server.js']),
      ),
    ).toMatchObject({ script: 'dev', command: 'node server.js', tool: null, refreshes: false });
    expect(
      readWebProject(folder({ scripts: { dev: 'node server.js' } }, ['package.json', 'server.js'])),
    ).toBeNull();
  });

  it('is not a web project: an Expo app, a library, a build-only script', () => {
    const expo = folder(
      { dependencies: { expo: '54.0.0' }, scripts: { web: 'expo start --web' } },
      ['package.json', 'app.json'],
      { expo: { name: 'a' } },
    );
    expect(readWebProject(expo)).toBeNull();
    expect(readWebProject(folder({ name: 'lib', scripts: { test: 'vitest' } }))).toBeNull();
    expect(toolOf('vite build')).toBeNull();
    expect(toolOf('tsc && vite build')).toBeNull();
    expect(toolOf('vite build --watch')).toBeNull();
    expect(toolOf('npm run build && vite preview')).toBeNull();
    expect(toolOf('turbo run dev')).toBeNull();
  });
});

describe('page files', () => {
  it('prefers an index page, the shallowest, else the last one written', () => {
    expect(choosePageFile(['about.html', 'site/index.html', 'index.html'])).toBe('index.html');
    expect(choosePageFile(['a.html', 'b.htm'])).toBe('b.htm');
    expect(choosePageFile(['styles.css'])).toBeNull();
  });

  it('tells what a browser shows from notes and settings', () => {
    expect(isShownFile('src/App.tsx')).toBe(true);
    expect(isShownFile('styles.css')).toBe(true);
    expect(isShownFile('README.md')).toBe(false);
    expect(isShownFile('pnpm-lock.yaml')).toBe(false);
    expect(isShownFile('src/app.test.ts')).toBe(false);
    expect(isShownFile('.env')).toBe(false);
  });
});
