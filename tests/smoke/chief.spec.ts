import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { fillAgent } from '../../scripts/lib/agent-moves.ts';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { engineWordsIn } from '../../src/host/agents/framing.ts';

/**
 * The chief of staff in the real built app, with the demo tool: the first run
 * leads with it, it is made from the dialog and stands in the title bar of
 * both sections, hands a task to a specialist (an event on both sides that
 * opens the other), offers an agent the person accepts, and answers in a room
 * where a mention wakes the member it names. Every wait is for something the
 * interface shows.
 */

const room = '.ag-room';

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

/** The conversation shown is neither working nor waiting. */
async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

/**
 * Everything a person reads of what the agents said, on the screen now: the
 * agents' bubbles and captions, the person's words the app drew from a
 * message's origin (an answer, a room message), the events across a
 * conversation, a room's messages, the roster's preview lines, the chief's
 * tile, toasts. What the person typed is theirs (here, the demo tool's script).
 */
async function wordsOnScreen(page: Page): Promise<string[]> {
  return page
    .locator(
      [
        '.ab-agent',
        '.ab-person:has(.ab-caption)',
        '.ab-marker',
        '.rm-said',
        '.rm-notice',
        '.ag-row[data-agent]',
        '.ch-tile',
        '.ch-task',
        '[data-news]',
        '.ch-made',
        '.ui-toast-text',
      ].join(', '),
    )
    .allInnerTexts();
}

/**
 * How wide a bubble is drawn, and how wide its words ask it to be (up to a share of the
 * column every bubble is allowed). A bubble under a label, or under its author's name, must
 * get what it asks: a limit written as a share of a box that is itself as wide as the words
 * draws a short sentence on two lines.
 */
async function widthOf(bubble: Locator): Promise<{ drawn: number; asked: number }> {
  return bubble.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.style.position = 'absolute';
    copy.style.visibility = 'hidden';
    copy.style.maxWidth = 'none';
    copy.style.width = 'max-content';
    element.parentElement?.append(copy);
    const natural = copy.getBoundingClientRect().width;
    copy.remove();
    const row = element.closest('.ab-agent');
    const column = row?.parentElement?.getBoundingClientRect().width ?? 0;
    return {
      drawn: element.getBoundingClientRect().width,
      asked: Math.min(natural, column * 0.6, 600),
    };
  });
}

/** What in those words was written for a model, or names the engine's insides. */
async function engineWordsOnScreen(page: Page): Promise<string[]> {
  return (await wordsOnScreen(page)).flatMap((text) =>
    engineWordsIn(text).map((found) => `${found} in "${text.slice(0, 120)}"`),
  );
}

