import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Local test pages for the browser, served on 127.0.0.1 only. The same pages
 * are reachable as `localhost` too, which the browser treats as another site
 * (frames from it run in their own process). Nothing here leaves the machine.
 */

export interface TestSite {
  /** `http://127.0.0.1:<port>` */
  readonly origin: string;
  /** The same server as `http://localhost:<port>`: another site. */
  readonly otherOrigin: string;
  close(): Promise<void>;
}

const page = (title: string, body: string, script = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px system-ui;margin:24px;color:#222;background:#fff}button,input,select{font:inherit;margin:4px}
.tip{display:none}.hover:hover+.tip{display:inline}#drop{width:200px;height:80px;border:2px dashed #888;margin-top:12px}</style>
</head><body>${body}<script>${script}</script></body></html>`;

function pages(otherOrigin: string): Record<string, string> {
  return {
    '/forms.html': page(
      'Forms',
      `<h1>Sign up</h1>
<form id="signup">
  <label>Email <input type="email" name="email" autocomplete="email"></label><br>
  <label>Password <input type="password" name="password" autocomplete="new-password"></label><br>
  <label>Plan <select name="plan"><option>Free</option><option>Pro</option><option>Team</option></select></label><br>
  <label><input type="checkbox" name="agree"> I agree</label><br>
  <button type="submit">Create account</button>
</form>
<p id="result"></p>
<form id="search"><label>Search <input type="search" name="q"></label></form>
<p id="searched"></p>
<button type="button" id="buy">Buy now</button>
<button type="button" id="next">Next</button>
<button type="button" id="later">Later</button>
<p id="status"></p>
<a href="/table.html" target="_blank">Open table</a>
<button type="button" id="popup">Popup</button>
<button type="button" class="hover">Hover me</button><span class="tip">Tooltip shown</span>
<label>Attachment <input type="file" name="file"></label>`,
      `const $ = (s) => document.querySelector(s);
$('#signup').addEventListener('submit', (e) => { e.preventDefault();
  const f = new FormData(e.target);
  $('#result').textContent = 'Thanks, ' + f.get('email') + '! Plan ' + f.get('plan') + (f.get('agree') ? ', agreed' : '') + ', password length ' + String(f.get('password')).length; });
$('#search').addEventListener('submit', (e) => { e.preventDefault(); $('#searched').textContent = 'Searched: ' + new FormData(e.target).get('q'); });
$('#buy').onclick = () => { $('#status').textContent = 'Bought'; };
$('#next').onclick = () => { $('#status').textContent = 'Next clicked'; };
$('#later').onclick = () => setTimeout(() => { $('#status').textContent = 'Ready now'; }, 800);
$('#popup').onclick = () => window.open('/table.html');`,
    ),
    '/table.html': page(
      'Table',
      `<h1>Scores</h1><table><thead><tr><th>Name</th><th>Score</th></tr></thead>
<tbody><tr><td>Ada</td><td>3</td></tr><tr><td>Linus</td><td>5</td></tr></tbody></table>`,
    ),
    '/shadow.html': page(
      'Shadow',
      `<h1>Shadow</h1><x-widget></x-widget><p id="out"></p>`,
      `customElements.define('x-widget', class extends HTMLElement { connectedCallback() {
  const root = this.attachShadow({ mode: 'open' });
  const b = document.createElement('button'); b.textContent = 'Shadow button';
  b.onclick = () => { document.querySelector('#out').textContent = 'Shadow clicked'; };
  root.append(b); } });`,
    ),
    '/frames.html': page(
      'Frames',
      `<h1>Frames</h1>
<iframe title="Same site" src="/inner.html?name=Inner" width="400" height="120"></iframe><br>
<iframe title="Other site" src="${otherOrigin}/inner.html?name=Cross" width="400" height="120" style="margin-top:40px"></iframe>`,
    ),
    '/inner.html': page(
      'Inner',
      `<button type="button" id="b"></button><p id="o"></p>`,
      `const name = new URLSearchParams(location.search).get('name') || 'Inner';
document.querySelector('#b').textContent = name + ' button';
document.querySelector('#b').onclick = () => { document.querySelector('#o').textContent = name + ' clicked'; };`,
    ),
    '/spa.html': page(
      'Single page',
      `<h1>Items</h1><ul id="list"></ul><button type="button" id="again">Re-render</button>`,
      `const render = () => { const list = document.querySelector('#list'); list.replaceChildren();
  for (const name of ['Alpha', 'Beta']) { const li = document.createElement('li'); const b = document.createElement('button');
    b.textContent = 'Open ' + name; li.append(b); list.append(li); } };
render(); document.querySelector('#again').onclick = render;`,
    ),
    '/drag.html': page(
      'Drag',
      `<h1>Board</h1><div id="card" draggable="true" role="button" tabindex="0" aria-label="Card" style="width:120px;padding:8px;border:1px solid #444">Card</div>
<div id="drop" aria-label="Done column" role="region" tabindex="0"></div><p id="dropped"></p>`,
      `document.querySelector('#card').addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'card'));
const d = document.querySelector('#drop');
d.addEventListener('dragover', (e) => e.preventDefault());
d.addEventListener('drop', (e) => { e.preventDefault(); document.querySelector('#dropped').textContent = 'Dropped ' + e.dataTransfer.getData('text/plain'); });`,
    ),
    '/long.html': page(
      'Long',
      `<h1>Top</h1><div style="height:3000px"></div><button type="button">Bottom button</button><p>Bottom marker</p>`,
    ),
    '/anim.html': page(
      'Moving',
      `<h1>Moving</h1><div id="box" style="width:120px;height:120px;background:#36c"></div><p id="n">0</p>`,
      `let n = 0; const box = document.querySelector('#box'); const out = document.querySelector('#n');
const step = () => { n++; box.style.transform = 'translateX(' + (n % 400) + 'px) rotate(' + n + 'deg)'; out.textContent = String(n); requestAnimationFrame(step); };
requestAnimationFrame(step);`,
    ),
    '/perms.html': page(
      'Permissions',
      `<h1>Permissions</h1><p id="camera">camera: pending</p><p id="geo">geolocation: pending</p><p id="notify">notifications: pending</p>`,
      `const set = (id, text) => { document.getElementById(id).textContent = id + ': ' + text; };
navigator.mediaDevices.getUserMedia({ video: true }).then(() => set('camera', 'granted'), (e) => set('camera', e.name));
navigator.geolocation.getCurrentPosition(() => set('geo', 'granted'), (e) => set('geo', 'denied ' + e.code));
Notification.requestPermission().then((r) => set('notify', r));`,
    ),
  };
}

export async function serveTestSite(): Promise<TestSite> {
  let all: Record<string, string> = {};
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const body = all[path];
    if (body === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const otherOrigin = `http://localhost:${port}`;
  all = pages(otherOrigin);
  return {
    origin,
    otherOrigin,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
