// A stand-in for an Expo project's dev server, for the Device tab's tests and
// scripted runs: nothing is installed and no real project is needed.
//
//   node scripts/lib/standin-expo.mjs [--port 8090] [--root <folder>] [--no-web]
//
// It answers the way the CLI's dev server answers (SDK 54, measured):
//   GET /status            `packager-status:running`, header X-React-Native-Project-Root
//   GET / as a phone       the manifest (header `expo-platform`), slowly (the real one took
//                          13 to 29 s), with extra.expoClient.hostUri built from the host it
//                          was asked on, as Expo's CLI does: asked as localhost, 127.0.0.1
//   GET / in a browser     the web build: here, a page that lays itself out inside its
//                          safe areas and shows its size, pixel ratio, insets, platform,
//                          appearance and whether it is touched
// and prints the CLI's lines (`Metro waiting on exp://…`, `Web is waiting on …`). When its
// port is taken it says so and asks for the next one, as the CLI does, on its own input.
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : fallback;
};
let port = Number(option('--port', '8090'));
const root = resolve(option('--root', process.cwd()));
const web = !args.includes('--no-web');
// Busy like Metro on a first bundle: after its first answer, /status does not answer for this long.
const stallMs = Number(option('--stall-status', '0'));
let stallUntil = 0;

function lanAddress() {
  const found = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return (
    found.find((a) => a.startsWith('192.168.')) ??
    found.find((a) => a.startsWith('10.')) ??
    found[0] ??
    '127.0.0.1'
  );
}

const manifestMs = Number(option('--manifest-ms', '1500'));

/** The host a request was made to, as Expo's CLI reads it: localhost is 127.0.0.1. */
function askedHost(req) {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  return host === '' || host === 'localhost' ? '127.0.0.1' : host;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Stand-in app</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f1ea; --ink: #1d1b16; --head: #2f6f5e; --card: #fffdf8; }
  @media (prefers-color-scheme: dark) { :root { --bg: #15171a; --ink: #ecebe6; --head: #1f4a40; --card: #20242a; } }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--ink); font: 15px/1.4 system-ui, sans-serif; }
  header { background: var(--head); color: #fff; padding: env(safe-area-inset-top) calc(16px + env(safe-area-inset-right)) 12px calc(16px + env(safe-area-inset-left)); }
  header h1 { margin: 8px 0 0; font-size: 22px; }
  main { padding: 16px calc(16px + env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left)); display: grid; gap: 10px; }
  .card { background: var(--card); border-radius: 12px; padding: 12px 14px; }
  .k { opacity: .65; font-size: 13px; }
  .v { font: 600 16px/1.3 ui-monospace, monospace; }
  button { font: inherit; padding: 12px; border-radius: 12px; border: 0; background: var(--head); color: #fff; }
  footer { position: fixed; left: 0; right: 0; bottom: 0; height: calc(34px + env(safe-area-inset-bottom)); background: rgba(47,111,94,.18); }
  #probe { position: fixed; visibility: hidden; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
</style>
</head>
<body>
<header><div class="k">Stand-in app</div><h1>Safe areas</h1></header>
<main>
  <div class="card"><div class="k">Screen</div><div class="v" id="size"></div></div>
  <div class="card"><div class="k">Safe-area insets (top right bottom left)</div><div class="v" id="insets"></div></div>
  <div class="card"><div class="k">Platform · appearance</div><div class="v" id="who"></div></div>
  <button id="tap">Tap: 0</button>
</main>
<footer></footer>
<div id="probe"></div>
<script>
  const probe = document.getElementById('probe');
  const show = () => {
    const s = getComputedStyle(probe);
    document.getElementById('size').textContent = innerWidth + ' x ' + innerHeight + ' @' + devicePixelRatio + 'x';
    document.getElementById('insets').textContent = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v)).join(' ');
    const ua = navigator.userAgent;
    const platform = /iPhone/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : 'desktop';
    document.getElementById('who').textContent = platform + ' · ' + (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') + ' · ' + (matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse');
  };
  let taps = 0;
  document.getElementById('tap').addEventListener('click', (event) => {
    taps++;
    event.target.textContent = 'Tap: ' + taps + (window.__touched ? ' (touch)' : '');
  });
  addEventListener('touchstart', () => { window.__touched = true; }, { passive: true });
  addEventListener('resize', show);
  // The insets can change after the size does (a turn): read again now and then.
  setInterval(show, 500);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', show);
  show();
</script>
</body>
</html>`;

function manifest(address) {
  return {
    id: '00000000-0000-4000-8000-000000000000',
    createdAt: new Date().toISOString(),
    runtimeVersion: 'exposdk:54.0.0',
    launchAsset: {
      key: 'bundle',
      contentType: 'application/javascript',
      url: `http://${address}/node_modules/expo-router/entry.bundle?platform=ios&dev=true`,
    },
    assets: [],
    metadata: {},
    extra: {
      expoClient: { name: 'Stand-in app', slug: 'standin-app', hostUri: address },
      expoGo: { debuggerHost: address, developer: { tool: 'expo-cli' } },
    },
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/status') {
    if (stallMs > 0) {
      if (stallUntil === 0) stallUntil = Date.now() + stallMs;
      else if (Date.now() < stallUntil) return;
    }
    res.writeHead(200, {
      'content-type': 'text/plain',
      // Percent-encoded, as Expo's CLI sends it (measured on SDK 54 on Windows).
      'X-React-Native-Project-Root': encodeURI(root),
    });
    res.end('packager-status:running');
    return;
  }
  if (url.pathname === '/' && typeof req.headers['expo-platform'] === 'string') {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json', 'expo-protocol-version': '0' });
      res.end(JSON.stringify(manifest(`${askedHost(req)}:${port}`)));
    }, manifestMs);
    return;
  }
  if (url.pathname === '/' && web) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
    return;
  }
  if (url.pathname === '/') {
    // No web support: the manifest, as a project without it answers a browser.
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(manifest(`${lanAddress()}:${port}`)));
    return;
  }
  res.writeHead(404);
  res.end();
});

const say = (line) => process.stdout.write(`${line}\n`);

function announce() {
  say('Starting Metro Bundler');
  say(`› Metro waiting on exp://${lanAddress()}:${port}`);
  say('› Scan the QR code above with Expo Go (Android) or the Camera app (iOS)');
  if (web) say(`› Web is waiting on http://localhost:${port}`);
  say('');
  say('Logs for your project will appear below. Press Ctrl+C to exit.');
}

function listen() {
  server.once('listening', announce);
  server.once('error', (error) => {
    // Announced only by the listen that succeeds.
    server.off('listening', announce);
    if (error.code !== 'EADDRINUSE') throw error;
    say(`› Port ${port} is being used by another process`);
    process.stdout.write(`? Use port ${port + 1} instead? › (Y/n) `);
    const input = createInterface({ input: process.stdin });
    input.once('line', (answer) => {
      input.close();
      if (/^n/i.test(answer.trim())) {
        say('› Skipping dev server');
        process.exit(0);
      }
      port += 1;
      listen();
    });
  });
  server.listen(port);
}

say(`Starting project at ${root}`);
if (args.includes('--crash')) {
  // What the CLI does when a package it loads is missing (measured on a real project whose
  // packages were copied incompletely): Node's own report of an uncaught error, exit code 1.
  say('env: load .env');
  const error = new Error(
    `Cannot find module '${join(root, 'node_modules', '@scope', 'core', 'dist', 'core.js')}'`,
  );
  error.code = 'MODULE_NOT_FOUND';
  throw error;
}
listen();
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