test('a chief of staff is made, hands a task over, offers an agent and answers in a room', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'chief-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      // It offers an agent the person accepts: the chief asks first.
      settings: { 'workspace.section': 'agents', 'agents.chiefCreates': 'ask' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const presence = page.locator('.shell-titlebar [data-presence]');
    const tile = page.locator('.ch-tile[data-chief]');

    await test.step('the first run leads with the chief, and nobody leads until one is made', async () => {
      await expect(page.locator('[data-meet]')).toContainText('Meet your chief of staff');
      await expect(page.locator('.ag-starts[data-ready] .ag-start')).toHaveCount(3);
      await expect(presence).toHaveCount(0);
      await expect(tile).toHaveCount(0);
    });

    await test.step('the chief is made from the dialog and takes the top of the roster', async () => {
      await page.locator('[data-action="create-chief"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await expect(form.getByLabel('Name')).toHaveValue('Vera');
      // The app's template writes its role and instructions: the dialog does not ask for them.
      await expect(form.getByLabel('Role')).toHaveCount(0);
      await form.locator('[data-action="create"]').click();
      await expect(tile).toHaveCount(1);
      await expect(tile).toContainText('Chief of staff');
      await expect(page.locator('.ag-head-name .ch-mark')).toHaveCount(1);
      await expect(page.locator(`${room} [data-placeholder]`)).toHaveAttribute(
        'data-placeholder',
        'Hand anything to Vera',
      );
      await idle(page);
      // It is not a row among the others.
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(0);
    });

    await test.step('its character stands in the title bar of both sections and opens its conversation', async () => {
      await expect(presence).toHaveCount(1);
      await page.getByRole('tab', { name: 'Code' }).click();
      await expect(page.locator('#section-code:not([hidden])')).toBeAttached();
      await expect(presence).toHaveCount(1);
      await presence.click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
    });

    await test.step('a specialist joins below it', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await fillAgent(form, {
        name: 'Research',
        role: 'Finds and checks sources',
        say: 'Find sources. Be brief.',
      });
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      await idle(page);
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(1);
    });

    await test.step('the chief hands a task over: its card on one side, an event on the other, each opening the other', async () => {
      await page.locator('.ch-tile-hit').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      await send(
        page,
        call('complot-agents.assign', { agent: 'Research', task: 'Find the sources' }),
      );
      // The chief's side is one card that follows the task to its answer.
      const sent = page.locator(`${room} [data-delegation][data-side="from"]`);
      await expect(sent).toHaveAttribute('data-state', /^(answered|done)$/, { timeout: 90_000 });
      await expect(sent).toContainText('Research');
      await expect(sent).toContainText('Find the sources');
      await idle(page);
      // Handing the task on adds no sentence: the card names the agent and the task. The chief
      // speaks again when the answer is back (the demo tool's answer), in a bubble of its own.
      await expect(page.locator(`${room} .ab-agent .ab-bubble`).first()).toBeVisible();
      await expect(page.locator(`${room} .ab-bubble`, { hasText: 'I asked Research' })).toHaveCount(
        0,
      );
      // The answer is in the card, said once: no bubble says it again beside it.
      await expect(sent.locator('.ch-task-answer')).not.toBeEmpty();
      await expect(
        page.locator(`${room} .ab-peer .ab-caption`, { hasText: 'Answer from Research' }),
      ).toHaveCount(0);
      // The guard reads the very places the engine's sentences used to reach.
      const read = (await wordsOnScreen(page)).join(' | ');
      expect(read).toContain('Here is a short answer');
      expect(await engineWordsOnScreen(page)).toEqual([]);
      // A task handed over is drawn once, as its event: no step row above it.
      await expect(page.locator(`${room} .th-col`)).not.toContainText('Handed a task to');
      // Pressed where its words are, as a person does, and by the card's own button.
      const words = await sent.locator('.ch-task-answer .th-prose > *').first().boundingBox();
      if (words === null) throw new Error('the answer is not drawn');
      await page.mouse.click(words.x + 12, words.y + words.height / 2);
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      await page.locator('.ch-tile-hit').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      await sent.locator('.ch-task-hit').click();
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      // On the agent's side the task is said once: its marker over the task as the message.
      const taken = page.locator(`${room} [data-delegation][data-side="to"]`);
      await expect(taken).toContainText('Task from Vera');
      expect(await engineWordsOnScreen(page)).toEqual([]);
      await taken.locator('.ab-marker-chip').click();
      await taken.locator('.ab-said-more').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
    });

    await test.step('a message to a specialist reads, on its side, as what the chief said and nothing around it', async () => {
      const said = 'Check the second source before noon';
      await send(page, call('complot-agents.send_message', { to: 'Research', text: said }));
      await idle(page);
      // On the chief's side the message is its own card, never a step folded among the others.
      const note = page.locator(`${room} [data-message][data-side="from"]`);
      await expect(note).toHaveCount(1);
      await expect(note).toContainText('Message to Research');
      await expect(note).toContainText(said);
      await expect(note).toHaveAttribute('data-state', 'replied');
      await expect(note).toContainText('Research replied');
      await expect(
        page.locator(`${room} .th-row-name`, { hasText: 'Sent a message to' }),
      ).toHaveCount(0);
      // Every step opened, as a person would: words only, never the app's plumbing.
      for (let round = 0; round < 12; round++) {
        const closed = page.locator(`${room} .th-item button[aria-expanded="false"]`);
        if ((await closed.count()) === 0) break;
        await closed.first().click();
      }
      // What the person typed is theirs (here, the demo tool's script): everything else is read.
      const opened = await page.locator(room).evaluate((element) => {
        const copy = element.cloneNode(true) as HTMLElement;
        for (const mine of copy.querySelectorAll('.ab-person')) mine.remove();
        document.body.append(copy);
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
        const text = copy.innerText;
        copy.remove();
        return text;
      });
      expect(opened).not.toContain('mcp__');
      expect(opened).not.toMatch(/complot-[a-z]/);
      expect(opened).not.toContain('{"');
      // The step that said what it sent was the hand-off, now drawn once as its event (above).
      await page.locator('.ag-row[data-agent]', { hasText: 'Research' }).first().click();
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      await idle(page);
      const peer = page.locator(`${room} .ab-peer`, { hasText: said });
      await expect(peer).toHaveCount(1);
      await expect(peer.locator('.ab-caption')).toHaveText('From Vera');
      await expect(peer.locator('.ab-bubble')).toHaveText(said);
      // Under its label the bubble is as wide as its words, not a share of them.
      const labelled = await widthOf(peer.locator('.ab-bubble'));
      expect(labelled.asked).toBeGreaterThan(100);
      expect(labelled.drawn).toBeGreaterThanOrEqual(labelled.asked - 1);
      expect(await engineWordsOnScreen(page)).toEqual([]);
      await page.locator('.ch-tile-hit').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      await idle(page);
    });

    await test.step('it offers an agent as a card, and accepting makes it', async () => {
      await send(
        page,
        call('complot-agents.propose_agent', {
          name: 'Editor',
          role: 'Tightens every draft',
          instructions: 'Edit for clarity.',
        }),
      );
      const card = page.locator(`${room} [data-proposal][data-kind="agent"]`);
      await expect(card).toHaveAttribute('data-state', 'open', { timeout: 60_000 });
      await idle(page);
      // An open offer waits for the person: the row Needs you says how many things do, and no
      // other place says the number again. The title bar's mark is for when the Agents section
      // is not on screen: here it is.
      await expect(page.locator('.ag-roster-top .ag-waiting')).toHaveText('1');
      // The tile says that something waits, not how many; what came of the day ends its line.
      await expect(tile.locator('[data-team]')).toHaveText(/^Waits for you ·\s1 done today$/);
      await expect(tile.locator('[data-action="attention"]')).toHaveCount(0);
      await expect(presence).not.toHaveAttribute('data-needs', '');
      await card.locator('[data-action="accept"]').click();
      await expect(card).toHaveAttribute('data-state', 'accepted');
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(2);
      await expect(page.locator('.ag-roster')).toContainText('Editor');
      // Nothing waits and nobody works: the day says it alone.
      await expect(tile.locator('[data-team]')).toHaveText('1 done today');
    });

    await test.step('a room: the host answers, and a mention wakes the member it names', async () => {
      await page.locator('[data-action="new-room"]').click();
      const form = page.locator('[data-form="room"]');
      await form.getByLabel('Name').fill('Launch');
      await form.locator('[data-action="save-room"]').click();
      const view = page.locator('.rm-room');
      await expect(view).toHaveCount(1);
      await expect(page.locator('.rm-row[data-room]')).toContainText('Launch');
      const post = async (text: string): Promise<void> => {
        await view.locator('.composer-editor').click();
        await page.keyboard.insertText(text);
        await page.keyboard.press('Enter');
      };
      await post('Where does the note stand?');
      // Written normally, the host decides who answers: the chief does.
      const said = view.locator('.rm-said[data-message]');
      await expect(said).toHaveCount(1, { timeout: 90_000 });
      await expect(said.first().locator('.rm-author')).toContainText('Vera');
      await expect(view).not.toHaveAttribute('data-busy', /.*/, { timeout: 90_000 });
      await post('@Research one line on the sources');
      await expect(view.locator('.rm-mention')).toContainText('@Research');
      await expect(said).toHaveCount(2, { timeout: 90_000 });
      await expect(said.nth(1).locator('.rm-author')).toContainText('Research');
      // Under its author's name too.
      for (const index of [0, 1]) {
        const named = await widthOf(said.nth(index).locator('.ab-bubble'));
        expect(named.asked).toBeGreaterThan(40);
        expect(named.drawn).toBeGreaterThanOrEqual(named.asked - 1);
      }
      expect(await engineWordsOnScreen(page)).toEqual([]);
    });

    await test.step("a member's request is said in the room, and settles once it is answered", async () => {
      const view = page.locator('.rm-room');
      await expect(view).not.toHaveAttribute('data-busy', /.*/, { timeout: 90_000 });
      await view.locator('.composer-editor').click();
      await page.keyboard.insertText('@Research approve');
      await page.keyboard.press('Enter');
      const asks = view.locator('.rm-notice[data-notice="request"]');
      await expect(asks).toHaveCount(1, { timeout: 90_000 });
      await expect(asks).not.toHaveAttribute('data-settled', /.*/);
      await asks.locator('[data-action="open-own"]').click();
      const request = page.locator(`${room} .th-request`);
      await expect(request).toBeVisible();
      await request.locator('.th-request-actions button').first().click();
      await idle(page);
      await page.locator('.rm-row[data-room]').click();
      await expect(asks).toHaveAttribute('data-settled', '');
      await expect(asks).toContainText('Research no longer needs you');
      await expect(asks.locator('[data-action="open-own"]')).toHaveCount(0);
    });

    await test.step('nothing written for a model reached a bubble, a preview, a toast or a notification', async () => {
      // Every conversation of every agent, each as the person would open it.
      for (const row of await page.locator('.ag-row[data-agent]').all()) {
        await row.click();
        await idle(page);
        expect(await engineWordsOnScreen(page)).toEqual([]);
      }
      await page.locator('.ch-tile-hit').click();
      await idle(page);
      expect(await engineWordsOnScreen(page)).toEqual([]);
      const shown = await app?.evaluate(
        () =>
          (globalThis as { __complotNotify?: { shown: { title: string; body: string }[] } })
            .__complotNotify?.shown ?? [],
      );
      for (const notice of shown ?? []) {
        expect(engineWordsIn(`${notice.title} | ${notice.body}`)).toEqual([]);
      }
    });

    expect(errors).toEqual([]);
  } finally {
    // An agent may still be at work: leave without the "agents are working" question.
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    removeDir(work);
  }
});
