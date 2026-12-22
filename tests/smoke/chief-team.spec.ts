import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { panelTab } from '../../scripts/lib/agent-moves.ts';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { engineWordsIn } from '../../src/host/agents/framing.ts';

/**
 * The chief of staff leading its team in the real built app, with the demo
 * tool: it creates an agent itself and hands it work in the same turn; the
 * task is one card that follows the work to its answer; a follow-up goes on
 * in the same conversation, on the same card; a question the agent asks is
 * said by the card, with the one action that opens it, and the chief answers
 * it for the person; an approval stays the person's, and passing it on is not
 * a failure. What the card shows is not said again: no news line, no unread
 * dot or toast on the agent for the chief's work. The chief's wakes are shortened for the run
 * (`COMPLOT_TEST_CHIEF_WAITS`). Every wait is for something the screen shows.
 */

const room = '.ag-room';
const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

/** What the person reads of the team's work in the conversation shown, run through the guard. */
async function engineWordsOnScreen(page: Page): Promise<string[]> {
  const texts = await page
    .locator(
      [
        '.ab-agent',
        '.ab-person:has(.ab-caption)',
        '.ab-marker',
        '.ag-row[data-agent]',
        '.ch-task',
        '[data-news]',
        '.ch-made',
        '.th-row',
        '.ui-toast-text',
      ].join(', '),
    )
    .allInnerTexts();
  // A task this test hands out carries the demo tool's scripted call: the test's own words,
  // shown as the task's text, not the app's.
  const scripted = /call complot-[a-z-]+\.[a-z_]+ \{.*\}/g;
  return texts.flatMap((text) =>
    engineWordsIn(text.replace(scripted, '')).map((found) => `${found} in "${text}"`),
  );
}

