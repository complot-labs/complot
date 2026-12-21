import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite, type TestSite } from '../../scripts/lib/browser-site.ts';
import { connectHub, grantEnv, type HubClient } from '../../scripts/lib/hub-client.ts';

/**
 * The browser in the real built app, driven as a coding tool drives it: a
 * plain protocol client of the tool hub against local pages served on
 * 127.0.0.1 by the test. Run with `pnpm smoke` (builds first).
 */

const refIn = (outline: string, name: string): string => {
  const line = outline.split('\n').find((l) => l.includes(`"${name}"`) && /\[e\d+\]/.test(l));
  const ref = line?.match(/\[(e\d+)\]/)?.[1];
  if (ref === undefined) throw new Error(`No reference for "${name}" in:\n${outline}`);
  return ref;
};

/** Counts painted pixels of the agent preview's canvas (runs in the page). */
const PAINTED_PIXELS = `(() => {
  const canvas = document.querySelector('[data-agent-preview] canvas');
  const context = canvas && canvas.getContext('2d');
  if (!canvas || !context || canvas.width === 0) return 0;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let painted = 0;
  for (let i = 3; i < pixels.length; i += 16) if (pixels[i] !== 0) painted++;
  return painted;
})()`;

const approvalsOf = (dir: string, name: string): { title: string }[] => {
  const file = join(dir, `${name}.approvals.jsonl`);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { title: string });
};

