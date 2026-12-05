import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite, type TestSite } from '../../scripts/lib/browser-site.ts';
import { connectHub, type HubClient } from '../../scripts/lib/hub-client.ts';

/**
 * Deleting an agent with "clear its browser" in the real built app: its tabs
 * close and what its sites stored (cookies, site storage) is erased from its
 * own profile, through the product's own path (agents → browser → main).
 * The agents domain's test hook creates the agent and deletes it on a signal.
 */

interface ProfileState {
  readonly cookies: string[];
  readonly pages: number;
}

/** What the agent's partition holds, read in main. */
function profileState(app: ElectronApplication, partition: string): Promise<ProfileState> {
  return app.evaluate(async ({ session, webContents }, name) => {
    const ses = session.fromPartition(name);
    const cookies = (await ses.cookies.get({})).map((cookie) => cookie.name);
    const pages = webContents.getAllWebContents().filter((page) => page.session === ses).length;
    return { cookies, pages };
  }, partition);
}

test('deleting an agent with its browser cleared erases its profile', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-clear-'));
  const hooks = join(work, 'hooks');
  mkdirSync(hooks, { recursive: true });
  let site: TestSite | undefined;
  let app: ElectronApplication | undefined;
  let client: HubClient | undefined;
  try {
    site = await serveTestSite();
    ({ app } = await launchApp({
      dataDir: join(work, 'data'),
      env: { COMPLOT_TEST_AGENTS_CLEAR: hooks },
    }));
    client = await connectHub(hooks, 'clear');
    const { profile } = JSON.parse(readFileSync(join(hooks, 'clear.json'), 'utf8')) as {
      profile: string;
    };
    const partition = `persist:agent-${profile.slice('agent:'.length)}`;

    await test.step('the agent’s pages store a cookie and site data', async () => {
      const opened = await client?.call('navigate', { url: `${site?.origin}/table.html` });
      expect(opened?.isError).toBe(false);
      const stored = await client?.call('evaluate', {
        expression:
          "document.cookie = 'kept=1; max-age=3600; path=/'; localStorage.setItem('kept', '1'); document.cookie",
      });
      expect(stored?.text).toContain('kept=1');
      const before = await profileState(app as ElectronApplication, partition);
      expect(before.cookies).toContain('kept');
      expect(before.pages).toBeGreaterThan(0);
    });

    await test.step('deleting the agent closes its tabs and erases what they stored', async () => {
      writeFileSync(join(hooks, 'remove'), '');
      await expect
        .poll(() => existsSync(join(hooks, 'removed.json')), { timeout: 30_000 })
        .toBe(true);
      expect(JSON.parse(readFileSync(join(hooks, 'removed.json'), 'utf8'))).toEqual({ ok: true });
      const after = await profileState(app as ElectronApplication, partition);
      expect(after).toEqual({ cookies: [], pages: 0 });
      // Site storage is gone too: a fresh page of the same origin finds nothing.
      const stored = await app?.evaluate(
        async ({ BrowserWindow }, args) => {
          const probe = new BrowserWindow({
            show: false,
            webPreferences: { partition: args.name },
          });
          try {
            await probe.loadURL(args.url);
            return await probe.webContents.executeJavaScript("localStorage.getItem('kept')");
          } finally {
            probe.destroy();
          }
        },
        { name: partition, url: `${site?.origin}/table.html` },
      );
      expect(stored).toBeNull();
    });
  } finally {
    await client?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await site?.close();
    // The app may hold its files a moment after it closed; a failure here must not hide the test's own.
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        removeDir(work);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }
});
