import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite, type TestSite } from '../../scripts/lib/browser-site.ts';

/**
 * The agent's browser without a browser's frame, in the real built app with
 * the demo tool. Its Browser tab holds one card per page (a picture drawn
 * pixel for pixel, the title, the host), the page it drives marked; a page a
 * page opens is a card at once. A card opens the page large in place of the
 * conversation: the real page, which the person watches without touching
 * (their pointer, wheel and keys do not reach it) while the agent works on.
 * Looking at another page never moves the agent. Taken over, the page and its
 * controls are the person's. Closing follows the agent's closing; the person
 * closes a page from its card, asked first while the agent uses it. Main
 * takes pictures of the pages only while their cards are seen.
 */

const room = '.ag-room';
const stage = '.ag-cs';

/** Says something to the agent from the field on screen: the conversation's, or the one under its page. */
async function send(page: Page, text: string): Promise<void> {
  const large = (await page.locator(`${stage} .composer-editor`).count()) > 0;
  await page.locator(`${large ? stage : room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(1, { timeout: 15_000 });
}

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** Pictures main took of any page since the last call (counted from the first call on). */
async function captures(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ webContents }) => {
    const state = globalThis as { testCaptures?: number };
    if (state.testCaptures === undefined) {
      state.testCaptures = 0;
      let proto: object | null = webContents.getAllWebContents()[0] ?? null;
      while (proto !== null && !Object.hasOwn(proto, 'capturePage')) {
        proto = Object.getPrototypeOf(proto);
      }
      const holder = proto as { capturePage: (...args: unknown[]) => unknown };
      const original = holder.capturePage;
      holder.capturePage = function (this: unknown, ...args: unknown[]) {
        state.testCaptures = (state.testCaptures ?? 0) + 1;
        return original.apply(this, args);
      };
    }
    const count = state.testCaptures;
    state.testCaptures = 0;
    return count;
  });
}

async function setShown(app: ElectronApplication, shown: boolean): Promise<void> {
  await app.evaluate(({ BrowserWindow }, show) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (show) win?.show();
    else win?.hide();
  }, shown);
}

/** Runs a script in the agent's page at this address (main's side: no input, no gesture needed). */
async function inPage<T>(app: ElectronApplication, path: string, script: string): Promise<T> {
  return app.evaluate(
    async ({ webContents }, [where, code]) => {
      const found = webContents
        .getAllWebContents()
        .filter((contents) => new URL(contents.getURL() || 'about:blank').pathname === where);
      const contents = found.at(-1);
      if (contents === undefined) throw new Error(`no page at ${where}`);
      return contents.executeJavaScript(code, true);
    },
    [path, script] as const,
  ) as Promise<T>;
}

/**
 * The person's own pointer, wheel and keys on the page at this address, as the
 * window would give them, and what the page received.
 */
async function personActs(
  app: ElectronApplication,
  path: string,
): Promise<{ downs: number; keys: number; scrolled: number }> {
  await inPage(
    app,
    path,
    `window.__got = { downs: 0, keys: 0 };
     addEventListener('mousedown', () => window.__got.downs++, true);
     addEventListener('keydown', () => window.__got.keys++, true);
     window.__y0 = scrollY; 1`,
  );
  await app.evaluate(({ webContents }, where) => {
    const contents = webContents
      .getAllWebContents()
      .filter((entry) => new URL(entry.getURL() || 'about:blank').pathname === where)
      .at(-1);
    if (contents === undefined) return;
    contents.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 });
    contents.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 });
    contents.sendInputEvent({ type: 'mouseWheel', x: 40, y: 40, deltaX: 0, deltaY: -400 });
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'End' });
  }, path);
  await new Promise((resolve) => setTimeout(resolve, 600));
  return inPage(
    app,
    path,
    `({ downs: window.__got.downs, keys: window.__got.keys, scrolled: Math.round(scrollY - window.__y0) })`,
  );
}

test('the agent’s pages are cards; one opens large as the real page, watched, taken, closed', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agent-browser-'));
  let site: TestSite | undefined;
  let app: ElectronApplication | undefined;
  try {
    site = await serveTestSite();
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const cards = page.locator('.ag-card');
    const tabs = page.locator(`${stage} .ag-cs-tab`);
    const pill = page.locator(`${stage} .ag-cs-pill`);
    const origin = new URL(site.origin).host;

    await test.step('an agent with no page: its Browser tab says what to do next', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel('Name').fill('Scout');
      await form.getByLabel('Role').fill('Looks things up');
      await form.getByLabel('Instructions').fill('Be brief.');
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Scout');
      await idle(page);
      // At rest, the header says nothing beside the name.
      await expect(page.locator('.ag-head-state')).toHaveCount(0);
      await page.locator('[data-control="browser"]').click();
      await expect(page.locator('.ag-panel .ui-empty')).toHaveText('Ask Scout to open a page');
      // A new page applies; filling the window does not, with no page to show.
      await expect(page.locator('.shell-panel-head [data-action="new-page"]')).toHaveCount(1);
      await expect(page.locator('.shell-panel-head [data-action="expand"]')).toHaveCount(0);
    });

    await test.step('two pages it opens are two cards, each picture pixel for pixel', async () => {
      await send(
        page,
        [
          call('tabs', { action: 'new', url: `${site?.origin}/forms.html` }),
          call('tabs', { action: 'new', url: `${site?.origin}/table.html` }),
        ].join('\n'),
      );
      await idle(page);
      await expect(cards).toHaveCount(2);
      // In the order they were opened: a new page never moves the others.
      await expect(cards.locator('.ag-card-title')).toHaveText(['Forms', 'Table']);
      // The host, with its port: two servers on this computer differ only by it.
      await expect(cards.locator('.ag-card-host')).toHaveText([origin, origin]);
      const pictures = cards.locator('[data-thumb="shown"] img');
      await expect(pictures).toHaveCount(2, { timeout: 20_000 });
      // Kept without loss, and one pixel of the picture is one pixel of the screen.
      const drawn = await pictures.evaluateAll((images) =>
        (images as HTMLImageElement[]).map((image) => ({
          png: image.src.startsWith('data:image/png;'),
          ratio:
            image.naturalWidth / (image.getBoundingClientRect().width * window.devicePixelRatio),
        })),
      );
      for (const one of drawn) {
        expect(one.png, 'a lossless picture').toBe(true);
        expect(Math.abs(one.ratio - 1), `drawn at ${one.ratio}`).toBeLessThan(0.01);
      }
      // No browser frame: no address field, no toolbar, no tab strip.
      await expect(page.locator('.ag-panel input, .ag-panel [role="toolbar"]')).toHaveCount(0);
    });

    await test.step('the page it drives is marked, and the header says it works', async () => {
      const forms = (await cards.first().getAttribute('data-tab')) ?? '';
      await captures(app as ElectronApplication);
      await send(
        page,
        Array.from({ length: 8 }, (_, step) => [
          call('scroll', { direction: step % 2 === 0 ? 'down' : 'up', amount: 300, tabId: forms }),
          call('wait', { ms: 1500, tabId: forms }),
        ])
          .flat()
          .join('\n'),
      );
      await expect(page.locator('.ag-card[data-driven]')).toHaveCount(1);
      await expect(page.locator('.ag-card[data-driven] .ag-card-title')).toHaveText('Forms');
      await expect(page.locator('.ag-head-state')).toHaveText('Working');
      // The mark stays between two actions: it does not come and go with each one.
      const marks: number[] = [];
      for (let look = 0; look < 15; look++) {
        marks.push(await page.locator('.ag-card[data-driven]').count());
        await page.waitForTimeout(200);
      }
      expect(marks, 'the driven mark, looked at every 200 ms').toEqual(marks.map(() => 1));
      // While it acts, its card's picture is taken again, a few seconds apart at most.
      await page.waitForTimeout(8000);
      const taken = await captures(app as ElectronApplication);
      expect(taken, 'pictures while it acts').toBeGreaterThan(0);
      expect(taken, 'pictures while it acts').toBeLessThanOrEqual(6);

      // Hidden, nothing is taken, though the agent goes on.
      await setShown(app as ElectronApplication, false);
      await page.waitForTimeout(1000);
      await captures(app as ElectronApplication);
      await page.waitForTimeout(6000);
      expect(await captures(app as ElectronApplication), 'pictures while hidden').toBe(0);
      await setShown(app as ElectronApplication, true);
      await idle(page);
      await expect(page.locator('.ag-card[data-driven]')).toHaveCount(0, { timeout: 15_000 });
    });

    await test.step('a page a page opens is another card at once', async () => {
      const before = Date.now();
      await inPage(
        app as ElectronApplication,
        '/forms.html',
        `document.querySelector('#popup').click(); 1`,
      );
      await expect(cards).toHaveCount(3, { timeout: 3000 });
      const after = Date.now() - before;
      test.info().annotations.push({ type: 'pop-up to card', description: `${after} ms` });
      process.stdout.write(`a pop-up became a card in ${after} ms\n`);
      await expect(cards.locator('.ag-card-title')).toHaveText(['Forms', 'Table', 'Table']);
    });

    await test.step('a card opens the real page large, watched and not touched', async () => {
      const first = cards.first();
      await expect(first).toBeVisible();
      await first.hover();
      await expect(first.locator('.ag-card-pill')).toBeVisible();
      await expect(first.locator('[data-action="close-page"]')).toBeVisible();
      await first.locator('.ag-card-open').click();
      await expect(page.locator(stage)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-name`)).toHaveText('Scout');
      await expect(page.locator(`${stage} [data-action="back-to-chat"]`)).toBeVisible();
      await expect(tabs).toHaveCount(3);
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/forms.html');
      // While the agent has the page its controls say what it could do and are not buttons; a new
      // page is not the person's to open.
      await expect(page.locator(`${stage} .ag-cs-nav button`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-nav [data-action="reload"]`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-tabs [data-action="new-page"]`)).toHaveCount(0);
      await expect(pill).toContainText('Idle');
      // The page shown is the page itself, in the window where the stage keeps its place.
      const box = await page.locator(`${stage} .ag-cs-page`).boundingBox();
      const placed = await (app as ElectronApplication).evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        return (win?.contentView.children ?? [])
          .map((view) => ({
            url:
              'webContents' in view ? (view as Electron.WebContentsView).webContents.getURL() : '',
            bounds: view.getBounds(),
          }))
          .filter((entry) => entry.url.endsWith('/forms.html'));
      });
      expect(placed).toHaveLength(1);
      expect(Math.abs((placed[0]?.bounds.width ?? 0) - (box?.width ?? 0))).toBeLessThanOrEqual(2);
      // Watched, the person's pointer, wheel and keys do not reach it.
      expect(await personActs(app as ElectronApplication, '/forms.html')).toEqual({
        downs: 0,
        keys: 0,
        scrolled: 0,
      });
    });

    await test.step('looking at another page never moves the agent', async () => {
      const forms = (await cards.first().getAttribute('data-tab')) ?? '';
      // From here the page is watched large: the cards under it are not seen.
      await captures(app as ElectronApplication);
      // The agent takes its first page somewhere long and goes down it, step by step.
      await send(
        page,
        [
          call('navigate', { url: `${site?.origin}/long.html`, tabId: forms }),
          ...Array.from({ length: 6 }, () => [
            call('scroll', { direction: 'down', amount: 200, tabId: forms }),
            call('wait', { ms: 700, tabId: forms }),
          ]).flat(),
        ].join('\n'),
      );
      // The person looks at the table while the agent works on its own page.
      await tabs.nth(1).click();
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/table.html');
      const table = await inPage<number>(app as ElectronApplication, '/table.html', 'scrollY');
      await expect(tabs.first()).toHaveAttribute('data-driven', '');
      await expect(pill).toContainText('On another page');
      await idle(page);
      const down = await inPage<number>(app as ElectronApplication, '/long.html', 'scrollY');
      expect(down, 'the agent went down its own page').toBeGreaterThan(0);
      // The table it was not asked about stayed where it was, and is still the one shown.
      expect(await inPage<number>(app as ElectronApplication, '/table.html', 'scrollY')).toBe(
        table,
      );
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.first()).toContainText('Long');
    });

    await test.step('taken over, the page and its controls are the person’s', async () => {
      const watched = await captures(app as ElectronApplication);
      expect(watched, 'pictures taken while the page is watched large').toBe(0);
      await pill.locator('[data-action="take-over"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(1);
      await expect(pill).toContainText('You are in control');
      await expect(page.locator(`${stage} .ag-cs-nav button[data-action="reload"]`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-field`)).toHaveValue(/\/table\.html$/);
      await expect(page.locator(`${stage} .ag-cs-tabs [data-action="new-page"]`)).toHaveCount(1);
      const acted = await personActs(app as ElectronApplication, '/table.html');
      expect(acted.downs, 'the person’s pointer reaches the page').toBeGreaterThan(0);
      expect(acted.keys, 'the person’s keys reach the page').toBeGreaterThan(0);
      await pill.locator('[data-action="hand-back"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(0);
    });

    await test.step('taken over while the agent works, the pill alone says who has it', async () => {
      // The agent waits on its own page while the person takes the one shown.
      const forms = (await tabs.first().getAttribute('data-tab')) ?? '';
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
      await send(page, call('wait', { ms: 30_000, tabId: forms }));
      const badge = page.locator(`${stage} .ag-cs-head .ag-head-state`);
      const stop = page.locator(`${stage} [data-control="stop"]`);
      await expect(badge).toHaveText('Working');
      await expect(stop).toHaveCount(1);
      await pill.locator('[data-action="take-over"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(1);
      await expect(pill).toContainText('You are in control');
      await expect(badge).toHaveCount(0);
      await expect(stop).toHaveCount(0);
      // Watched and taken over do not look alike: a line of text, then a field.
      await expect(page.locator(`${stage} .ag-cs-url`)).toHaveCount(0);
      await expect(page.locator(`${stage} .ag-cs-field`)).toHaveCount(1);
      await pill.locator('[data-action="hand-back"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(0);
      await expect(badge).toHaveText('Working');
      await expect(page.locator(`${stage} .ag-cs-url`)).toHaveCount(1);
      await stop.click();
      await idle(page);
    });

    await test.step('the field under the page talks to the same conversation', async () => {
      await page.locator(`${stage} .composer-editor`).click();
      await page.keyboard.insertText('Which row is first?');
      await page.keyboard.press('Enter');
      await page.locator(`${stage} [data-action="back-to-chat"]`).click();
      await expect(page.locator(stage)).toHaveCount(0);
      await expect(page.locator(`${room} .th-scroll`)).toContainText('Which row is first?');
      await idle(page);
      // Back to the conversation exactly as it was: its Browser tab, the same cards.
      await expect(cards).toHaveCount(3);
    });

    await test.step('closing follows the agent; the person closes from a card', async () => {
      const popup = (await cards.nth(2).getAttribute('data-tab')) ?? '';
      await send(page, call('tabs', { action: 'close', tabId: popup }));
      await idle(page);
      await expect(cards).toHaveCount(2);
      // A page the agent uses is not closed without asking.
      const forms = (await cards.first().getAttribute('data-tab')) ?? '';
      await send(
        page,
        Array.from({ length: 6 }, () => call('wait', { ms: 1000, tabId: forms })).join('\n'),
      );
      await expect(page.locator('.ag-card[data-driven]')).toHaveCount(1);
      await cards.first().hover();
      await cards.first().locator('[data-action="close-page"]').click();
      const dialog = page.locator('.ui-dialog');
      await expect(dialog).toContainText('Scout is using this page');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(cards).toHaveCount(2);
      await idle(page);
      // One it does not use closes at once.
      await cards.nth(1).hover();
      await cards.nth(1).locator('[data-action="close-page"]').click();
      await expect(cards).toHaveCount(1);
      await expect(page.locator('.ui-dialog')).toHaveCount(0);
      // The panel's own control fills the window with the page that is left.
      await page.locator('.shell-panel-head [data-action="expand"]').click();
      await expect(tabs).toHaveCount(1);
      await page.locator(`${stage} [data-action="back-to-chat"]`).click();
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await site?.close();
    removeDir(work);
  }
});