test('agents read and act on local pages through the tool hub', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'browser-e2e-'));
  const grants = join(work, 'grants');
  const uploads = join(work, 'uploads');
  mkdirSync(grants, { recursive: true });
  mkdirSync(uploads, { recursive: true });
  writeFileSync(join(uploads, 'notes.txt'), 'hello');
  writeFileSync(join(work, 'outside.txt'), 'nope');
  let site: TestSite | undefined;
  let app: ElectronApplication | undefined;
  const clients: HubClient[] = [];
  try {
    site = await serveTestSite();
    const origin = site.origin;
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir: join(work, 'data'),
      env: grantEnv(grants, [
        {
          name: 'demo',
          profile: 'agent:demo',
          mode: 'free',
          approval: 'deny',
          evaluate: true,
          uploadRoots: [uploads],
        },
        { name: 'guided', profile: 'agent:guided', mode: 'guided', approval: 'deny' },
        { name: 'ask', profile: 'agent:asker', mode: 'ask', approval: 'allow' },
      ]),
    }));
    await page.evaluate("window.location.hash = '#/dev/browser'");
    const demo = await connectHub(grants, 'demo');
    clients.push(demo);

    await test.step('reads a form as an outline with references, and never types a password', async () => {
      const opened = await demo.call('navigate', { url: `${origin}/forms.html` });
      expect(opened.text).toContain('"Forms"');
      const outline = (await demo.call('read', {})).text;
      expect(outline).toContain('- heading "Sign up" level 1');
      expect(outline).toMatch(/- textbox "Email" \[e\d+\]/);
      expect(outline).toMatch(/- combobox "Plan" \[e\d+\] value="Free"/);
      expect(outline).toMatch(/- checkbox "I agree" \[e\d+\] unchecked/);
      // A password is the person's to type: an agent's browser refuses, by typing or by keys.
      const typed = await demo.call('type', {
        ref: refIn(outline, 'Password'),
        text: 'hunter2-secret',
      });
      expect(typed.isError).toBe(true);
      expect(typed.text).toContain('Passwords and sign-in codes are typed only by the person');
      const keyed = await demo.call('press', { key: 'h', ref: refIn(outline, 'Password') });
      expect(keyed.isError).toBe(true);
      await demo.call('type', { ref: refIn(outline, 'Email'), text: 'ada@example.test' });
      const again = (await demo.call('read', {})).text;
      expect(again).toMatch(/- textbox "Password" \[e\d+\]$/m);
      for (const result of [
        again,
        (await demo.call('text', {})).text,
        (await demo.call('find', { query: 'password' })).text,
      ]) {
        expect(result).not.toContain('hunter2');
        expect(result).not.toContain('•');
      }
      const found = (await demo.call('find', { query: 'create account button' })).text;
      expect(found.split('\n')[1]).toMatch(/- button "Create account" \[e\d+\]/);
    });

    await test.step('every action', async () => {
      let outline = (await demo.call('read', { filter: 'interactive' })).text;
      expect(
        (await demo.call('select', { ref: refIn(outline, 'Plan'), values: ['Team'] })).text,
      ).toContain('“Team”');
      const wrong = await demo.call('select', { ref: refIn(outline, 'Plan'), values: ['Gold'] });
      expect(wrong.isError).toBe(true);
      expect(wrong.text).toContain('Options: "Free", "Pro", "Team"');
      expect((await demo.call('click', { ref: refIn(outline, 'I agree') })).text).toContain(
        '“I agree”',
      );
      await demo.call('click', { ref: refIn(outline, 'Create account') });
      expect((await demo.call('wait', { text: 'Thanks', timeout: 5000 })).isError).toBe(false);
      expect((await demo.call('text', {})).text).toContain('Plan Team, agreed, password length 0');

      await demo.call('type', { ref: refIn(outline, 'Search'), text: 'hello' });
      await demo.call('press', { key: 'Enter', ref: refIn(outline, 'Search') });
      expect((await demo.call('wait', { text: 'Searched: hello', timeout: 5000 })).isError).toBe(
        false,
      );

      expect((await demo.call('text', {})).text).not.toContain('Tooltip shown');
      await demo.call('hover', { ref: refIn(outline, 'Hover me') });
      expect((await demo.call('text', {})).text).toContain('Tooltip shown');

      await demo.call('click', { ref: refIn(outline, 'Later') });
      const waited = await demo.call('wait', { text: 'Ready now', timeout: 5000 });
      expect(waited.text).toMatch(/is on the page \(after 0\.[5-9]|1\.\d s\)/);
      const never = await demo.call('wait', { text: 'Never shown', timeout: 500 });
      expect(never.isError).toBe(true);
      expect(never.text).toContain('has not appeared');

      const shot = await demo.call('screenshot', {});
      expect(shot.images).toBe(1);
      const element = await demo.call('screenshot', { ref: refIn(outline, 'Create account') });
      expect(element.images).toBe(1);

      const outside = await demo.call('upload', {
        ref: refIn(outline, 'Attachment'),
        paths: [join(work, 'outside.txt')],
      });
      expect(outside.isError).toBe(true);
      expect(outside.text).toContain('outside the folders');
      await demo.call('upload', {
        ref: refIn(outline, 'Attachment'),
        paths: [join(uploads, 'notes.txt')],
      });
      const files = await demo.call('evaluate', {
        expression: `document.querySelector('input[type=file]').files[0].name`,
      });
      expect(files.text).toMatch(/\n"notes\.txt"$/);

      // Free mode asks nothing, even for a purchase.
      await demo.call('click', { ref: refIn(outline, 'Buy now') });
      expect((await demo.call('text', {})).text).toContain('Bought');
      expect(approvalsOf(grants, 'demo')).toEqual([]);

      // Pages that open pages: a new tab in the same profile, which becomes current.
      const popup = await demo.call('click', { ref: refIn(outline, 'Popup') });
      expect(popup.text).toContain('opened a new tab');
      const tabs = (await demo.call('tabs', {})).text;
      expect(tabs.split('\n')).toHaveLength(2);
      expect(tabs).toMatch(/"Table" .*\(current/);
      const formsTab =
        tabs
          .split('\n')
          .find((line) => line.includes('"Forms"'))
          ?.split(' ')[1] ?? '';
      await demo.call('tabs', { action: 'switch', tabId: formsTab });
      outline = (await demo.call('read', { filter: 'interactive' })).text;
      const link = await demo.call('click', { ref: refIn(outline, 'Open table') });
      expect(link.text).toContain('opened a new tab');
      expect((await demo.call('tabs', {})).text.split('\n')).toHaveLength(3);
      await demo.call('tabs', { action: 'switch', tabId: formsTab });

      // A reference from a page that is gone says so.
      const buy = refIn(outline, 'Buy now');
      await demo.call('navigate', { url: `${origin}/table.html` });
      const stale = await demo.call('click', { ref: buy });
      expect(stale.isError).toBe(true);
      expect(stale.text).toContain('belonged to a page that is gone');
      expect((await demo.call('read', {})).text).toContain('- row: Ada | 3');
      expect((await demo.call('navigate', { action: 'back' })).text).toContain('"Forms"');
    });

    await test.step('shadow roots, frames from two sites, re-rendered pages', async () => {
      await demo.call('navigate', { url: `${origin}/shadow.html` });
      let outline = (await demo.call('read', {})).text;
      await demo.call('click', { ref: refIn(outline, 'Shadow button') });
      expect((await demo.call('wait', { text: 'Shadow clicked', timeout: 3000 })).isError).toBe(
        false,
      );

      await demo.call('navigate', { url: `${origin}/frames.html` });
      await demo.call('wait', { ms: 500 });
      outline = (await demo.call('read', { scope: 'page' })).text;
      await demo.call('click', { ref: refIn(outline, 'Inner button') });
      await demo.call('click', { ref: refIn(outline, 'Cross button') });
      const after = (await demo.call('read', { scope: 'page' })).text;
      expect(after).toContain('Inner clicked');
      expect(after).toContain('Cross clicked');

      await demo.call('navigate', { url: `${origin}/spa.html` });
      outline = (await demo.call('read', {})).text;
      const alpha = refIn(outline, 'Open Alpha');
      await demo.call('click', { ref: refIn(outline, 'Re-render') });
      const gone = await demo.call('click', { ref: alpha });
      expect(gone.isError).toBe(true);
      expect(gone.text).toContain('no longer on the page');
      const fresh = refIn((await demo.call('read', {})).text, 'Open Alpha');
      expect(fresh).not.toBe(alpha);
      expect((await demo.call('click', { ref: fresh })).isError).toBe(false);
    });

    await test.step('scroll and drag', async () => {
      await demo.call('navigate', { url: `${origin}/long.html` });
      const top = (await demo.call('read', {})).text;
      expect(top).toContain('more below');
      expect(top).not.toContain('Bottom button');
      expect((await demo.call('scroll', { direction: 'down', amount: 2000 })).text).toContain(
        'Now at 0,2000',
      );
      expect((await demo.call('read', {})).text).not.toContain('Bottom button');
      await demo.call('scroll', { direction: 'down' });
      expect((await demo.call('read', {})).text).toContain('Bottom button');

      await demo.call('navigate', { url: `${origin}/drag.html` });
      const board = (await demo.call('read', {})).text;
      await demo.call('drag', { from: refIn(board, 'Card'), to: refIn(board, 'Done column') });
      expect((await demo.call('wait', { text: 'Dropped card', timeout: 3000 })).isError).toBe(
        false,
      );
    });

    await test.step('pages get no permissions', async () => {
      await demo.call('navigate', { url: `${origin}/perms.html` });
      expect((await demo.call('wait', { text: 'notify: denied', timeout: 5000 })).isError).toBe(
        false,
      );
      expect((await demo.call('wait', { text: 'geo: denied', timeout: 5000 })).isError).toBe(false);
      expect(
        (await demo.call('wait', { text: 'camera: NotAllowedError', timeout: 5000 })).isError,
      ).toBe(false);
      const text = (await demo.call('text', {})).text;
      expect(text).toContain('camera: NotAllowedError');
      expect(text).toContain('geo: denied 1');
      expect(text).toContain('notify: denied');
    });

    await test.step('the policy gate in guided and ask modes', async () => {
      const guided = await connectHub(grants, 'guided');
      const ask = await connectHub(grants, 'ask');
      clients.push(guided, ask);
      const offered = await guided.tools();
      expect(offered).not.toContain('evaluate');
      expect(offered).not.toContain('upload');

      // Guided: this computer's own pages open freely; ordinary clicks are free; a purchase asks.
      await guided.call('navigate', { url: `${origin}/forms.html` });
      let outline = (await guided.call('read', {})).text;
      await guided.call('click', { ref: refIn(outline, 'Next') });
      expect(approvalsOf(grants, 'guided')).toEqual([]);
      const denied = await guided.call('click', { ref: refIn(outline, 'Buy now') });
      expect(denied.isError).toBe(true);
      expect(denied.text).toContain('said no');
      await guided.call('type', { ref: refIn(outline, 'Email'), text: 'ada@example.test' });
      const submit = await guided.call('click', { ref: refIn(outline, 'Create account') });
      expect(submit.isError).toBe(true);
      const asked = approvalsOf(grants, 'guided');
      expect(asked.map((a) => a.title)).toEqual([
        `Click “Buy now” on ${origin.replace('http://', '')}?`,
        `Click “Create account” on ${origin.replace('http://', '')}?`,
      ]);
      expect((await guided.call('text', {})).text).not.toContain('Bought');

      // Ask: opening a site asks, and so does a purchase; the person allowed both.
      await ask.call('navigate', { url: `${origin}/forms.html` });
      expect(approvalsOf(grants, 'ask')).toHaveLength(1);
      outline = (await ask.call('read', {})).text;
      await ask.call('click', { ref: refIn(outline, 'Next') });
      expect(approvalsOf(grants, 'ask')).toHaveLength(1);
      await ask.call('click', { ref: refIn(outline, 'Buy now') });
      expect(approvalsOf(grants, 'ask')).toHaveLength(2);
      expect((await ask.call('text', {})).text).toContain('Bought');
    });

    await test.step('the person takes over, hands back, and answers ask_person', async () => {
      await demo.call('navigate', { url: `${origin}/forms.html` });
      const outline = (await demo.call('read', {})).text;
      const state = page.getByTestId('agent-state');
      await page.getByRole('button', { name: 'Take over' }).click();
      await expect(state).toContainText('held by you');
      const started = Date.now();
      const click = demo.call('click', { ref: refIn(outline, 'Next') });
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Hand back' }).click();
      const done = await click;
      expect(done.isError).toBe(false);
      expect(Date.now() - started).toBeGreaterThanOrEqual(1400);

      const asking = demo.call('ask_person', { reason: 'Please sign in' });
      await expect(state).toContainText('asks: Please sign in');
      await page.getByRole('button', { name: 'Hand back' }).click();
      expect((await asking).text).toContain('Done from the dev page');
    });

    await test.step('live preview, still swap under overlays, memory', async () => {
      await demo.call('navigate', { url: `${origin}/table.html` });
      await expect
        .poll(() => page.evaluate<number>(PAINTED_PIXELS), { timeout: 10_000 })
        .toBeGreaterThan(1000);

      await page.getByLabel('Address').fill(`${origin}/table.html`);
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(page.locator('[data-browser-view]')).toHaveCount(1);
      await page.waitForTimeout(1000);
      await page.getByLabel('Overlay').check();
      await expect(page.locator('[data-browser-view] img')).toHaveAttribute(
        'src',
        /^data:image\/jpeg;base64,/,
        {
          timeout: 5000,
        },
      );
      await page.getByLabel('Overlay').uncheck();
      await expect(page.locator('[data-browser-view] img')).toHaveCount(0);

      await page.getByRole('button', { name: 'Memory' }).click();
      await expect(page.getByTestId('memory').locator('tr')).not.toHaveCount(0);
    });
  } finally {
    for (const client of clients) await client.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await site?.close();
    removeDir(work);
  }
});
