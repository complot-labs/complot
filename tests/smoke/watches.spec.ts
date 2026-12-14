/**
 * Watches in the real app, with the scripted tool and stand-ins on this
 * computer only (a scoreboard behind a stand-in sign-in that keeps its score
 * current over a socket, its scores as JSON, a league's tool server behind its
 * own sign-in). The agent starts a watch on the page it has open; the app
 * looks on its own and spends no turn while nothing changes; a goal wakes the
 * agent once, with what changed; an address is watched from the form; an
 * app's read tool is watched and an acting one refused; the site signing out
 * stops the page watch after three looks and says so once, with what to do;
 * the person signs in again and turns it back on; the agent ends a watch.
 */
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import {
  type LiveStandIns,
  leagueTools,
  scoreSwitch,
  serveLive,
} from '../../scripts/lib/standin-live.ts';
import { type StandIn, startStandIn } from '../../scripts/lib/standin-mail.ts';
import {
  browserOpen,
  connectApp,
  detailsOpen,
  openAllowed,
  section,
} from '../../scripts/lib/watch-run.ts';

const room = '.ag-room';

async function send(page: Page, text: string): Promise<void> {
  const editor = page.locator(`${room} .composer-editor`);
  await editor.click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  // Sent: the agent is at work, or a short scripted turn already ended and the field is empty
  // (it can start and end between two checks of busy).
  await expect
    .poll(
      async () =>
        (await page.locator(`${room}[data-busy]`).count()) > 0 ||
        ((await editor.textContent()) ?? '').trim() === '',
      { timeout: 15_000 },
    )
    .toBe(true);
}

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

const call = (tool: string, args: object): string => `call ${tool} ${JSON.stringify(args)}`;

/** Runs a script in the newest page at this address, from main's side. */
async function inPage<T>(app: ElectronApplication, path: string, script: string): Promise<T> {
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
  ) as Promise<T>;
}

/** The person signs in on the stand-in board's own sign-in page. */
const PERSON_SIGNS_IN = `(() => {
  document.querySelector('#email').value = 'ada@example.test';
  document.querySelector('#password').value = 'stand-in-only';
  document.querySelector('form').submit();
  return true;
})()`;

async function setShown(app: ElectronApplication, shown: boolean): Promise<void> {
  await app.evaluate(({ BrowserWindow }, visible) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (visible) win?.show();
    else win?.hide();
  }, shown);
}

async function notified(app: ElectronApplication): Promise<{ title: string; body: string }[]> {
  return app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { title: string; body: string }[] } })
        .__complotNotify?.shown ?? [],
  );
}

