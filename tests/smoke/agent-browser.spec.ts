import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { hostPid, launchApp, ROOT, removeDir, untilGone } from '../../scripts/lib/app.ts';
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
  // A short turn can start and end between two looks: the message shown counts as sent too.
  const said = () => page.getByText(text.split('\n')[0] ?? text).count();
  const before = await said();
  await page.locator(`${large ? stage : room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await expect
    .poll(
      async () => (await page.locator(`${room}[data-busy]`).count()) > 0 || (await said()) > before,
      { timeout: 15_000 },
    )
    .toBe(true);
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
/**
 * Where main has placed the live view of the page at this address, if it is on screen: the
 * page's own box in the window, and how much of its height is drawn (`shown`: its frame cuts
 * its foot while something of the app floats there).
 */
async function placedAt(
  app: ElectronApplication,
  path: string,
): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
  shown: number;
  visible: boolean;
} | null> {
  return app.evaluate(({ BrowserWindow }, where) => {
    const win = BrowserWindow.getAllWindows()[0];
    const found: {
      x: number;
      y: number;
      width: number;
      height: number;
      shown: number;
      visible: boolean;
    }[] = [];
    for (const child of win?.contentView.children ?? []) {
      const held =
        'webContents' in child
          ? [{ view: child, frame: null }]
          : child.children.map((view) => ({ view, frame: child }));
      for (const { view, frame } of held) {
        if (!('webContents' in view)) continue;
        if (!(view as Electron.WebContentsView).webContents.getURL().endsWith(where)) continue;
        const own = view.getBounds();
        const outer = frame?.getBounds() ?? { x: 0, y: 0, width: own.width, height: own.height };
        found.push({
          x: outer.x + own.x,
          y: outer.y + own.y,
          width: own.width,
          height: own.height,
          shown: Math.min(own.height, outer.height),
          visible: view.getVisible() && (frame?.getVisible() ?? true),
        });
      }
    }
    return found[0] ?? null;
  }, path);
}

test('the agent’s computer is one card; it opens large as the real page, with its conversation beside it', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agent-browser-'));
  const dataDir = join(work, 'data');
  let site: TestSite | undefined;
  let app: ElectronApplication | undefined;
  try {
    site = await serveTestSite();
    const launched = await launchApp({ dataDir, settings: { 'workspace.section': 'agents' } });
    app = launched.app;
    let page = launched.page;
    // Wide enough for the conversation beside the page with room to drag it wider.
    const roomy = (running: ElectronApplication): Promise<void> =>
      running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
    await roomy(app);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const cards = () => page.locator('.ag-card');
    const more = () => page.locator('.ag-card .ag-card-more');
    const tabs = () => page.locator(`${stage} .ag-cs-tab`);
    const pill = () => page.locator(`${stage} .ag-cs-pill`);
    const column = () => page.locator(`${stage} .ag-cs-chat`);
    const floating = () => page.locator(`${stage} .ag-cs-dock .composer-editor`);
    const exchange = () => page.locator(`${stage} .ag-cs-exchange`);
    // The exchange now shown, not the one fading out where it stood.
    const shown = (who: string) =>
      exchange().locator(`.ag-cs-x:not([data-leaving]) [data-who="${who}"]`);
    let forms = '';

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
      // A new page applies; there is no card to open yet, and no control that would.
      await expect(page.locator('.shell-panel-head [data-action="new-page"]')).toHaveCount(1);
      await expect(page.locator('.shell-panel-head [data-action="expand"]')).toHaveCount(0);
      await expect(cards()).toHaveCount(0);
    });

    await test.step('two pages are one card: the one it opened last, and one more', async () => {
      await send(page, call('tabs', { action: 'new', url: `${site?.origin}/forms.html` }));
      await idle(page);
      await expect(cards()).toHaveCount(1);
      await expect(cards().locator('.ag-card-title')).toHaveText('Forms');
      await expect(more()).toHaveCount(0);
      forms = (await cards().getAttribute('data-tab')) ?? '';
      await send(page, call('tabs', { action: 'new', url: `${site?.origin}/table.html` }));
      await idle(page);
      await expect(cards()).toHaveCount(1);
      await expect(cards().locator('.ag-card-title')).toHaveText('Table');
      await expect(more()).toHaveText('1 more page');
      const pictures = cards().locator('[data-thumb="shown"] img');
      await expect(pictures).toHaveCount(1, { timeout: 20_000 });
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
      // No browser frame, and nothing on the card closes anything.
      await expect(page.locator('.ag-panel input, .ag-panel [role="toolbar"]')).toHaveCount(0);
      await expect(page.locator('.ag-panel [data-action="close-page"]')).toHaveCount(0);
    });

    await test.step('the card follows the page it drives, marked; the header says it works', async () => {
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
      // The card stays on it between two actions: it does not come and go with each one.
      const marks: string[] = [];
      for (let look = 0; look < 15; look++) {
        marks.push((await cards().getAttribute('data-tab')) ?? '');
        await page.waitForTimeout(200);
      }
      expect(marks, 'the page on the card, looked at every 200 ms').toEqual(marks.map(() => forms));
      // While it acts, the card's picture is taken again, a few seconds apart at most.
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
      // Its turn over, the card stays on the page it used last.
      await expect(cards()).toHaveAttribute('data-tab', forms);
    });

    await test.step('five pages are still one card', async () => {
      await inPage(
        app as ElectronApplication,
        '/forms.html',
        `document.querySelector('#popup').click(); 1`,
      );
      await send(
        page,
        [
          call('tabs', { action: 'new', url: `${site?.origin}/drag.html` }),
          call('tabs', { action: 'new', url: `${site?.origin}/spa.html` }),
        ].join('\n'),
      );
      await idle(page);
      await expect(cards()).toHaveCount(1);
      await expect(more()).toHaveText('4 more pages');
      await expect(cards().locator('.ag-card-title')).toHaveText('Single page');
    });

    await test.step('the card opens the real page large, watched and not touched', async () => {
      await send(page, call('tabs', { action: 'switch', tabId: forms }));
      await idle(page);
      await expect(cards()).toHaveAttribute('data-tab', forms);
      await cards().hover();
      await expect(cards().locator('.ag-card-pill')).toBeVisible();
      await cards().click();
      await expect(page.locator(stage)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-name`)).toHaveText('Scout');
      await expect(page.locator(`${stage} [data-action="back-to-chat"]`)).toBeVisible();
      await expect(tabs()).toHaveCount(5);
      await expect(tabs().first()).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/forms.html');
      // The conversation starts hidden: the field floats under the page.
      await expect(column()).toHaveCount(0);
      await expect(floating()).toHaveCount(1);
      await expect(page.locator(`${stage} [data-action="toggle-chat"]`)).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      // While the agent has the page its controls say what it could do and are not buttons; a new
      // page is not the person's to open.
      await expect(page.locator(`${stage} .ag-cs-nav button`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-nav [data-action="reload"]`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-tabrow [data-action="new-page"]`)).toHaveCount(0);
      await expect(pill()).toContainText('Idle');
      // The page shown is the page itself, in the window where the stage keeps its place.
      const box = await page.locator(`${stage} .ag-cs-page`).boundingBox();
      const placed = await placedAt(app as ElectronApplication, '/forms.html');
      expect(Math.abs((placed?.width ?? 0) - (box?.width ?? 0))).toBeLessThanOrEqual(2);
      // Watched, the person's pointer, wheel and keys do not reach it.
      expect(await personActs(app as ElectronApplication, '/forms.html')).toEqual({
        downs: 0,
        keys: 0,
        scrolled: 0,
      });
    });

    await test.step('looking at another page never moves the agent', async () => {
      // From here the page is watched large: the card under it is not seen.
      await captures(app as ElectronApplication);
      // The agent takes its first page somewhere long and goes down it, step by step.
      await send(
        page,
        [
          call('navigate', { url: `${site?.origin}/long.html?first`, tabId: forms }),
          ...Array.from({ length: 6 }, () => [
            call('scroll', { direction: 'down', amount: 200, tabId: forms }),
            call('wait', { ms: 700, tabId: forms }),
          ]).flat(),
        ].join('\n'),
      );
      // Sent from the field under the page: the layout stays, the message floats over the page.
      await expect(column()).toHaveCount(0);
      await expect(floating()).toHaveCount(1);
      await expect(shown('person')).toContainText('navigate');
      // The person looks at the table while the agent works on its own page.
      await tabs().nth(1).click();
      await expect(tabs().nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/table.html');
      const table = await inPage<number>(app as ElectronApplication, '/table.html', 'scrollY');
      await expect(tabs().first()).toHaveAttribute('data-driven', '');
      await expect(pill()).toContainText('On another page');
      await idle(page);
      const down = await inPage<number>(app as ElectronApplication, '/long.html', 'scrollY');
      expect(down, 'the agent went down its own page').toBeGreaterThan(0);
      // The table it was not asked about stayed where it was, and is still the one shown.
      expect(await inPage<number>(app as ElectronApplication, '/table.html', 'scrollY')).toBe(
        table,
      );
      await expect(tabs().nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(tabs().first()).toContainText('Long');
    });

    await test.step('taken over, the page and its controls are the person’s', async () => {
      const watched = await captures(app as ElectronApplication);
      expect(watched, 'pictures taken while the page is watched large').toBe(0);
      await pill().locator('[data-action="take-over"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(1);
      await expect(pill()).toContainText('You are in control');
      await expect(page.locator(`${stage} .ag-cs-nav button[data-action="reload"]`)).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-field`)).toHaveValue(/\/table\.html$/);
      // New page stands after the row of pages, never scrolled away with them.
      await expect(page.locator(`${stage} .ag-cs-tabrow > [data-action="new-page"]`)).toHaveCount(
        1,
      );
      const acted = await personActs(app as ElectronApplication, '/table.html');
      expect(acted.downs, 'the person’s pointer reaches the page').toBeGreaterThan(0);
      expect(acted.keys, 'the person’s keys reach the page').toBeGreaterThan(0);
      await pill().locator('[data-action="hand-back"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(0);
    });

    await test.step('taken over while the agent works, the pill alone says who has it', async () => {
      // The agent waits on its own page while the person takes the one shown.
      await expect(tabs().nth(1)).toHaveAttribute('aria-selected', 'true');
      await send(page, call('wait', { ms: 30_000, tabId: forms }));
      // The state is the pill's: the head shows the face and the name, no badge that says it again.
      const badge = page.locator(
        `${stage} .ag-cs-head .ag-head-state, ${stage} .ag-cs-head .ui-badge`,
      );
      const stop = page.locator(`${stage} [data-control="stop"]`);
      await expect(pill()).toContainText(/On another page|Giving the page a moment/);
      await expect(badge).toHaveCount(0);
      await expect(stop).toHaveCount(1);
      await pill().locator('[data-action="take-over"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(1);
      await expect(pill()).toContainText('You are in control');
      await expect(badge).toHaveCount(0);
      await expect(stop).toHaveCount(0);
      // Watched and taken over do not look alike: a line of text, then a field.
      await expect(page.locator(`${stage} .ag-cs-url`)).toHaveCount(0);
      await expect(page.locator(`${stage} .ag-cs-field`)).toHaveCount(1);
      await pill().locator('[data-action="hand-back"]').click();
      await expect(page.locator(`${stage} .ag-cs-pill[data-held]`)).toHaveCount(0);
      await expect(pill()).toContainText(/On another page|Giving the page a moment/);
      await expect(badge).toHaveCount(0);
      await expect(page.locator(`${stage} .ag-cs-url`)).toHaveCount(1);
      await stop.click();
      await idle(page);
    });

    await test.step('the large view follows the agent, unless the person picked a page by hand', async () => {
      // The table, picked by hand, stayed in front while the agent worked on its own page. Back
      // on the agent's page, the view follows the agent again, to the page it moves to.
      await tabs().first().click();
      await expect(tabs().first()).toHaveAttribute('aria-selected', 'true');
      const table = (await tabs().nth(1).getAttribute('data-tab')) ?? '';
      await send(page, call('scroll', { direction: 'down', amount: 100, tabId: table }));
      await expect(tabs().nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/table.html');
      await idle(page);
    });

    await test.step('sent from the field under the page, the exchange floats over it and nothing moves', async () => {
      const running = app as ElectronApplication;
      // The long page, scrolled: its place is what must not move.
      await tabs().first().click();
      await expect(page.locator(`${stage} .ag-cs-address`)).toContainText('/long.html');
      const scrolled = await inPage<number>(running, '/long.html', 'scrollY');
      expect(scrolled).toBeGreaterThan(0);
      const tall = await inPage<number>(running, '/long.html', 'innerHeight');
      const toggle = page.locator(`${stage} [data-action="toggle-chat"]`);
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      const before = await placedAt(running, '/long.html?first');
      await floating().click();
      await page.keyboard.insertText('Which row is first?');
      await page.keyboard.press('Enter');
      // Both sides float over the page's foot; the layout is what it was: no column, the field.
      await expect(shown('person')).toHaveText(/Which row is first\?/);
      await expect(shown('agent')).toBeVisible({ timeout: 30_000 });
      await expect(column()).toHaveCount(0);
      await expect(floating()).toHaveCount(1);
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      // The page did not move, shrink or reflow: main only stops drawing its foot under it.
      const after = await placedAt(running, '/long.html?first');
      expect(after?.visible).toBe(true);
      expect([after?.x, after?.y, after?.width, after?.height]).toEqual([
        before?.x,
        before?.y,
        before?.width,
        before?.height,
      ]);
      const over = await exchange().boundingBox();
      expect(after?.shown ?? 0).toBeLessThan(after?.height ?? 0);
      expect((after?.y ?? 0) + (after?.shown ?? 0)).toBeLessThanOrEqual(Math.round(over?.y ?? 0));
      expect(await inPage<number>(running, '/long.html', 'innerHeight')).toBe(tall);
      expect(await inPage<number>(running, '/long.html', 'scrollY')).toBe(scrolled);
      await idle(page);
      // A long answer is a few lines, code left out: the whole of it is one press away.
      await expect(shown('agent')).toContainText('That is all.');
      await expect(exchange().locator('.ag-cs-x-words')).not.toContainText('export function');
      await expect(exchange().locator('[data-action="whole-answer"]')).toBeVisible();
      // The lines the room gives, cut with no mark: the action ends the last one.
      await expect(exchange().locator('.ag-cs-x-words')).not.toContainText('…');

      // A while after the answer ended it steps back to one quiet line, and the page's foot is
      // drawn again; under the pointer it is whole again, and steps back once the pointer goes.
      await expect(exchange()).toHaveAttribute('data-phase', 'quiet', { timeout: 15_000 });
      await expect(exchange()).toContainText('Here is a short answer');
      await expect
        .poll(async () => (await placedAt(running, '/long.html?first'))?.shown ?? 0)
        .toBeGreaterThan(after?.shown ?? 0);
      await exchange().hover();
      await expect(exchange()).toHaveAttribute('data-phase', 'full');
      await expect(shown('person')).toContainText('Which row is first?');
      await page.locator(`${stage} .ag-cs-head`).hover();
      await expect(exchange()).toHaveAttribute('data-phase', 'quiet', { timeout: 10_000 });

      // The whole answer: the conversation comes beside the page, at that answer, as the head's
      // switch shows it; the large view stays, and the exchange goes (the column says the same).
      await exchange().hover();
      await expect(exchange()).toHaveAttribute('data-phase', 'full');
      await exchange().locator('[data-action="whole-answer"]').click();
      await expect(column()).toHaveCount(1);
      await expect(page.locator(stage)).toHaveCount(1);
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(exchange()).toHaveCount(0);
      await expect(
        column().locator('.th-item[data-kind="user"]', { hasText: 'Which row is first?' }),
      ).toBeInViewport();
      await toggle.click();
      await expect(column()).toHaveCount(0);

      // An ask: the pill carries it, whatever the exchange shows. A second send takes the first
      // one's place, waiting behind the ask, and says so with Send now beside it.
      await send(page, 'Please approve the status check');
      const review = pill().locator('[data-action="show-ask"]');
      await expect(review).toBeVisible({ timeout: 30_000 });
      // Sent with the pointer: the first one's words leave, then the new ones come. The two are
      // never drawn at once, and the card keeps its height through it.
      const cardHeight = (await exchange().boundingBox())?.height ?? 0;
      await page.evaluate(() => {
        const box = document.querySelector('.ag-cs-exchange');
        const seen = { leaving: 0, both: 0 };
        Object.assign(window, { exchangeOrder: seen });
        if (box === null) return;
        new MutationObserver(() => {
          const leaving = box.querySelectorAll('.ag-cs-x[data-leaving]').length;
          const current = box.querySelectorAll('.ag-cs-x:not([data-leaving])').length;
          if (leaving > 0) seen.leaving += 1;
          if (leaving > 0 && current > 0) seen.both += 1;
        }).observe(box, { childList: true, subtree: true, attributes: true });
      });
      await floating().click();
      await page.keyboard.insertText('Then tell me what changed');
      await page.locator(`${stage} .ag-cs-dock [data-control="send"]`).click();
      await expect(shown('person')).toHaveText(/Then tell me what changed/);
      await expect(exchange().locator('.ag-cs-x[data-leaving]')).toHaveCount(0);
      const order = await page.evaluate(
        () =>
          (window as unknown as { exchangeOrder: { leaving: number; both: number } }).exchangeOrder,
      );
      expect(order.leaving, 'the first one’s words were seen leaving').toBeGreaterThan(0);
      expect(order.both, 'never drawn together with the new ones').toBe(0);
      expect((await exchange().boundingBox())?.height).toBe(cardHeight);
      await expect(exchange()).not.toContainText('approve the status check');
      await expect(shown('queue')).toContainText('Queued');
      await expect(exchange().locator('[data-action="send-now"]')).toBeVisible();
      await expect(review).toBeVisible();
      // Answered where the ask is: the conversation comes on screen beside the page, and the
      // exchange goes, the column saying the same.
      await review.click();
      await expect(column()).toHaveCount(1);
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(exchange()).toHaveCount(0);
      // With the conversation beside it, Review goes to the ask's first answer, past its head's
      // Permission control (which opens the level and answers nothing).
      await expect(column().locator('.th-request [data-action="open-level"]')).toHaveCount(1);
      await review.click();
      const focused = page.locator(`${stage} .ag-cs-chat .th-request :focus`);
      await expect(focused).toHaveCount(1);
      await expect(focused).not.toHaveAttribute('data-action', 'open-level');
      await column().getByRole('button', { name: 'Allow', exact: true }).click();
      // The queued message goes out by itself once the ask is answered.
      await expect(column().locator('.th-scroll')).toContainText('Then tell me what changed', {
        timeout: 30_000,
      });
      await idle(page);
      // The page is beside the column now, narrower, at the same place in it.
      const beside = await placedAt(running, '/long.html?first');
      expect(beside?.visible).toBe(true);
      expect((beside?.x ?? 0) - (before?.x ?? 0)).toBeGreaterThan(300);
      expect(beside?.shown).toBe(beside?.height);
      expect(await inPage<number>(running, '/long.html', 'scrollY')).toBe(scrolled);
    });

    await test.step('the divider moves the page once, when it is let go', async () => {
      const grip = page.locator(`${stage} .ag-cs-grip [role="separator"]`);
      const start = Number(await grip.getAttribute('aria-valuenow'));
      const placed = await placedAt(app as ElectronApplication, '/long.html?first');
      const at = await grip.boundingBox();
      const x = (at?.x ?? 0) + (at?.width ?? 0) / 2;
      const y = (at?.y ?? 0) + 200;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let step = 1; step <= 6; step++) await page.mouse.move(x + step * 10, y);
      // While it is dragged the page keeps its size, shown as its still picture.
      await expect(page.locator(`${stage} .ag-cs-page img`)).toHaveCount(1);
      const during = await placedAt(app as ElectronApplication, '/long.html?first');
      expect(during?.width).toBe(placed?.width);
      await page.mouse.up();
      await expect(grip).toHaveAttribute('aria-valuenow', String(start + 60));
      await expect
        .poll(async () => (await placedAt(app as ElectronApplication, '/long.html?first'))?.width)
        .toBe((placed?.width ?? 0) - 60);
      await expect(page.locator(`${stage} .ag-cs-page img`)).toHaveCount(0);
      expect((await placedAt(app as ElectronApplication, '/long.html?first'))?.visible).toBe(true);
      // Dragged as far as it goes, the page keeps its least width: the column stops there.
      const far = await grip.boundingBox();
      const fx = (far?.x ?? 0) + (far?.width ?? 0) / 2;
      await page.mouse.move(fx, y);
      await page.mouse.down();
      for (let step = 1; step <= 8; step++) await page.mouse.move(fx + step * 150, y);
      await page.mouse.up();
      await expect(page.locator(`${stage} .ag-cs-page img`)).toHaveCount(0);
      await expect
        .poll(async () => (await placedAt(app as ElectronApplication, '/long.html?first'))?.width)
        .toBeGreaterThanOrEqual(560);
      // And back where it was, for what follows.
      await grip.focus();
      await page.keyboard.press('Home');
      await expect(grip).toHaveAttribute('aria-valuenow', '340');
    });

    await test.step('closing: the agent’s, and the person’s from a tab', async () => {
      const popup = (await tabs().nth(2).getAttribute('data-tab')) ?? '';
      await send(page, call('tabs', { action: 'close', tabId: popup }));
      await idle(page);
      await expect(tabs()).toHaveCount(4);
      // A page the agent uses is not closed without asking.
      await send(
        page,
        Array.from({ length: 6 }, () => call('wait', { ms: 1000, tabId: forms })).join('\n'),
      );
      await expect(tabs().first()).toHaveAttribute('data-driven', '');
      await tabs().first().hover();
      await page
        .locator(`${stage} .ag-cs-tab-wrap`)
        .first()
        .locator('[data-action="close-page"]')
        .click();
      const dialog = page.locator('.ui-dialog');
      await expect(dialog).toContainText('Scout is using this page');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(tabs()).toHaveCount(4);
      await idle(page);
      // One it does not use closes at once.
      await tabs().nth(1).hover();
      await page
        .locator(`${stage} .ag-cs-tab-wrap`)
        .nth(1)
        .locator('[data-action="close-page"]')
        .click();
      await expect(tabs()).toHaveCount(3);
      await expect(page.locator('.ui-dialog')).toHaveCount(0);
    });

    await test.step('hidden again, the field floats; Escape goes back to the conversation', async () => {
      await page.locator(`${stage} [data-action="toggle-chat"]`).click();
      await expect(column()).toHaveCount(0);
      await expect(floating()).toHaveCount(1);
      await page.locator(`${stage} [data-action="toggle-chat"]`).click();
      await expect(column()).toHaveCount(1);
      await page.locator(`${stage} .ag-cs-nav`).click({ position: { x: 4, y: 4 } });
      await page.keyboard.press('Escape');
      await expect(page.locator(stage)).toHaveCount(0);
      // Off screen again, the page is back at the size the agent works at, not the narrower
      // one it had beside the column: its card shows it as the agent sees it.
      await expect
        .poll(() => inPage<number>(app as ElectronApplication, '/long.html', 'innerWidth'))
        .toBe(1280);
      await expect(page.locator(`${room} .th-scroll`)).toContainText('Which row is first?');
      // Back to the conversation exactly as it was: its Browser tab, the one card.
      await expect(cards()).toHaveCount(1);
      await expect(more()).toHaveText('2 more pages');
    });

    await test.step('after a restart the conversation is beside the page, as wide as it was', async () => {
      await cards().click();
      const width = Number(
        await page.locator(`${stage} .ag-cs-grip [role="separator"]`).getAttribute('aria-valuenow'),
      );
      await page.locator(`${stage} [data-action="back-to-chat"]`).click();
      await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app?.close().catch(() => undefined);
      ({ app, page } = await launchApp({ dataDir }));
      page.on('pageerror', (error) => errors.push(error.message));
      await roomy(app);
      await idle(page);
      await send(page, call('tabs', { action: 'new', url: `${site?.origin}/table.html` }));
      await idle(page);
      await cards().click();
      await expect(column()).toHaveCount(1);
      await expect(page.locator(`${stage} .ag-cs-grip [role="separator"]`)).toHaveAttribute(
        'aria-valuenow',
        String(width),
      );
      await page.locator(`${stage} [data-action="back-to-chat"]`).click();
    });

    expect(errors).toEqual([]);
  } finally {
    // Nothing is deleted before its host is gone too.
    const host = app === undefined ? undefined : await hostPid(app).catch(() => undefined);
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await untilGone(host);
    await site?.close();
    removeDir(work);
  }
});
