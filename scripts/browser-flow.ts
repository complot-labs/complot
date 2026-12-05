/**
 * A small agent flow against the real app, as a plain protocol client of its
 * tool hub: open a local page, read it, type, click, wait, read the text. The
 * app runs against a throwaway data folder in `.tmp/`; the pages are served
 * on 127.0.0.1 by this script. Optional screenshots of `#/dev/browser`.
 *
 *   node scripts/browser-flow.ts [--no-build] [--shots <folder>] [--keep]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { connectHub, grantEnv, maskEmails } from './lib/hub-client.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    shots: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
});

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'browser-flow-'));
const dataDir = join(work, 'data');
const grants = join(work, 'grants');
mkdirSync(dataDir, { recursive: true });
mkdirSync(grants, { recursive: true });
const site = await serveTestSite();
const running = await launchApp({
  dataDir,
  settings: { 'appearance.theme': 'dark' },
  env: grantEnv(grants, [{ name: 'demo', profile: 'agent:demo', mode: 'free', approval: 'deny' }]),
});
const { app, page } = running;
const step = (label: string, text: string): void => {
  process.stdout.write(`\n== ${label}\n${maskEmails(text)}\n`);
};

try {
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
  await page.evaluate("window.location.hash = '#/dev/browser'");
  const hub = await connectHub(grants, 'demo');
  step('tools', (await hub.tools()).join(', '));
  step('navigate', (await hub.call('navigate', { url: `${site.origin}/forms.html` })).text);
  step('read', (await hub.call('read', { filter: 'interactive' })).text);
  const outline = (await hub.call('read', { filter: 'interactive' })).text;
  const ref = (name: string): string => {
    const line = outline.split('\n').find((l) => l.includes(`"${name}"`));
    const match = line?.match(/\[(e\d+)\]/);
    if (match?.[1] === undefined) throw new Error(`No ref for ${name}`);
    return match[1];
  };
  step(
    'type email',
    (await hub.call('type', { ref: ref('Email'), text: 'ada@example.test' })).text,
  );
  step(
    'type password',
    (await hub.call('type', { ref: ref('Password'), text: 'hunter2-secret' })).text,
  );
  step('select', (await hub.call('select', { ref: ref('Plan'), values: ['Pro'] })).text);
  step('click agree', (await hub.call('click', { ref: ref('I agree') })).text);
  step('read again', (await hub.call('read', { filter: 'interactive' })).text);
  step('click submit', (await hub.call('click', { ref: ref('Create account') })).text);
  step('wait', (await hub.call('wait', { text: 'Thanks', timeout: 5000 })).text);
  step('text', (await hub.call('text', {})).text);

  if (values.shots !== undefined) {
    const out = resolve(values.shots);
    mkdirSync(out, { recursive: true });
    await page.getByLabel('Address').fill(`${site.origin}/table.html`);
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForTimeout(1500);
    // Native views are not part of a page capture: the overlay swaps them to stills first.
    await page.getByLabel('Overlay').check();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(out, 'dev-browser-overlay-dark.png') });
    await page.getByLabel('Overlay').uncheck();
    await page.getByRole('button', { name: 'Memory' }).click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(out, 'dev-browser-memory-dark.png') });
    step('shots', out);
  }
  await hub.close();
} finally {
  await app.close().catch(() => undefined);
  await site.close();
  if (!values.keep) removeDir(work);
}
