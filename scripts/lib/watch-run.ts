/**
 * TEST ONLY: what the watch scripts (pictures, the soak, the live run) do in
 * the real built app: launch helpers, the agent's room, its Details, the
 * person signing in on a stand-in's page.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { ElectronApplication, Page } from '@playwright/test';

/** Sign-in pages the app opened in the person's browser (`COMPLOT_TEST_SIGNIN_FILE`). */
export function opened(file: string): string[] {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line !== '');
  } catch {
    return [];
  }
}

export async function until(check: () => boolean | Promise<boolean>, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export async function resize(
  app: ElectronApplication,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

export async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

export const room = '.ag-room';
export const settings = (page: Page) => page.locator('.settings');

/** Agents may still be at work: the app is ended by its own process id if it does not close. */
export async function closeApp(app: ElectronApplication, page: Page): Promise<void> {
  await page
    .waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 60_000 })
    .catch(() => undefined);
  const pid = app.process().pid;
  const closed = await Promise.race([
    app
      .evaluate(({ app: electron }) => electron.exit(0))
      .then(
        () => true,
        () => true,
      ),
    new Promise<boolean>((done) => setTimeout(() => done(false), 20_000)),
  ]);
  await app.close().catch(() => undefined);
  if (!closed && pid !== undefined) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

/** The person signs in on a stand-in's own page (an address and a password of their own). */
export const PERSON_SIGNS_IN = `(() => {
  document.querySelector('#email').value = 'ada@example.test';
  document.querySelector('#password').value = 'stand-in-only';
  document.querySelector('form').submit();
  return true;
})()`;

export async function inPage(
  app: ElectronApplication,
  path: string,
  script: string,
): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [where, code]) => {
      const contents = webContents
        .getAllWebContents()
        .filter((entry) => new URL(entry.getURL() || 'about:blank').pathname === where)
        .sort((a, b) => a.id - b.id)
        .at(-1);
      if (contents === undefined) throw new Error(`no page at ${where}`);
      return contents.executeJavaScript(code, true);
    },
    [path, script] as const,
  );
}

export async function closeDialogs(page: Page): Promise<void> {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
}

export async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

export async function send(page: Page, text: string): Promise<void> {
  // Focused rather than clicked: a click waits for two still frames, which a window drawn
  // behind another (no frames while covered) may never give.
  await page.locator(`${room} .composer-editor`).focus();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

/**
 * The agent opens a site it was never allowed: its browser asks the person first ("Open
 * <site>?"), and the person answers Always allow while the call waits, so it goes on. Should
 * the call have returned before the answer, the line is sent once more.
 */
export async function openAllowed(
  page: Page,
  line: string,
  site: string,
  opened: () => boolean,
): Promise<void> {
  // Of Allow, Always allow <site> and Deny, the one that names the site, in either language.
  const always = page.locator(`${room} .th-request-actions button`, { hasText: site });
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(line);
  await page.keyboard.press('Enter');
  await until(
    async () => opened() || (await always.count()) > 0,
    30_000,
    `the page or the ask to open ${site}`,
  );
  if (!opened()) {
    await always.first().click();
    await page.locator(`${room} .th-request-actions`).first().waitFor({ state: 'detached' });
    await idle(page);
    if (!opened()) await send(page, line);
  }
  await idle(page);
}

/**
 * Connects an app that signs in with its own account, from Settings → Apps (open there): its
 * page's Connect, back to the list, the person's sign-in at the stand-in (`signIn`), then its
 * page again to switch it on for the agents named (a new app reaches no agent until then).
 */
export async function connectApp(
  page: Page,
  service: string,
  name: string,
  signIn: () => Promise<void>,
  agents: readonly string[],
): Promise<void> {
  const apps = settings(page);
  const entry = apps.locator(`.ag-page[data-service="${service}"]`);
  const back = async (): Promise<void> => {
    await apps.locator('.ag-apps-back').click();
    await entry.waitFor({ state: 'detached' });
  };
  await apps.locator(`.ag-cell[data-service="${service}"]`).click();
  await entry.locator('[data-action="connect"]').click();
  await back();
  await signIn();
  const row = apps.locator(`[data-block="mine"] .ag-app[data-app="${name}"]`);
  await row.and(page.locator('[data-state="connected"]')).waitFor({ timeout: 15_000 });
  if (agents.length === 0) return;
  await row.click();
  for (const agent of agents) {
    const on = entry.getByRole('switch', { name: agent, exact: true });
    if ((await on.getAttribute('aria-checked')) !== 'true') await on.click();
    await until(
      async () => (await on.getAttribute('aria-checked')) === 'true',
      10_000,
      `${name} switched on for ${agent}`,
    );
  }
  await back();
}

export async function choose(page: Page, name: string): Promise<void> {
  await page.locator('.ag-row', { hasText: name }).first().click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
}

export async function detailsOpen(page: Page): Promise<void> {
  const button = page.locator('[data-control="details"]');
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.locator('.ag-details').waitFor();
}

export async function detailsClosed(page: Page): Promise<void> {
  const button = page.locator('[data-control="details"]');
  if ((await button.count()) > 0 && (await button.getAttribute('aria-pressed')) === 'true') {
    // In a narrow window the open panel lies over the control: then it is pressed from code.
    await button
      .click({ timeout: 3000 })
      .catch(() => button.evaluate((element) => (element as HTMLElement).click()));
    await page.locator('.ag-details').waitFor({ state: 'hidden' });
  }
}

/** The panel shows the agent's computer: its one card. */
export async function browserOpen(page: Page): Promise<void> {
  const button = page.locator('[data-control="browser"]');
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.locator('.ag-browser, .ag-panel .ui-empty').first().waitFor();
}

export async function section(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-section="${id}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

export async function createAgent(page: Page, name: string, role: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.locator('input[id$="name"]').fill(name);
  await form.locator('[id$="role"]').fill(role);
  await form.locator('[id$="do"]').fill(`You are ${name}. Be brief.`);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}
