import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { fillAgent, panelTab, sayInRoom as send } from '../../scripts/lib/agent-moves.ts';
import { launchApp, ROOT, removeDir, showWindow } from '../../scripts/lib/app.ts';
import { type StandInShop, serveShop, shopSwitch } from '../../scripts/lib/standin-shop.ts';

/**
 * What waits for the person, in the real built app with the demo tool and a
 * stand-in shop on this machine (`shop.test`): an ask is one card, one line
 * and one notification however often the agent tries (a new site, at the
 * careful level: at Guided looking never asks); its turn ends saying
 * what it waits for; a late Allow wakes it; "Always allow" a site is not asked
 * again on the next run and is listed in Details; a purchase is asked with what,
 * from whom and the total, places one order after Allow and none after Deny;
 * a final button is refused without it, a card field always, and everything
 * with Spending off. A site is named by its host, the same everywhere; an ask
 * card has one quiet way to where the level is set; and at the level that asks
 * nothing a new site opens with no card, a purchase still asks unless Spending
 * says Without asking, and then it is placed with no card. And the queue, as
 * the person sees it.
 */

const room = '.ag-room';
const card = `${room} .th-request`;

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

async function createAgent(page: Page, name: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await fillAgent(form, { name: name, role: 'Buys what it is told to', say: 'Be brief.' });
  // Create is in sight whatever the window's height, and pressed as a person presses it.
  const create = form.locator('[data-action="create"]');
  await expect(create).toBeInViewport({ ratio: 1 });
  await create.click();
  await expect(page.locator('.ag-head-name')).toHaveText(name);
  await idle(page);
}

/** The last ask card ends above what floats over the end of the thread. */
async function clearsDock(page: Page): Promise<boolean> {
  const ask = await page.locator(card).last().boundingBox();
  const dock = await page.locator(`${room} .th-dock`).boundingBox();
  return ask !== null && dock !== null && ask.y + ask.height <= dock.y + 1;
}

async function sizeTo(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setSize(size.width, size.height);
    },
    { width, height },
  );
}

/** A page of the agent's browser is at this address: it opened, and was not only not asked about. */
const openAt = (app: ElectronApplication, url: string): Promise<boolean> =>
  app.evaluate(
    ({ webContents }, start) =>
      webContents.getAllWebContents().some((entry) => entry.getURL().startsWith(start)),
    url,
  );

type Shown = { title: string; body: string };
const shown = (app: ElectronApplication): Promise<Shown[]> =>
  app.evaluate(
    () => (globalThis as { __complotNotify?: { shown: Shown[] } }).__complotNotify?.shown ?? [],
  );
const tray = (app: ElectronApplication): Promise<{ attention: boolean; summary: string }> =>
  app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { tray: { attention: boolean; summary: string } } })
        .__complotNotify?.tray ?? { attention: false, summary: '' },
  );

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** The plain words the person writes, and the calls the demo tool makes for them. */
function script(shop: StandInShop): Record<string, string> {
  const at = (path: string) => `${shop.named}${path}`;
  // Each checkout in a page of its own: its first control is e1 there.
  const buy = (path: string) =>
    [call('tabs', { action: 'new', url: at(path) }), call('read', { filter: 'interactive' })].join(
      '\n',
    );
  const purchase = {
    item: 'Trail lamp, 1 unit',
    seller: 'Northwind Outfitters',
    total: '$48.20',
  };
  return {
    // Woken by a late answer: it goes on with what it was doing.
    'allowed your earlier request "Open': call('navigate', { url: at('/') }),
    'allowed your earlier request "Pay': [
      call('request_purchase', purchase),
      call('read', { filter: 'interactive' }),
      call('click', { ref: 'e1' }),
    ].join('\n'),
    // The ask from the owner's picture: the same page, tried again while the ask is open.
    'Open the shop': [call('navigate', { url: at('/') }), call('navigate', { url: at('/') })].join(
      '\n',
    ),
    'Open the Spanish checkout': buy('/es/checkout'),
    // A message after every step, as some models write: "Done." after each call.
    'Read the reviews': [
      call('read', {}),
      call('scroll', { direction: 'down' }),
      call('wait', { ms: 200 }),
      call('scroll', { direction: 'down' }),
      call('wait', { ms: 200 }),
      call('read', {}),
    ].join('\n'),
    'Buy the trail lamp': [
      buy('/checkout'),
      // Straight to the final button: refused, it has to ask first.
      call('click', { ref: 'e1' }),
      call('request_purchase', purchase),
    ].join('\n'),
    'Buy it once more': [buy('/checkout'), call('click', { ref: 'e1' })].join('\n'),
    'Buy the stove': [
      buy('/express'),
      call('click', { ref: 'e1' }),
      call('request_purchase', {
        item: 'Camp stove, 1 unit',
        seller: 'Northwind Outfitters',
        total: '$31.00',
      }),
    ].join('\n'),
    'Pay in Spanish': [buy('/es/checkout'), call('click', { ref: 'e1' })].join('\n'),
    'Type the card': [buy('/card'), call('type', { ref: 'e1', text: '4242 4242 4242 4242' })].join(
      '\n',
    ),
    'Buy without spending': [
      buy('/checkout'),
      call('click', { ref: 'e1' }),
      call('request_purchase', purchase),
    ].join('\n'),
    // Another site of the stand-in (its www name): never allowed before.
    'Open the other address': call('navigate', { url: `${shop.named.replace('//', '//www.')}/` }),
    'Open the third address': call('navigate', { url: `${shop.named.replace('//', '//news.')}/` }),
    'Buy at the top level': [
      buy('/checkout'),
      call('click', { ref: 'e1' }),
      call('request_purchase', purchase),
    ].join('\n'),
    'Buy without asking': [
      buy('/checkout'),
      call('request_purchase', purchase),
      call('read', { filter: 'interactive' }),
      call('click', { ref: 'e1' }),
    ].join('\n'),
  };
}

