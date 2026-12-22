import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type MailSite, startMailSite } from '../../scripts/lib/standin-site.ts';

/**
 * Gmail signed in to on an agent's computer, in the real built app with the
 * demo tool and a local stand-in for the mail website (a sign-in page, an
 * inbox, an unread-mail feed; 127.0.0.1 only). The test plays the person: it
 * signs in on the page the app put in their hands, and the app types nothing
 * there. Then: the app tells a signed-in inbox from its address; a send on the
 * signed-in site asks first; another agent at the sign-in wall never types a
 * password, asks, and goes on once the page is handed back; a watch reads the
 * unread feed in the agent's own browser, wakes it with what is new and spends
 * no turn while nothing is; Sign out erases that site for that agent only, once confirmed.
 * Nothing leaves this computer.
 */

const room = '.ag-room';
const stage = '.ag-cs';
const pill = `${stage} .ag-cs-pill`;

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

async function send(page: Page, text: string): Promise<void> {
  const large = (await page.locator(`${stage} .composer-editor`).count()) > 0;
  await page.locator(`${large ? stage : room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

/** Runs a script in the newest page at this path, from main (the person's own hands). */
async function inPage<T>(app: ElectronApplication, path: string, script: string): Promise<T> {
  return app.evaluate(
    async ({ webContents }, [where, code]) => {
      const contents = webContents
        .getAllWebContents()
        .filter((entry) => new URL(entry.getURL() || 'about:blank').pathname === where)
        // The newest page there: the one just opened for the person, not an older tab.
        .sort((a, b) => a.id - b.id)
        .at(-1);
      if (contents === undefined) throw new Error(`no page at ${where}`);
      return contents.executeJavaScript(code, true);
    },
    [path, script] as const,
  ) as Promise<T>;
}

/** Waits until a page at this path has loaded in some browser of the app. */
/** The newest page's id now: a page opened after this has a larger one. */
async function lastPageId(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ webContents }) =>
    Math.max(0, ...webContents.getAllWebContents().map((entry) => entry.id)),
  );
}

async function pageAt(app: ElectronApplication, path: string, newerThan = 0): Promise<void> {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const ready = await app.evaluate(
      ({ webContents }, [where, after]) =>
        webContents
          .getAllWebContents()
          .some(
            (entry) =>
              entry.id > after &&
              !entry.isLoading() &&
              new URL(entry.getURL() || 'about:blank').pathname === where,
          ),
      [path, newerThan] as const,
    );
    if (ready) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`no page at ${path}`);
}

/** The person signs in on the stand-in's page: an address and a password of their own. */
const PERSON_SIGNS_IN = `(() => {
  document.querySelector('#email').value = 'ada@example.test';
  document.querySelector('#password').value = 'stand-in-only';
  document.querySelector('form').submit();
  return true;
})()`;

async function cookies(app: ElectronApplication, agentId: string): Promise<number> {
  return app.evaluate(
    async ({ session }, id) =>
      (await session.fromPartition(`persist:agent-${id}`).cookies.get({})).length,
    agentId,
  );
}

async function createAgent(page: Page, name: string): Promise<string> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Role', { exact: true }).fill('Reads the inbox');
  await form.getByLabel('Instructions').fill('Be brief.');
  await form.locator('[data-action="create"]').click();
  await expect(page.locator('.ag-head-name')).toHaveText(name);
  await idle(page);
  return (await page.locator('.ag-row', { hasText: name }).getAttribute('data-agent')) ?? '';
}

test('Gmail signed in to on an agent’s computer: by the person, watched, asked, signed out', async () => {
  test.setTimeout(420_000);
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'signin-'));
  let site: MailSite | undefined;
  let app: ElectronApplication | undefined;
  try {
    site = await startMailSite([
      { from: 'ada@example.com', subject: 'Lunch on Friday', body: 'Noon at the usual place?' },
    ]);
    const mail = site;
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      env: { COMPLOT_TEST_SITE_ADDRESSES: JSON.stringify(mail.addresses()) },
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const running = app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
    const mine = (who: string): Locator =>
      dialog().locator('[data-block="mine"] .ag-app[data-app="Gmail"]', { hasText: who });
    const openApps = async (): Promise<void> => {
      await page.evaluate(`window.location.hash = '#/settings/apps'`);
      await expect(dialog()).toBeVisible();
    };
    /** Gmail's page in Settings › Apps, opened from its row or its cell. */
    const gmailPage = (): Locator => dialog().locator('.ag-page[data-service="gmail"]');
    const closeApps = async (): Promise<void> => {
      await page.keyboard.press('Escape');
      await expect(dialog()).toHaveCount(0);
    };

    const research = await createAgent(page, 'Research');

    await test.step('Connect opens the agent’s computer at the sign-in page, in the person’s hands', async () => {
      await openApps();
      const row = dialog().locator('.ag-cell[data-service="gmail"]');
      // Its page offers the browser way second, saying what will happen; what Google may refuse
      // is said where a sign-in did not take.
      await row.click();
      const card = gmailPage();
      await expect(card).toContainText('Or in an agent’s browser');
      await expect(card).toContainText('Research uses Gmail in its own browser, signed in as you');
      await expect(card).not.toContainText('Google may refuse');
      await card.getByRole('button', { name: 'Sign in on Research’s computer' }).click();
      await expect(dialog()).toHaveCount(0);
      await expect(page.locator(pill)).toHaveAttribute('data-held', '');
      await expect(page.locator(pill)).toContainText('Sign in to Gmail, then hand it back');
      // The app typed nothing there.
      await pageAt(running, '/signin');
      expect(
        await inPage<string>(
          running,
          '/signin',
          `document.querySelector('#email').value + document.querySelector('#password').value`,
        ),
      ).toBe('');
      expect(await cookies(running, research)).toBe(0);

      await pageAt(running, '/signin');
      await inPage(running, '/signin', PERSON_SIGNS_IN);
      // Signed in is read from the inbox's address, never from what the site stored.
      await expect(page.locator(pill)).toContainText('Signed in to Gmail', { timeout: 15_000 });
      await page.locator(`${pill} [data-action="hand-back"]`).click();
      await expect(page.locator(pill)).not.toHaveAttribute('data-held', '');
      expect(await cookies(running, research)).toBe(1);

      await openApps();
      const account = mine('Research');
      await expect(account).toHaveAttribute('data-state', 'connected');
      await expect(account).toContainText('Signed in on Research’s computer');
      // Its row in Your apps says where; the catalogue does not list it again.
      await expect(dialog().locator('.ag-cell[data-service="gmail"]')).toHaveCount(0);
      // Its page says it once, per agent, with Sign out beside it.
      await account.click();
      const signedIn = gmailPage().locator('[data-site="Research"]');
      await expect(signedIn).toContainText('Signed in on Research’s computer');
      await expect(signedIn.locator('[data-action="sign-out"]')).toBeVisible();
      await dialog().getByRole('button', { name: 'All apps' }).click();
      await closeApps();
      await page.locator('[data-action="back-to-chat"]').click();
    });

    await test.step('on the signed-in site, a send asks first and a no is final', async () => {
      await send(
        page,
        [
          call('tabs', { action: 'new', url: mail.inbox }),
          call('read', {}),
          call('type', { ref: 'e2', text: 'bo@example.com' }),
          call('type', { ref: 'e3', text: 'Re: Lunch on Friday' }),
          call('type', { ref: 'e4', text: 'Noon works.' }),
          call('click', { ref: 'e5' }),
        ].join('\n'),
      );
      const request = page.locator('.th-request').last();
      await expect(request).toContainText('Click “Send”', { timeout: 30_000 });
      await expect(request).toContainText('This looks like it sends a message or posts something');
      await request.getByRole('button', { name: 'Deny' }).click();
      await idle(page);
      expect(mail.sent).toEqual([]);
    });

    const scout = await createAgent(page, 'Scout');

    await test.step('at a sign-in wall another agent never types a password: it asks, and goes on', async () => {
      await send(
        page,
        [
          call('tabs', { action: 'new', url: mail.signIn }),
          call('read', {}),
          call('type', { ref: 'e2', text: 'a guess' }),
          call('ask_person', { reason: 'The inbox wants a sign-in', signIn: true }),
        ].join('\n'),
      );
      const card = page.locator('.ag-takeover[data-sign-in]');
      await expect(card).toContainText('Scout needs you to sign in to Gmail', { timeout: 30_000 });
      await expect(card).toContainText('The inbox wants a sign-in');
      // The refused password is drawn as a refusal, never as a failed step.
      await expect(page.locator(room)).toContainText('Stopped from typing a password');
      // The refused guess left the field empty.
      await pageAt(running, '/signin');
      expect(
        await inPage<string>(running, '/signin', `document.querySelector('#password').value`),
      ).toBe('');
      // The card and the roster use one verb for the same ask.
      await card.getByRole('button', { name: 'Take over' }).click();
      await expect(page.locator(pill)).toHaveAttribute('data-held', '');
      // The same pill as a sign-in started from Settings: the page is a listed service's.
      await expect(page.locator(pill)).toContainText('Sign in to Gmail, then hand it back');
      await expect(page.locator(`${pill} button`)).toHaveCount(1);
      // The keyboard is in the page, not in the address field.
      await pageAt(running, '/signin');
      await expect
        .poll(() =>
          running.evaluate(({ webContents }) =>
            webContents
              .getAllWebContents()
              .some((entry) => entry.getURL().endsWith('/signin') && entry.isFocused()),
          ),
        )
        .toBe(true);
      // Handed back without a sign-in (what a refusal leaves): not signed in, said once why.
      await page.locator(`${pill} [data-action="hand-back"]`).click();
      await expect(page.locator(pill)).not.toHaveAttribute('data-held', '');
      await idle(page);
      await openApps();
      await expect(mine('Scout')).toHaveAttribute('data-state', 'failed');
      await expect(mine('Scout')).toContainText('Not signed in on Scout’s computer');
      // The row is quiet; its page says why, beside the one thing to do.
      await mine('Scout').click();
      const scoutSite = gmailPage().locator('[data-site="Scout"]');
      await expect(scoutSite).toContainText('Google may refuse to sign in');
      const opened = await lastPageId(running);
      await scoutSite.locator('[data-action="sign-in-site"]').click();
      await expect(dialog()).toHaveCount(0);
      await expect(page.locator(pill)).toContainText('Sign in to Gmail, then hand it back');
      // The page this sign-in opened, not the agent's older tab still at the same address.
      await pageAt(running, '/signin', opened);
      await inPage(running, '/signin', PERSON_SIGNS_IN);
      await expect.poll(() => cookies(running, scout), { timeout: 15_000 }).toBe(1);
      // The app knows the page reached the inbox: the person only hands it back.
      await expect(page.locator(pill)).toContainText('Signed in to Gmail', { timeout: 15_000 });
      await page.locator(`${pill} [data-action="hand-back"]`).click();
      await expect(page.locator(pill)).not.toHaveAttribute('data-held', '');
      await openApps();
      await expect(mine('Scout')).toHaveAttribute('data-state', 'connected');
      await expect(mine('Research')).toHaveAttribute('data-state', 'connected');
      await closeApps();
      await page.locator('[data-action="back-to-chat"]').click();
    });

    await test.step('a watch reads the feed in the agent’s browser, wakes with what is new, idles free', async () => {
      await page.locator('.ag-row', { hasText: 'Research' }).click();
      await expect(page.locator('.ag-head-name')).toHaveText('Research');
      const details = page.locator('[data-control="details"]');
      if ((await details.getAttribute('aria-pressed')) !== 'true') await details.click();
      await page
        .locator('[data-section="watches"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.locator('[data-action="new-watch"]').click();
      const form = page.locator('[data-form="watch"]');
      // In its browser, sending and deleting always ask: there is no switch to say otherwise.
      await expect(form).toContainText('In its browser, sending and deleting always ask first');
      await expect(form).toContainText('not a documented way');
      await expect(form.getByRole('switch', { name: 'Act without asking' })).toHaveCount(0);
      await form.locator('textarea').fill('Tell me if someone writes about lunch');
      await form.locator('[data-action="save-watch"]').click();
      // The log opens from the row.
      await page.locator('[data-action="watch-log"]').first().click();
      const log = page.locator('.ag-watch-log li');
      await expect(page.locator('.ag-watch-log li[data-outcome="first"]')).toHaveCount(1, {
        timeout: 20_000,
      });
      const reads = mail.feedReads.length;
      mail.drop({ from: 'bo@example.com', subject: 'Lunch moved to 1 pm', body: 'Same place.' });
      await expect(page.locator('.ag-watch-log li[data-outcome="woke"]')).toHaveCount(1, {
        timeout: 100_000,
      });
      await idle(page);
      await expect(page.locator('.ag-watch-log li[data-outcome="nothingNew"]')).toHaveCount(1, {
        timeout: 100_000,
      });
      // One wake for one message: the look that found nothing spent no turn.
      await expect(page.locator(`${room} [data-marker="watch"]`)).toHaveCount(1);
      expect(await log.count()).toBeGreaterThanOrEqual(3);
      // Every look was a signed-in read of the feed, and no page was drawn for it.
      expect(mail.feedReads.slice(reads).every((signedIn) => signedIn)).toBe(true);
    });

    await test.step('Sign out erases that site for that agent only, after the person confirms', async () => {
      await openApps();
      await mine('Research').click();
      await gmailPage().locator('[data-site="Research"] [data-action="sign-out"]').click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out' }).click();
      await expect(gmailPage().locator('[data-site="Research"]')).toHaveCount(0);
      await expect(
        gmailPage().getByRole('button', { name: 'Sign in on Research’s computer' }),
      ).toBeVisible();
      await dialog().getByRole('button', { name: 'All apps' }).click();
      await expect(mine('Research')).toHaveCount(0);
      await expect(mine('Scout')).toHaveAttribute('data-state', 'connected');
      expect(await cookies(running, research)).toBe(0);
      expect(await cookies(running, scout)).toBe(1);
      await closeApps();
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    await site?.close();
    await removeDir(work);
  }
});