test('a watch looks on its own and wakes the agent only when what it watches changes', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'watches-'));
  const signIns = join(work, 'sign-ins.txt');
  const opened = (): string[] => {
    try {
      return readFileSync(signIns, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    } catch {
      return [];
    }
  };
  let live: LiveStandIns | undefined;
  let league: StandIn | undefined;
  let app: ElectronApplication | undefined;
  try {
    live = await serveLive();
    const tools = leagueTools(live);
    league = await startStandIn({ name: 'League stand-in', tools });
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
      env: {
        COMPLOT_TEST_SIGNIN_FILE: signIns,
        COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ airtable: league.url }),
      },
      switches: [scoreSwitch()],
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const board = live.board;
    const rows = page.locator('.ag-watch');
    const pageRow = page.locator('.ag-watch[data-kind="page"]');
    const markers = page.locator(`${room} [data-marker="watch"]`);

    await test.step('with no watch, the section says to ask the agent', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel('Name').fill('Scout');
      await form.getByLabel('Role').fill('Follows the scores');
      await form.getByLabel('Instructions').fill('Be brief.');
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Scout');
      await idle(page);
      const details = page.locator('[data-control="details"]');
      if ((await details.getAttribute('aria-pressed')) !== 'true') await details.click();
      await page
        .locator('[data-section="watches"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await expect(page.locator('[data-empty="watches"]')).toHaveText(
        'Ask Scout to keep an eye on something: “Tell me when the score changes”',
      );
    });

    await test.step('the agent opens the board; the person signs in on its computer', async () => {
      // Its browser asks before a site it was never allowed; the person allows it always.
      await openAllowed(
        page,
        call('complot-browser.tabs', { action: 'new', url: `${board}/` }),
        'score.test',
        () => (live?.hits.signIn ?? 0) > 0,
      );
      await expect.poll(() => live?.hits.signIn ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
      await inPage(app as ElectronApplication, '/signin', PERSON_SIGNS_IN);
      await expect.poll(() => live?.seats() ?? 0, { timeout: 15_000 }).toBe(1);
      await browserOpen(page);
      await expect(page.locator('.ag-card .ag-card-title')).toHaveText(
        'Harbor City v Rovers · Harbor League',
        { timeout: 15_000 },
      );
    });

    await test.step('the agent watches the score: one row, one watched page, reading it now', async () => {
      await send(
        page,
        call('complot-watches.watch_page', {
          part: '1 – 0',
          every: 10,
          name: 'Harbor City v Rovers',
          instruction: 'Tell me the new score.',
          reason: 'The person follows this match',
          lasts: 'until_condition',
          end_condition: 'the match ends',
        }),
      );
      await idle(page);
      // The watch keeps a page of its own: said as watched on the computer, not among the agent's
      // pages, and never the one its card shows while the agent has a page of its own.
      await browserOpen(page);
      await expect(page.locator('.ag-card')).toHaveCount(1);
      await expect(page.locator('.ag-card .ag-card-title')).toHaveText(
        'Harbor City v Rovers · Harbor League',
      );
      await expect(page.locator('.ag-card .ag-card-watching')).toHaveText('1 watched', {
        timeout: 15_000,
      });
      await expect(page.locator('.ag-card .ag-card-more:not(.ag-card-watching)')).toHaveCount(0);
      await detailsOpen(page);
      await section(page, 'watches');
      await expect(pageRow).toHaveCount(1);
      await expect(pageRow.locator('.ag-watch-said')).toHaveText('Harbor City v Rovers');
      await expect(pageRow.locator('.ag-routine-when-words')).toContainText('Every 10 s');
      await expect(pageRow.locator('.ag-routine-when-words')).toContainText('Until the match ends');
      const boards = await app?.evaluate(
        ({ webContents }, host) =>
          webContents.getAllWebContents().filter((entry) => entry.getURL().startsWith(host)).length,
        board,
      );
      expect(boards, 'the agent’s page and the watch’s own').toBe(2);
    });

    await test.step('nothing changes: checks go on, no turn is spent', async () => {
      await page.locator('[data-action="watch-log"]').first().click();
      const log = pageRow.locator('.ag-watch-log li');
      await expect(pageRow.locator('.ag-watch-log li[data-outcome="nothingNew"]')).toHaveCount(1, {
        timeout: 40_000,
      });
      await expect(log.last()).toContainText('First check');
      // The page's own match clock ticked all along; the score did not.
      await expect(markers).toHaveCount(0);
      // Checked a few seconds ago, said to the second while the row is on screen.
      await expect(pageRow.locator('.ag-routine-when-words')).toContainText(/Checked \d+ s ago/);
    });

    await test.step('a goal wakes the agent once, with before and after', async () => {
      live?.goal('home');
      await expect(markers).toHaveCount(1, { timeout: 30_000 });
      // One line: what it follows, that it changed, when.
      await expect(markers.first()).toContainText(/Harbor City v Rovers\s*·\s*changed/);
      await idle(page);
      // Behind the line, first, what changed.
      await markers.first().locator('.ab-marker-chip').click();
      await expect(markers.first().locator('.ab-behind-change')).toHaveText('1 – 0 → 2 – 0');
      await expect(pageRow.locator('.ag-watch-log li[data-outcome="woke"]')).toContainText(
        'Woke Scout · 1 – 0 → 2 – 0',
      );
      await expect(pageRow.locator('.ag-routine-when-words')).toContainText(/Checked /);
    });

    await test.step('an address is watched from the form', async () => {
      await page.locator('[data-action="new-watch"]').click();
      const form = page.locator('[data-form="watch"]');
      await expect(form).toHaveAttribute('data-shape', 'address');
      await expect(form.locator('[data-note="kinds"]')).toHaveText(
        'For a page in its browser or an app’s tool, ask Scout',
      );
      // The form keeps to the window: Save is in sight without scrolling.
      await expect(form.locator('[data-action="save-watch"]')).toBeInViewport();
      // No path is typed: the address is read once and its parts are offered, all of it first.
      await form.locator('[data-field="url"]').fill(live?.json ?? '');
      await form.locator('[data-action="read-address"]').click();
      const which = form.getByRole('button', { name: /^Which part/ });
      await expect(which).toContainText('Everything', { timeout: 20_000 });
      await which.click();
      // Each part leads with what it holds; where it is in the data comes second.
      await page.getByRole('menuitemradio', { name: /^\d+ – \d+ match › score$/ }).click();
      await expect(which).toContainText(/\d+ – \d+/);
      await form.getByRole('button', { name: /^Check every/ }).click();
      await page.getByRole('menuitemradio', { name: 'Every 10 s' }).click();
      await form.locator('textarea[id$="do"]').fill('Tell me the new score');
      await form.locator('[data-field="reason"]').fill('A second eye on the score');
      await form.locator('[data-action="save-watch"]').click();
      const row = page.locator('.ag-watch[data-kind="address"]');
      await expect(row).toHaveCount(1);
      await expect(row.locator('.ag-watch-said')).toHaveText('127.0.0.1');
      await expect.poll(() => live?.hits.json ?? 0, { timeout: 20_000 }).toBeGreaterThan(0);
    });

    await test.step('an app’s read tool is watched; a tool that acts is refused', async () => {
      await page.evaluate(`window.location.hash = '#/settings/apps'`);
      const seen = opened().length;
      // Connected, then switched on for Scout: a new app reaches no agent until then.
      await connectApp(
        page,
        'airtable',
        'Airtable',
        async () => {
          await expect.poll(() => opened().length, { timeout: 15_000 }).toBeGreaterThan(seen);
          await fetch(await (league as StandIn).approve(opened().at(-1) as string));
        },
        ['Scout'],
      );
      for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i++) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
      }
      await send(
        page,
        call('complot-watches.watch_app', {
          app: 'Airtable',
          tool: 'post_comment',
          reason: 'Not a read',
          lasts: 'once',
        }),
      );
      await idle(page);
      await expect(page.locator('.ag-watch[data-kind="tool"]')).toHaveCount(0);
      await send(
        page,
        call('complot-watches.watch_app', {
          app: 'Airtable',
          tool: 'get_standings',
          name: 'League table',
          reason: 'The person wants to know when the table moves',
          lasts: 'always',
        }),
      );
      await idle(page);
      const tool = page.locator('.ag-watch[data-kind="tool"]');
      await expect(tool).toHaveCount(1);
      await expect(tool.locator('.ag-routine-when-words')).toContainText('Every minute');
      expect(live?.tableReads ?? 0, 'the first look, read now').toBeGreaterThan(0);
      await expect(rows).toHaveCount(3);
    });

    await test.step('the site signs out: the watch stops after three looks and says so once', async () => {
      live?.signOut();
      // The person is away, the window in the tray: told once, on the desktop. (With the
      // conversation in front, the line written there is all that is said.)
      await setShown(app as ElectronApplication, false);
      const told = async () =>
        (await notified(app as ElectronApplication)).filter((n) =>
          n.body.includes('Sign in on Scout’s computer'),
        ).length;
      await expect.poll(told, { timeout: 90_000 }).toBe(1);
      await setShown(app as ElectronApplication, true);
      await expect(pageRow).toHaveAttribute('data-state', 'stopped', { timeout: 15_000 });
      // Its reason in the warning ink, and the one thing that fixes it; the switch stays, off.
      await expect(pageRow.locator('.ag-watch-stopped > span')).toHaveText('Signed out');
      await expect(pageRow.locator('[data-action="sign-in-watch"]')).toBeVisible();
      await expect(pageRow.getByRole('switch', { name: 'Turn on' })).not.toBeChecked();
      // Stopped is stopped: no more looks, no second word, no turn.
      const reads = live?.hits.signIn ?? 0;
      await page.waitForTimeout(25_000);
      expect(
        (await notified(app as ElectronApplication)).filter((n) =>
          n.body.includes('Sign in on Scout’s computer'),
        ),
      ).toHaveLength(1);
      expect((live?.hits.signIn ?? 0) - reads, 'sign-in pages read after the stop').toBeLessThan(2);
      await expect(markers).toHaveCount(1);
    });

    await test.step('the person signs in on the agent’s computer and the watch starts again', async () => {
      const before = live?.hits.signIn ?? 0;
      await pageRow.locator('[data-action="sign-in-watch"]').click();
      await expect.poll(() => live?.hits.signIn ?? 0, { timeout: 15_000 }).toBeGreaterThan(before);
      await inPage(app as ElectronApplication, '/signin', PERSON_SIGNS_IN);
      await expect.poll(() => live?.seats() ?? 0, { timeout: 15_000 }).toBe(1);
      // The page opened large, in the person's hands: signed in, it is handed back, then back
      // to the conversation.
      const handBack = page.locator('.ag-cs-pill [data-action="hand-back"]');
      await expect(handBack).toBeVisible();
      await handBack.click();
      // Asked whether they signed in, they say yes: the page goes back to the agent.
      await page.locator('.ag-cs-pill [data-action="signed-in-yes"]').click();
      const back = page.locator('[data-action="back-to-chat"]');
      if (await back.isVisible()) await back.click();
      const details = page.locator('[data-control="details"]');
      if ((await details.getAttribute('aria-pressed')) !== 'true') await details.click();
      await pageRow.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      // Handed back signed in, it starts again by itself: nothing to turn on.
      await expect(pageRow).toHaveAttribute('data-state', 'on', { timeout: 15_000 });
      await expect(pageRow.locator('.ag-watch-log li').first()).toHaveAttribute(
        'data-outcome',
        /first|nothingNew/,
        { timeout: 30_000 },
      );
      await expect(markers).toHaveCount(1);
    });

    await test.step('the agent ends a watch with a last word; it can start again', async () => {
      await send(
        page,
        call('complot-watches.stop_watch', {
          id: 'League table',
          reason: 'The season is over',
        }),
      );
      await idle(page);
      const tool = page.locator('.ag-watch[data-kind="tool"]');
      await expect(tool).toHaveAttribute('data-state', 'ended');
      await expect(tool.locator('.ag-routine-when-words')).toContainText('Ended by the agent');
      await expect(tool.locator('.ag-routine-when-words')).toContainText('The season is over');
      await expect(tool.getByRole('switch', { name: 'Start again' })).not.toBeChecked();
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await live?.close();
    await league?.close();
    removeDir(work);
  }
});