test('an ask waits once; Always allow holds; a purchase is asked, placed once, refused without it', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agent-flow-'));
  let shop: StandInShop | undefined;
  let app: ElectronApplication | undefined;
  try {
    shop = await serveShop();
    // Named by its host on every card and line; the test server's port is in its address only.
    const site = 'shop.test';
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      // Each section keeps its own panel: Code's open says nothing about Agents' (closed here).
      settings: {
        'workspace.section': 'agents',
        'workspace.panelOpen': true,
        'workspace.agentsPanelOpen': false,
        // Only the careful level asks before a new site: at the others looking never asks.
        'agents.newLevel': 'ask',
      },
      switches: [shopSwitch()],
      env: {
        COMPLOT_TEST_ASK_WAIT_MS: '4000',
        COMPLOT_TEST_DEMO_CALLS: JSON.stringify(script(shop)),
      },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await createAgent(page, 'Scout');

    await test.step('one ask is one card, one line and one notification, however often it tries', async () => {
      await send(page, 'Open the shop');
      // The person is away: the window is in the tray.
      await showWindow(app as ElectronApplication, false);
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      await idle(page);
      await showWindow(app as ElectronApplication, true);
      const choices = page.locator(`${card} .th-request-actions button`);
      await expect(choices).toHaveText(['Allow', `Always allow ${site}`, 'Deny']);
      // The full address is one hover away, on the title.
      await expect(
        page.locator(`${card} .th-request-head > span:not(.th-request-mark)`),
      ).toHaveAttribute('title', `${shop?.named}/`);
      // One quiet way out: to where the level of asking is set, not a third choice. Agents'
      // panel was closed (Code's open): the way out opens it.
      // Nothing that puts the focus on the card lands on Permission: the answers come first.
      await page.locator(card).focus();
      await page.keyboard.press('Tab');
      await expect(page.locator(`${card} .th-request-actions button`).first()).toBeFocused();
      await expect(page.locator('[data-section="agents"] .shell-panel')).toBeHidden();
      await page.locator(`${card} [data-action="open-level"]`).click();
      await expect(page.locator('[data-section="agents"] .shell-panel')).toBeVisible();
      await expect(page.locator('[data-section="permission"]')).toBeVisible();
      // The room narrowed and the card grew: it still clears the dock, its choices in view.
      await expect.poll(() => clearsDock(page), { timeout: 5_000 }).toBe(true);
      await panelTab(page, 'details');
      await idle(page);
      // Its two tries joined the one ask: still one card, nothing opened, the turn ended waiting.
      await expect(page.locator(card)).toHaveCount(1);
      await expect(page.locator('.ag-card')).toHaveCount(0);
      // Said once; the notification is sent from the main process a moment after the card shows.
      const asked = async () =>
        (await shown(app as ElectronApplication)).filter((n) => n.body.includes(`Open ${site}?`))
          .length;
      await expect.poll(asked, { timeout: 10_000 }).toBe(1);
      expect((await tray(app as ElectronApplication)).attention).toBe(true);
    });

    await test.step('a late Allow wakes it, the page opens, and the card says it was allowed', async () => {
      await page.locator(`${card} .th-request-actions button`, { hasText: /^Allow$/ }).click();
      await expect(page.locator(card)).toHaveCount(0, { timeout: 15_000 });
      await idle(page);
      // One row, in the words it has everywhere: allowed this once, and what it asked.
      const settled = new RegExp(`Allowed once\\s*·\\s*Open ${site.replace('.', '\\.')}\\?`);
      await expect(page.locator(room)).toContainText(settled);
      // One act once: the page it allowed, opened right under it, is not drawn again.
      await expect(page.locator(`${room} .th-row`).filter({ hasText: /^Opened/ })).toHaveCount(0);
      // Its tries are not drawn as failures beside the card: the card says it.
      await expect(page.locator(room)).not.toContainText('Failed');
      // The settled card is the whole record: no "Your answer" bubble says it again.
      await expect(page.locator(`${room} .ab-person`)).toHaveCount(1);
      expect((await tray(app as ElectronApplication)).attention).toBe(false);
    });

    await test.step('a message after every step: one line of work and one answer, no "Done." between', async () => {
      await send(page, 'Read the reviews');
      await idle(page);
      const turn = page.locator(`${room} .th-item`).filter({
        has: page.locator('.th-user-bubble', { hasText: 'Read the reviews' }),
      });
      await expect(turn).toHaveCount(1);
      // After the message: its work is one row, and "Done." is a bubble once, as the answer.
      const after = page.locator(`${room} .th-item`);
      const texts = await after.evaluateAll((rows) =>
        rows.map((row) => ({
          bubble: row.querySelector('.ab-agent > .ab-bubble')?.textContent?.trim() ?? null,
          work: row.querySelector('.th-work') !== null,
          user: row.querySelector('.th-user-bubble')?.textContent?.trim() ?? null,
        })),
      );
      const from = texts.findIndex((row) => row.user === 'Read the reviews');
      const rest = texts.slice(from + 1);
      expect(rest.filter((row) => row.work)).toHaveLength(1);
      expect(rest.filter((row) => row.bubble === 'Done.')).toHaveLength(1);
      // The answer comes after the work: the last words, the one bubble of the turn.
      expect(rest.filter((row) => row.bubble !== null).at(-1)?.bubble).toBe('Done.');
      expect(rest.findIndex((row) => row.bubble === 'Done.')).toBeGreaterThan(
        rest.findIndex((row) => row.work),
      );
      // Opened, the steps read with their counts and no "Done." among them as a message.
      await page.locator(`${room} .th-work[data-reading] > .th-row[data-group]`).last().click();
      const steps = page
        .locator(`${room} .th-work[data-reading]`)
        .last()
        .locator('.th-panel .th-row');
      await expect(steps.filter({ hasText: 'Scrolled the page' })).toContainText('2 times');
      await expect(steps.filter({ hasText: /^Done\.$/ })).toHaveCount(0);
    });

    await test.step('Always allow: the next run is not asked, and Details lists the site', async () => {
      await createAgent(page, 'Buyer');
      await send(page, 'Open the shop');
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      await idle(page);
      await page
        .locator(`${card} .th-request-actions button`, { hasText: `Always allow ${site}` })
        .click();
      await expect(page.locator(card)).toHaveCount(0, { timeout: 15_000 });
      await idle(page);
      // The next run, on another page of the site: no ask.
      await send(page, 'Open the Spanish checkout');
      await idle(page);
      await expect(page.locator(card)).toHaveCount(0);
      await panelTab(page, 'details');
      const computer = page.locator('[data-section="computer"]');
      await computer.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await expect(computer.locator(`[data-site="${shop?.named}"]`)).toHaveCount(1);
      await expect(computer.locator('.ag-site')).toContainText(site);
      await expect(computer.locator('.ag-site')).not.toContainText(String(shop?.port));
      const permission = page.locator('[data-section="permission"]');
      await expect(permission.getByText('Spending', { exact: true })).toBeVisible();
      await panelTab(page, 'details');
    });

    await test.step('a purchase: the final button is refused until the person allows the total', async () => {
      await send(page, 'Buy the trail lamp');
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      await expect(
        page.locator(`${card} .th-request-head > span:not(.th-request-mark)`),
      ).toHaveText('Pay $48.20 to Northwind Outfitters?');
      await expect(page.locator(card)).toContainText('Trail lamp, 1 unit');
      await expect(page.locator(card)).toContainText('$48.20');
      await expect(page.locator(`${card} .th-request-actions button`)).toHaveText([
        'Allow',
        'Deny',
      ]);
      await idle(page);
      expect(shop?.orders).toEqual([]);
      await page.locator(`${card} .th-request-actions button`, { hasText: /^Allow$/ }).click();
      await expect.poll(() => shop?.orders.length, { timeout: 30_000 }).toBe(1);
      expect(shop?.orders[0]).toMatchObject({ page: '/checkout', total: '$48.20' });
      await idle(page);
    });

    await test.step('a second order needs a second Allow', async () => {
      await send(page, 'Buy it once more');
      await idle(page);
      expect(shop?.orders).toHaveLength(1);
    });

    await test.step('a "Continue" that places the order is refused, and Deny stops it', async () => {
      await send(page, 'Buy the stove');
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      await idle(page);
      await page.locator(`${card} .th-request-actions button`, { hasText: /^Deny$/ }).click();
      await expect(page.locator(card)).toHaveCount(0, { timeout: 15_000 });
      await idle(page);
      expect(shop?.orders).toHaveLength(1);
    });

    await test.step('in Spanish too, and a card field is never typed in', async () => {
      await send(page, 'Pay in Spanish');
      await idle(page);
      await send(page, 'Type the card');
      await idle(page);
      expect(shop?.orders).toHaveLength(1);
    });

    const permission = page.locator('[data-section="permission"]');
    const spending = (name: string) => permission.getByRole('radio', { name, exact: true });

    await test.step('Spending: Not allowed refuses the purchase and the button', async () => {
      await panelTab(page, 'details');
      await permission.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      // Below the level that asks nothing there is no Without asking.
      await expect(spending('Without asking')).toHaveCount(0);
      await spending('Not allowed').click();
      await expect(spending('Not allowed')).toHaveAttribute('aria-checked', 'true');
      await panelTab(page, 'details');
      await send(page, 'Buy without spending');
      await idle(page);
      await expect(page.locator(card)).toHaveCount(0);
      expect(shop?.orders).toHaveLength(1);
    });

    await test.step('Guided: looking never asks, a new site opens with no card', async () => {
      await panelTab(page, 'details');
      await permission.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await permission.locator('[data-mode="guided"]').click();
      await expect(permission.locator('[data-mode="guided"]')).toBeChecked();
      await panelTab(page, 'details');
      await send(page, 'Open the third address');
      await idle(page);
      await expect(page.locator(card)).toHaveCount(0);
      expect(await openAt(app as ElectronApplication, 'http://news.shop.test')).toBe(true);
    });

    await test.step('Asks nothing: a new site opens with no card', async () => {
      await panelTab(page, 'details');
      await permission.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await permission.locator('[data-mode="free"]').click();
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await expect(permission.locator('[data-mode="free"]')).toBeChecked();
      await panelTab(page, 'details');
      await send(page, 'Open the other address');
      await idle(page);
      await expect(page.locator(card)).toHaveCount(0);
      expect(await openAt(app as ElectronApplication, 'http://www.shop.test')).toBe(true);
    });

    await test.step('at that level a purchase still asks, unless Spending says Without asking', async () => {
      await panelTab(page, 'details');
      await spending('Ask every time').click();
      await panelTab(page, 'details');
      await send(page, 'Buy at the top level');
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      await idle(page);
      await page.locator(`${card} .th-request-actions button`, { hasText: /^Deny$/ }).click();
      await expect(page.locator(card)).toHaveCount(0, { timeout: 15_000 });
      await idle(page);
      expect(shop?.orders).toHaveLength(1);

      await panelTab(page, 'details');
      await spending('Without asking').click();
      await expect(spending('Without asking')).toHaveAttribute('aria-checked', 'true');
      await panelTab(page, 'details');
      await send(page, 'Buy without asking');
      await idle(page);
      await expect(page.locator(card)).toHaveCount(0);
      await expect.poll(() => shop?.orders.length, { timeout: 30_000 }).toBe(2);
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    await shop?.close();
    removeDir(work);
  }
});

test('the queue: three wait in order, one goes now, edits and removals, and a stop says what waits', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agent-queue-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
      // The slow answer goes on for as long as three messages take to write and to rewrite.
      env: { COMPLOT_TEST_DEMO_PACE_MS: '150' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await test.step('at 720×600 the new-agent form scrolls its fields and Create is pressed in sight', async () => {
      await sizeTo(app as ElectronApplication, 720, 600);
      await createAgent(page, 'Keeper');
      await sizeTo(app as ElectronApplication, 1280, 800);
    });
    const word = page.locator(`${room} .th-status-word[aria-expanded]`);
    const rows = page.locator(`${room} .th-queue .th-queued`);

    await test.step('three messages typed while it works wait in order', async () => {
      await send(page, 'slow');
      for (const text of ['first after', 'second after', 'third after']) await send(page, text);
      await expect(word).toHaveText('3 queued');
      // One quiet line says when they go.
      await expect(page.locator(`${room} .th-status-when`)).toHaveText(
        'Sends when Keeper finishes',
      );
      await word.click();
      await expect(rows.locator('.th-queued-text')).toHaveText([
        'first after',
        'second after',
        'third after',
      ]);
    });

    await test.step('edit one, in the field over a draft that comes back, and remove one', async () => {
      const field = page.locator(`${room} .composer-editor`);
      await field.click();
      await page.keyboard.type('half written');
      await rows.nth(2).getByRole('button', { name: 'Edit' }).click();
      await expect(field).toHaveText('third after');
      await expect(page.locator(`${room} .composer-editing`)).toHaveText('Editing message');
      await page.keyboard.press('Control+A');
      await page.keyboard.type('third, edited');
      await page.keyboard.press('Enter');
      await expect(field).toHaveText('half written');
      await expect(page.locator(`${room} .composer-editing`)).toHaveCount(0);
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      await expect(rows.locator('.th-queued-text')).toHaveText([
        'first after',
        'second after',
        'third, edited',
      ]);
      await rows.nth(0).getByRole('button', { name: 'Remove' }).click();
      await expect(rows.locator('.th-queued-text')).toHaveText(['second after', 'third, edited']);
    });

    await test.step('Send now on one: it goes into the running turn, the other keeps waiting', async () => {
      await rows.nth(1).getByRole('button', { name: 'Send now' }).click();
      await expect(word).toHaveText('1 queued');
      await expect(page.locator(`${room}`)).toContainText('third, edited');
    });

    await test.step('Stop with one waiting: it is said once, beside the control that sends it', async () => {
      await page.locator(`${room} [data-control="stop"]`).click();
      await idle(page);
      await expect(word).toHaveText('1 message held');
      // The roster says it stopped, never the words of an earlier answer.
      await expect(
        page.locator('.ag-row[data-agent]', { hasText: 'Keeper' }).locator('.ag-row-preview'),
      ).toHaveText('Stopped');
      await expect(page.locator(`${room} .th-status-word[data-held]`)).toHaveText('Send');
      // The conversation does not say it a second time.
      await expect(page.locator(room)).not.toContainText('waits in the queue');
    });

    await test.step('remove the last one: the queue is gone', async () => {
      if ((await rows.count()) === 0) await word.click();
      await rows.nth(0).getByRole('button', { name: 'Remove' }).click();
      await expect(word).toHaveCount(0);
    });

    await test.step('an ask open: the roster names it, and Send now answers it with the words', async () => {
      await send(page, 'approve');
      await expect(page.locator(card)).toHaveCount(1, { timeout: 30_000 });
      // The line names the ask, as for a site; the chip beside it says a review waits.
      const line = page
        .locator('.ag-row[data-agent]', { hasText: 'Keeper' })
        .locator('.ag-row-preview');
      await expect(line).toHaveText('Run git status?');
      await send(page, 'Look at the log instead');
      await expect(word).toHaveText('1 queued');
      if ((await rows.count()) === 0) await word.click();
      // Said in words on its row, not a bare arrow.
      await expect(rows.nth(0).locator('[data-action="send-now"]')).toHaveText('Send now');
      await rows.nth(0).getByRole('button', { name: 'Send now' }).click();
      await expect(page.locator(card)).toHaveCount(0, { timeout: 15_000 });
      await expect(word).toHaveCount(0);
      await idle(page);
      // The words are the answer: said on the ask's own line, with nothing to open. The
      // command never ran, and no line says it did.
      const settled = page.locator(`${room} .th-row`, { hasText: 'Run git status?' }).last();
      await expect(settled).toContainText('Denied');
      await expect(settled).toContainText('Look at the log instead');
      await expect(page.locator(room)).not.toContainText('Ran git status');
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(work);
  }
});