test('the chief creates an agent, hands it a task, follows the work and follows it up', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'chief-team-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
      env: { COMPLOT_TEST_CHIEF_WAITS: '2500,300' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const chiefHead = page.locator('.ag-head-name .ch-mark');
    const openChief = async (): Promise<void> => {
      await page.locator('.ch-tile-hit').click();
      await expect(chiefHead).toBeVisible();
      await idle(page);
    };

    await test.step('the chief is made, and its details say how it gets new agents', async () => {
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await expect(page.locator('.ch-tile[data-chief]')).toHaveCount(1);
      await idle(page);
      await panelTab(page, 'details');
      const team = page.locator('[data-section="team"]');
      await expect(team).toContainText('New agents');
      await expect(team.getByRole('radio', { name: 'Creates them itself' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(team.getByRole('radio', { name: 'Asks first' })).toHaveCount(1);
      await panelTab(page, 'details');
    });

    const card = page.locator(`${room} [data-delegation][data-side="from"]`);

    await test.step('it creates an agent and hands it work in the same turn', async () => {
      await send(
        page,
        [
          call('complot-agents.create_agent', {
            name: 'Scout',
            role: 'Finds facts on the web',
            instructions: 'Find facts and say where each came from. Be brief.',
          }),
          call('complot-agents.assign', {
            agent: 'Scout',
            task: 'slow Find the opening hours of the stand-in museum',
          }),
        ].join('\n'),
      );
      const made = page.locator(`${room} [data-made]`);
      await expect(made).toHaveCount(1, { timeout: 60_000 });
      await expect(made).toContainText('Scout');
      // The role the chief wrote is cut to four words at most, between words, never on one
      // that leads on: "Finds facts on the web" is kept as "Finds facts".
      await expect(made.locator('.ch-card-line')).toHaveText('Finds facts');
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(1);
      // One card follows the task: the agent at work, and the roster says for whom.
      await expect(card).toHaveCount(1);
      await expect(card).toHaveAttribute('data-state', 'working', { timeout: 30_000 });
      await expect(card.locator('.ch-task-line')).toHaveText(
        'slow Find the opening hours of the stand-in museum',
      );
      await expect(page.locator('.ag-row[data-agent]', { hasText: 'Scout' })).toContainText(
        'Working for Vera',
      );
      // The answer arrives in the card; no bubble says it again.
      await expect(card).toHaveAttribute('data-state', /^(answered|done)$/, { timeout: 90_000 });
      await expect(card.locator('.ch-task-answer')).toContainText('Line 1 of a long answer');
      // A control in the answer does its own thing: the card is not opened by it.
      await card.locator('[data-action="show-all"]').click();
      await expect(card.locator('[data-action="show-less"]')).toBeVisible();
      await expect(chiefHead).toBeVisible();
      await card.locator('[data-action="show-less"]').click();
      await idle(page);
      await expect(page.locator(`${room} .ab-peer`)).toHaveCount(0);
      await expect(page.locator('.ag-row[data-agent]', { hasText: 'Scout' })).not.toContainText(
        'Working for',
      );
      expect(await engineWordsOnScreen(page)).toEqual([]);
    });

    await test.step('a follow-up goes on in the same conversation, on the same card', async () => {
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: 'One more detail: the day it closes',
          follow_up: true,
        }),
      );
      await expect(card.locator('.ch-task-more')).toHaveCount(1, { timeout: 60_000 });
      await expect(card.locator('.ch-task-more')).toContainText(
        'One more detail: the day it closes',
      );
      await expect(card).toHaveCount(1);
      await expect(card).toHaveAttribute('data-state', /^(answered|done)$/, { timeout: 90_000 });
      await idle(page);
      expect(await engineWordsOnScreen(page)).toEqual([]);
      // The chief read the answers: the agent is not left unread for work the chief handed out.
      await expect(
        page
          .locator('.ag-row[data-agent]', { hasText: 'Scout' })
          .locator('.ui-state[data-state="unread"]'),
      ).toHaveCount(0);
      // A click opens the agent's conversation at that work: both from the chief, one
      // conversation, each said once by its marker over the task itself.
      await card.locator('.ch-task-hit').click();
      await expect(page.locator('.ag-head-name')).toContainText('Scout');
      const taken = page.locator(`${room} [data-delegation][data-side="to"]`);
      await expect(taken).toHaveCount(2);
      await expect(taken.first()).toContainText('Task from Vera');
      await expect(taken.nth(1)).toContainText('Follow-up from Vera');
      await expect(page.locator(`${room} .ab-peer`, { hasText: 'One more detail' })).toHaveCount(1);
      expect(await engineWordsOnScreen(page)).toEqual([]);
      await openChief();
    });

    await test.step('a question the agent asks is said by its card, and the chief answers it for the person', async () => {
      const last = page.locator(`${room} .th-col .ab-row`).last();
      await send(
        page,
        call('complot-agents.assign', {
          agent: 'Scout',
          task: `Pick the tone of the note\n${call('complot-person.ask', {
            question: 'Which tone should the note take?',
            options: ['Warm', 'Plain'],
          })}`,
        }),
      );
      // The newest card, then held by its task: a long conversation draws only what is near the
      // view, so a count from the top is not stable.
      await expect(card.last()).toHaveAttribute('data-state', 'waiting', { timeout: 60_000 });
      const task = await card.last().getAttribute('data-delegation');
      const asked = page.locator(`${room} [data-delegation="${task}"][data-side="from"]`);
      // The card holds the whole task, clamped: its first line is what was asked.
      await expect(asked.locator('.ch-task-line')).toContainText('Pick the tone of the note');
      await expect(asked.locator('.ch-task-state')).toHaveText('Waits for your answer');
      await expect(asked.locator('.ch-task-now')).toHaveText('Which tone should the note take?');
      // The card carries the one action; the roster counts it, and the agent's row, which stays
      // where it was, has its chip.
      await expect(asked.locator('[data-action="answer-task"]')).toHaveText('Answer');
      await expect(page.locator('.ag-roster-top .ag-waiting')).toHaveText('1');
      await expect(
        page.locator('.ag-row[data-agent]', { hasText: 'Scout' }).locator('.ag-verb'),
      ).toHaveText('Answer');
      // The chief was woken (the demo tool's answer ends its conversation), but no line under
      // the card says it again.
      await expect(last).toContainText('Here is a short answer', { timeout: 30_000 });
      await idle(page);
      const news = page.locator(`${room} [data-news]`);
      await expect(news).toHaveCount(0);
      await send(page, call('complot-agents.answer_question', { agent: 'Scout', answer: 'Warm' }));
      await expect(asked).toHaveAttribute('data-state', /^(answered|done)$/, { timeout: 90_000 });
      await idle(page);
      expect(await engineWordsOnScreen(page)).toEqual([]);
      await asked.locator('.ch-task-hit').click();
      await expect(page.locator('.ag-head-name')).toContainText('Scout');
      // One row for the answered question: who answered, what, and the answer.
      const settled = page.locator(`${room} .th-row`, { hasText: 'Answered by Vera' });
      await expect(settled).toHaveCount(1);
      await expect(settled).toContainText('Which tone should the note take?');
      await expect(settled).toContainText('Warm');
      expect(await engineWordsOnScreen(page)).toEqual([]);
      await openChief();
      await expect(news).toHaveCount(0);
    });

    await test.step('an approval stays the person’s: the chief passes it on, and that is no failure', async () => {
      await send(page, call('complot-agents.assign', { agent: 'Scout', task: 'approve' }));
      // The newest card, then held by its task: a long conversation draws only what is near the
      // view, so a count from the top is not stable once the person scrolls or comes back.
      await expect(card.last()).toHaveAttribute('data-state', 'waiting', { timeout: 60_000 });
      const task = await card.last().getAttribute('data-delegation');
      const asks = page.locator(`${room} [data-delegation="${task}"][data-side="from"]`);
      await idle(page);
      await send(page, call('complot-agents.answer_question', { agent: 'Scout', answer: 'Yes' }));
      await idle(page);
      await expect(asks).toHaveAttribute('data-state', 'waiting');
      await expect(asks.locator('.ch-task-state')).toHaveText('Waits for your review');
      await expect(asks.locator('[data-action="answer-task"]')).toHaveText('Review');
      await expect(page.locator(`${room} [data-news]`)).toHaveCount(0);
      // Review opens the ask where it is answered: the agent's own conversation.
      await asks.locator('[data-action="answer-task"]').click();
      await expect(page.locator('.ag-head-name')).toContainText('Scout');
      const request = page.locator(`${room} .th-request`);
      await expect(request).toBeVisible();
      await request.locator('.th-request-actions button').first().click();
      await idle(page);
      await openChief();
      await expect(asks).not.toHaveAttribute('data-state', 'waiting', { timeout: 60_000 });
      expect(await engineWordsOnScreen(page)).toEqual([]);
    });

    await test.step('removing an agent that worked asks first', async () => {
      const made = page.locator(`${room} [data-made]`);
      // The card is at the top of a long conversation: only rows near the view are drawn.
      const scroller = page.locator(`${room} .th-scroll`);
      await expect
        .poll(
          async () => {
            await scroller.evaluate((view) => view.scrollTo({ top: 0 }));
            return made.count();
          },
          { timeout: 15_000 },
        )
        .toBe(1);
      await made.locator('[data-action="remove-made"]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(1);
    });

    expect(errors).toEqual([]);
  } finally {
    // The app closes before its folder goes. A step that failed can leave an agent at work, and
    // quitting then asks first: past 20 s the app this test started is stopped, so the failure
    // is reported instead of a teardown timeout.
    if (app !== undefined) {
      const started = app;
      const late = await Promise.race([
        started.close().then(
          () => false,
          () => false,
        ),
        new Promise<boolean>((done) => setTimeout(() => done(true), 20_000)),
      ]);
      if (late) started.process().kill();
    }
    removeDir(work);
  }
});
