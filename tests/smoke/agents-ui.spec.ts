import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import {
  addOnItsOwn,
  fillAgent,
  panelTab,
  sayInRoom as send,
} from '../../scripts/lib/agent-moves.ts';
import { hostPid, launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite, type TestSite } from '../../scripts/lib/browser-site.ts';

/**
 * The Agents section in the real built app, with the demo tool: an agent is
 * made through the dialog and says hello, talks, asks, remembers a fact the
 * person undoes, gets a routine that runs, opens a local page in its browser,
 * asks the person to take it, gets it back, and is paused and resumed.
 * Every wait is for something the interface shows.
 */

const room = '.ag-room';

/** The conversation shown is neither working nor waiting. */
async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

async function section(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-section="${id}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

test('an agent is made, talks, asks, remembers, runs a routine and shares its browser', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-ui-'));
  // The folder an agent is given is outside every repository (never the one the tree belongs to).
  const box = mkdtempSync(join(tmpdir(), 'complot-agents-ui-'));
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
    const row = page.locator('.ag-row');

    await test.step('with no agents the section offers three ways to start and invents nobody', async () => {
      await expect(page.locator('.ag-starts[data-ready] .ag-start')).toHaveCount(3);
      await expect(row).toHaveCount(0);
    });

    await test.step('an agent made in the dialog opens its room and says hello', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await fillAgent(form, {
        name: 'Keeper',
        role: 'Remembers things',
        say: 'Keep track of what I ask. Be brief.',
      });
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      await expect(row).toHaveCount(1);
      // Its hello is the room's first screen, the question it ends in the largest words of it:
      // no conversation yet, and nothing the person wrote.
      await expect(page.locator(`${room} .ag-hello-ask`)).toHaveText('What should I start with?', {
        timeout: 30_000,
      });
      await expect(page.locator('.ab-person, .ab-agent')).toHaveCount(0);
      await idle(page);
      // Before it was handed anything, its row says its job.
      await expect(row.locator('.ag-row-preview')).toHaveText('Remembers things');
    });

    await test.step('a message goes out as the person’s bubble and the agent answers', async () => {
      await send(page, 'Hello there.');
      await expect(page.locator('.ab-person')).toHaveCount(1);
      // The conversation begins with its hello, under the app's own quiet marker.
      await expect(page.locator('.ab-marker-note')).toContainText('Keeper starts here');
      await expect(page.locator('.ab-agent').first()).toContainText('What should I start with?');
      await idle(page);
      expect(await page.locator('.ab-agent').count()).toBeGreaterThan(1);
      // The row says what it answered now, however soon that was.
      await expect(row.locator('.ag-row-preview')).not.toHaveText('Remembers things');
    });

    await test.step('a turn that failed offers Retry, which sends the same words again', async () => {
      await send(page, 'This one will fail.');
      await idle(page);
      const retry = page.locator(`${room} .th-footer-retry`);
      await expect(retry).toHaveCount(1);
      await retry.click();
      await expect(page.locator('.ab-person', { hasText: 'This one will fail.' })).toHaveCount(2);
      await idle(page);
      // Only the last turn offers it.
      await expect(retry).toHaveCount(1);
    });

    const waits = page.locator('.ag-roster-top .ag-waiting');
    await test.step('a question is counted by Needs you until it is answered', async () => {
      await send(page, 'I have a question for you.');
      const request = page.locator('.th-request');
      await expect(request).toBeVisible();
      await expect(row.first()).toHaveAttribute('data-state', 'waiting');
      await expect(waits).toHaveText('1');
      // Said once in the room: the card, no step above it, no badge in the header.
      await expect(page.locator('.ag-room .th-row-name', { hasText: 'Asking you' })).toHaveCount(0);
      await expect(page.locator('.ag-head-state')).toHaveCount(0);
      await request.getByText('Blue', { exact: true }).click();
      await request.locator('.th-request-actions button').first().click();
      await idle(page);
      await expect(waits).toHaveText('0');
    });

    await test.step('a fact it remembers is said in the conversation and can be undone', async () => {
      await send(page, 'call complot-memory.remember {"text":"The deploy word is kiwi."}');
      await idle(page);
      const undo = page.locator('[data-action="undo-remember"]');
      await expect(undo).toBeVisible();
      await panelTab(page, 'details');
      // The head does not change when the panel opens: its model stays where it was.
      await expect(page.locator('.ag-head .composer-model')).toHaveCount(1);
      await section(page, 'memory');
      const facts = page.locator('[data-section="memory"] .ag-fact');
      await expect(facts).toHaveCount(1);
      await expect(facts.first()).toContainText('The deploy word is kiwi.');
      await undo.click();
      await expect(undo).toHaveCount(0);
      await expect(facts).toHaveCount(0);
    });

    await test.step('a routine is created and, run now, leaves its marker in the conversation', async () => {
      await section(page, 'routines');
      await addOnItsOwn(page, 'time');
      const form = page.locator('.ag-routine-form');
      await form.locator('input').first().fill('Morning summary');
      await form.locator('textarea').fill('Say what is open today in one line.');
      await form.locator('[data-action="save-routine"]').click();
      const routine = page.locator('.ag-routine');
      await expect(routine).toHaveCount(1);
      await expect(routine).toContainText('Every day at');
      await routine.getByRole('button', { name: 'More for Morning summary' }).click();
      await page.getByRole('menuitem', { name: 'Run now' }).click();
      await expect(page.locator('.ab-marker-chip')).toContainText('Morning summary');
      await idle(page);
    });

    await test.step('letting it browse without asking is confirmed first', async () => {
      await section(page, 'permission');
      await page.locator('[data-mode="free"]').click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toContainText('Keeper');
      await confirm.getByRole('button').last().click();
      await expect(confirm).toHaveCount(0);
      await expect(page.locator('[data-mode="free"]')).toBeChecked();
    });

    await test.step('with its browser off, its details hold no browser settings', async () => {
      const computer = page.locator('[data-section="computer"]');
      const browser = page
        .locator('[data-section="tools"]')
        .getByRole('switch', { name: 'Browser' });
      await section(page, 'tools');
      await browser.click();
      await expect(browser).not.toBeChecked();
      await expect(computer).toHaveCount(0);
      await browser.click();
      await expect(browser).toBeChecked();
      await expect(computer).toHaveCount(1);
      await expect(page.locator('[data-mode="free"]')).toBeChecked();
    });

    await test.step('a folder chosen from its details becomes a project it may use', async () => {
      // The system's folder dialog answers with this folder: the real button, bridge and main path run.
      const folder = join(box, 'site');
      mkdirSync(folder, { recursive: true });
      await app?.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [path],
        })) as typeof dialog.showOpenDialog;
      }, folder);
      await section(page, 'tools');
      await page.locator('[data-action="add-folder"]').click();
      await page.getByRole('menuitem', { name: 'Choose a folder' }).click();
      const granted = page.locator('[data-section="tools"] [data-folder]');
      await expect(granted).toHaveCount(1);
      await expect(granted.locator('.ag-folder-name')).toHaveText('site');
    });

    await test.step('the Browser tab shows the page its browser opened, as a card', async () => {
      await panelTab(page, 'browser');
      await send(page, `call complot-browser.navigate {"url":"${site?.origin}/forms.html"}`);
      await idle(page);
      const card = page.locator('.ag-card');
      await expect(card).toHaveCount(1);
      await expect(card.locator('.ag-card-title')).toHaveText('Forms');
      // One page: one line under its picture, its title alone (no count of other pages).
      await expect(card.locator('.ag-card-more')).toHaveCount(0);
      // A card opens the page large, in place of the conversation.
      await card.click();
      await expect(page.locator('.ag-cs-address')).toContainText('/forms.html');
    });

    await test.step('while the person holds the page, the last words stay clear of the line', async () => {
      // "Waiting while you hold the page" floats over the end of the thread and makes what floats
      // there taller: the thread follows its end at once, so the last words never go under it.
      const hold = page.locator('.ag-cs-pill [data-action="take-over"]').first();
      await expect(hold).toBeVisible();
      await hold.click();
      await expect(page.locator('.ag-cs-pill[data-held]')).toHaveCount(1);
      // Back to the conversation with the page still in hand: the line says it waits.
      await page.locator('[data-action="back-to-chat"]').click();
      await expect(page.locator('.ag-cs')).toHaveCount(0);
      const frames = await page.evaluate(
        (scope) =>
          new Promise<number[]>((resolve) => {
            const gaps: number[] = [];
            const start = performance.now();
            const look = (): void => {
              const line = document.querySelector(`${scope} .ag-activity`)?.closest('.th-furn');
              const last = [...document.querySelectorAll(`${scope} .th-scroll .ab-bubble`)].at(-1);
              if (line != null && last !== undefined) {
                const top = line.getBoundingClientRect().top;
                gaps.push(Math.round(top - last.getBoundingClientRect().bottom));
              }
              if (gaps.length < 40 && performance.now() - start < 4000) requestAnimationFrame(look);
              else resolve(gaps);
            };
            requestAnimationFrame(look);
          }),
        room,
      );
      expect(frames.length, 'the line shows').toBeGreaterThan(10);
      // The frame the line first shows in is measured before the stage has said its new height.
      expect(
        frames.slice(1).every((gap) => gap >= 0),
        `${frames}`,
      ).toBe(true);
      // Its card says who has it; opened again, it is still in the person's hands.
      await expect(page.locator('.ag-card[data-state="held"]')).toHaveCount(1);
      await page.locator('.ag-card').click();
      await page.locator('[data-action="hand-back"]').click();
      await expect(page.locator('.ag-cs-pill[data-held]')).toHaveCount(0);
      // Handed back, the page stays open large; "Back to chat" finds the cards as they were.
      await page.locator('[data-action="back-to-chat"]').click();
      await expect(page.locator('.ag-card')).toHaveCount(1);
    });

    await test.step('it asks the person to take the page, and gets it back', async () => {
      await send(page, 'call complot-browser.ask_person {"reason":"Please sign in to this page."}');
      // Nothing jumps large by itself: the request stands above the field, and its page's card
      // is marked.
      const card = page.locator('.ag-takeover');
      await expect(card).toContainText('Please sign in to this page.');
      await expect(page.locator('.ag-cs')).toHaveCount(0);
      await expect(page.locator('.ag-card[data-state="asks"]')).toHaveCount(1);
      // The site and its one sentence: the page is one press away, never pictured here.
      await expect(card.locator('.ag-takeover-icon')).toHaveCount(1);
      await expect(card.locator('.ag-takeover-site')).toHaveText('127.0.0.1');
      // One act, drawn once: the step still asking is not drawn above what stands for it.
      const asking = page.locator('.ag-room .th-row-name', { hasText: 'Asking you' });
      await expect(asking).toHaveCount(0);
      await expect(row.first()).toHaveAttribute('data-state', 'waiting');
      // With the Browser tab closed it stands there too, and taking over opens the page large.
      await panelTab(page, 'browser');
      await expect(card).toContainText('Please sign in to this page.');
      await expect(asking).toHaveCount(0);
      await card.locator('[data-action="take-over"]').click();
      await expect(page.locator('.ag-cs-pill[data-held]')).toHaveCount(1);
      // The page shows a password field, so the hold is a sign-in: the pill says what to do
      // there with one button, Hand back; the agent's row says who has the page.
      await expect(page.locator('.ag-cs-pill[data-sign-in]')).toContainText(
        'Sign in on this page, then hand it back',
      );
      await expect(page.locator('.ag-cs-pill button')).toHaveCount(1);
      await expect(row.first()).toContainText('You are in control');
      // One state: the pill says who has the page; no badge says otherwise, nothing offers Stop.
      await expect(page.locator('.ag-cs-head .ag-head-state')).toHaveCount(0);
      await expect(page.locator('.ag-cs [data-control="stop"]')).toHaveCount(0);
      // A site with no listing: handed back, the person is asked once whether they signed in.
      await page.locator('[data-action="hand-back"]').click();
      await expect(page.locator('.ag-cs-pill')).toContainText('Signed in to 127.0.0.1?');
      await page.locator('[data-action="signed-in-no"]').click();
      await expect(page.locator('.ag-cs-pill[data-held]')).toHaveCount(0);
      await page.locator('[data-action="back-to-chat"]').click();
      await panelTab(page, 'browser');
      await expect(page.locator('.ag-card')).toHaveCount(1);
      await idle(page);
      // What it did is the conversation's steps: nothing under the cards repeats them.
      await expect(page.locator('.ag-card')).toHaveCount(1);
      await expect(page.locator('.ag-browser .ui-collapse-trigger')).toHaveCount(0);
    });

    await test.step('a paused agent says so, with Resume, and takes messages again after', async () => {
      await page.locator('[data-control="agent-menu"]').click();
      await page.getByRole('menuitem', { name: 'Pause', exact: true }).click();
      await expect(row.first()).toHaveAttribute('data-state', 'paused');
      const paused = page.locator(`${room} .ag-paused`);
      await expect(paused).toBeVisible();
      await paused.locator('[data-action="resume"]').click();
      await expect(paused).toHaveCount(0);
      await send(page, 'Hello again.');
      await idle(page);
    });

    expect(errors).toEqual([]);
  } finally {
    // An agent may still be at work: leave without the "agents are working" question. Nothing is
    // deleted before its host is gone too.
    const host = app === undefined ? undefined : await hostPid(app).catch(() => undefined);
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    if (host !== undefined) {
      await expect
        .poll(
          () => {
            try {
              process.kill(host, 0);
              return true;
            } catch {
              return false;
            }
          },
          { timeout: 30_000 },
        )
        .toBe(false);
    }
    await site?.close();
    removeDir(work);
    removeDir(box);
  }
});
