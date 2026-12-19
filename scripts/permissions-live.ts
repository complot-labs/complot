/**
 * When an agent asks, checked in the real built app with OpenCode on a free model, in a
 * scratch home (every home variable moved). The chief of staff, browser on at the ordinary
 * level, has a new agent look something up on a stand-in site, then send the site's contact
 * form (`permissionsTestHook`). The site is served on 127.0.0.1 under a made-up name
 * (`facts.test`), so it reads as a site, not as the person's own local server. Prints every
 * card shown, by step: looking should show none, sending one.
 *
 *   node scripts/permissions-live.ts --model <part of a free model's id> [--no-build] [--out file.json]
 *
 * Spends free model turns only: run it by hand, never from a test.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'permissions-'));
const out = resolve(values.out ?? join(ROOT, '.tmp', `permissions-${Date.now()}.json`));
rmSync(out, { force: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

const home = join(work, 'home');
const homeEnv: Record<string, string> = {
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  XDG_DATA_HOME: join(home, '.local', 'share'),
  XDG_CACHE_HOME: join(home, '.cache'),
  XDG_STATE_HOME: join(home, '.local', 'state'),
};
for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });

// The stand-in site: a page to read, and a contact form whose button sends.
const sent: string[] = [];
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0];
  response.setHeader('content-type', 'text/html; charset=utf-8');
  if (request.method === 'POST' && path === '/contact') {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      sent.push(body);
      response.end(page('Message sent', '<p>Thank you, your message was sent.</p>'));
    });
    return;
  }
  if (path === '/contact') {
    response.end(
      page(
        'Contact the bakery',
        '<form method="post" action="/contact"><label>Name <input name="name"></label><label>Message <textarea name="message"></textarea></label><button type="submit">Send</button></form>',
      ),
    );
    return;
  }
  response.end(
    page(
      'Corner Bakery',
      '<p>Opening hours: Monday to Friday, 8:00 to 18:30. Saturday 9:00 to 13:00.</p><p><a href="/contact">Contact</a></p>',
    ),
  );
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const port = (server.address() as AddressInfo).port;
const site = `http://facts.test:${port}`;

const { app } = await launchApp({
  dataDir: join(work, 'data'),
  switches: ['--host-resolver-rules=MAP facts.test 127.0.0.1'],
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_PERMISSIONS: JSON.stringify({
      providerId: 'opencode',
      model: values.model,
      site,
      out,
    }),
  },
});
const pid = await hostPid(app);
try {
  const deadline = Date.now() + 20 * 60_000;
  for (;;) {
    const status = existsSync(out)
      ? (JSON.parse(readFileSync(out, 'utf8')) as { status?: string }).status
      : undefined;
    if (status === 'done' || status === 'failed') break;
    if (Date.now() > deadline) throw new Error('the check did not finish in time');
    await new Promise((done) => setTimeout(done, 2000));
  }
} finally {
  await app.close().catch(() => undefined);
  await untilGone(pid);
  server.close();
}

const record = JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown> & {
  cards?: { step: string; title: string }[];
};
for (const key of ['error', 'search', 'send', 'agents', 'delegations']) {
  if (record[key] !== undefined) say(`${key}: ${JSON.stringify(record[key])}`);
}
for (const step of ['search', 'send']) {
  const shown = (record.cards ?? []).filter((card) => card.step === step);
  say(`${step}: ${shown.length} card(s)${shown.map((card) => `\n    ${card.title}`).join('')}`);
}
say(`form posts received: ${sent.length}`);
say(`record: ${out}`);
removeDir(work);
