import { describe, expect, it } from 'vitest';
import { NO_CREDENTIALS } from '../../../../shared/browser';
import type { Item, ToolCall } from '../../../../shared/sessions';
import { mergeItemOps } from '../../thread/item-ops';
import { createLiveTexts, type LiveTextStore } from '../../thread/live';
import { buildRows, type WorkNode } from '../../thread/model';
import { ownCall, refusedCredential } from '../tool-words';
import { briefingReason } from './briefing-reason';
import { readingCases } from './fixtures';
import {
  ASIDE_MAX,
  actOf,
  browsesUnmarked,
  entryMs,
  foldOf,
  foldQuietRuns,
  isAside,
  isQuiet,
  keepsReading,
  NOTIFIED,
  notifyOf,
  phrasesOf,
  REFUSED,
  routineRetryOf,
  shapeSteps,
  sitesAlong,
  thoughtLine,
  withAsides,
  withOwnLines,
  withoutActTwice,
} from './fold';
import { readingStrings } from './strings';
import { appGroupLabels, appStep, appStepOf, liveWords, summaryWords } from './words';

const SITE = 'bets.example.test';
const T0 = Date.UTC(2026, 11, 10, 13, 0);
let seq = 0;

const base = (id: string, turnId: string | null, at: number) => ({
  id,
  seq: ++seq,
  turnId,
  at,
});

function routineRun(
  run: number,
  turnId: string,
  options: { notify?: string; status?: 'completed' | 'failed'; ended?: boolean } = {},
): Item[] {
  const at = T0 + run * 5 * 60_000;
  const items: Item[] = [
    {
      ...base(`u${run}`, turnId, at),
      kind: 'user',
      text: 'Look at the open bets on the page and tell me only when something changed.',
      attachments: [],
      origin: { kind: 'routine', routineId: 'r1', name: 'Bet check' },
    },
    {
      ...base(`th${run}`, turnId, at + 100),
      kind: 'reasoning',
      text: '',
      streaming: false,
      durationMs: 1500,
    },
    tool(`nav${run}`, turnId, 'navigate', { url: `https://${SITE}/open` }, 'done', at + 200, 2100),
    tool(`read${run}`, turnId, 'read', {}, 'done', at + 2400, 1300),
  ];
  if (options.notify !== undefined) {
    items.push({
      ...base(`n${run}`, turnId, at + 4000),
      kind: 'tool',
      tool: call(
        'mcp__complot-person__notify',
        { text: options.notify },
        'done',
        at + 4000,
        100,
        'Notified.',
      ),
    });
  }
  items.push(
    {
      ...base(`t${run}`, turnId, at + 5000),
      kind: 'text',
      text: `Check ${run}: nothing new.`,
      streaming: false,
    },
    {
      ...base(`e${run}`, turnId, at + 5500),
      kind: 'turnEnd',
      summary: {
        status: options.status ?? 'completed',
        durationMs: 5500,
        model: 'Demo',
        filesChanged: 0,
        added: 0,
        removed: 0,
        error: options.status === 'failed' ? 'The page did not load' : null,
      },
    },
  );
  return items;
}

function call(
  name: string,
  input: Record<string, unknown>,
  status: ToolCall['status'],
  startedAt: number,
  ms: number,
  output: string | null = 'ok',
): ToolCall {
  return {
    name,
    category: name.includes('browser') ? 'browser' : 'other',
    title: name,
    status,
    detail: { type: 'generic', input: JSON.stringify(input), output },
    startedAt,
    endedAt: status === 'running' ? null : startedAt + ms,
    parentItemId: null,
  };
}

function tool(
  id: string,
  turnId: string,
  name: string,
  input: Record<string, unknown>,
  status: ToolCall['status'],
  at: number,
  ms: number,
): Item {
  return {
    ...base(id, turnId, at),
    kind: 'tool',
    tool: call(`mcp__complot-browser__${name}`, input, status, at, ms),
  };
}

const node = (item: Item): WorkNode => ({ item: item as WorkNode['item'], children: [] });

/** The same act on the same thing: the tool and the place it went, as the rows name them. */
const keyOf = (work: WorkNode): string | null => {
  if (work.item.kind !== 'tool') return null;
  const own = ownCall(work.item.tool.name);
  const input = work.item.tool.detail?.type === 'generic' ? work.item.tool.detail.input : '';
  return `${own?.tool ?? work.item.tool.name}|${input}`;
};

describe('quiet runs', () => {
  it('folds twelve quiet runs of one routine into one block that shows the latest', () => {
    const items = Array.from({ length: 12 }, (_, run) => routineRun(run, `turn${run}`)).flat();
    const { items: kept, folds } = foldQuietRuns(items);
    expect(folds.size).toBe(1);
    const fold = folds.get('u11');
    expect(fold?.count).toBe(12);
    expect(fold?.earlier).toHaveLength(11);
    expect(fold?.earlier[0]).toEqual({ id: 'u0', at: T0, answer: 'Check 0: nothing new.' });
    expect(fold?.since).toBe(T0);
    // Only the last run's items are left: one message, its work, its answer, its end.
    expect(kept.every((item) => item.turnId === 'turn11')).toBe(true);
    expect(buildRows(kept, { running: false }).filter((row) => row.kind === 'user')).toHaveLength(
      1,
    );
  });

  it('a run with news is never folded and breaks the block', () => {
    const items = [
      ...routineRun(0, 'a'),
      ...routineRun(1, 'b'),
      ...routineRun(2, 'c', { notify: 'The second bet settled.' }),
      ...routineRun(3, 'd'),
      ...routineRun(4, 'e'),
      ...routineRun(5, 'f'),
    ];
    const { items: kept, folds } = foldQuietRuns(items);
    expect([...folds.keys()]).toEqual(['u1', 'u5']);
    expect(folds.get('u1')?.count).toBe(2);
    expect(folds.get('u5')?.count).toBe(3);
    expect(kept.filter((item) => item.kind === 'user').map((item) => item.id)).toEqual([
      'u1',
      'u2',
      'u5',
    ]);
  });

  it('a message of the person, another routine or a failed run between runs ends the block', () => {
    const person: Item = {
      ...base('p', 'pt', T0 + 1),
      kind: 'user',
      text: 'How is it going?',
      attachments: [],
    };
    const items = [
      ...routineRun(0, 'a'),
      person,
      ...routineRun(1, 'b'),
      ...routineRun(2, 'c', { status: 'failed' }),
      ...routineRun(3, 'd'),
    ];
    expect(foldQuietRuns(items).folds.size).toBe(0);
    expect(foldQuietRuns(items).items).toBe(items);
  });

  it('a run still under way is not folded, and the block before it stays whole', () => {
    const running = routineRun(3, 'd').filter((item) => item.kind !== 'turnEnd');
    const items = [...routineRun(0, 'a'), ...routineRun(1, 'b'), ...routineRun(2, 'c'), ...running];
    const { folds } = foldQuietRuns(items);
    expect([...folds.keys()]).toEqual(['u2']);
    expect(folds.get('u2')?.count).toBe(3);
  });

  it('knows a quiet run from what its items carry, never from its words', () => {
    expect(isQuiet(routineRun(0, 'a').slice(1))).toBe(true);
    expect(isQuiet(routineRun(0, 'a', { notify: 'Something changed' }).slice(1))).toBe(false);
    const asked: Item = {
      ...base('q', 'a', T0),
      kind: 'request',
      request: {
        id: 'r',
        type: 'approval',
        title: `Open ${SITE}?`,
        detail: null,
        questions: [],
        choices: [],
        state: 'answered',
        answeredWith: 'allow',
      },
    };
    expect(isQuiet([...routineRun(0, 'a').slice(1), asked])).toBe(false);
  });

  it('stays linear with five hundred runs', () => {
    const items = Array.from({ length: 500 }, (_, run) => routineRun(run, `t${run}`)).flat();
    const started = performance.now();
    const { items: kept, folds } = foldQuietRuns(items);
    expect(performance.now() - started).toBeLessThan(200);
    expect(folds.get('u499')?.count).toBe(500);
    expect(kept.length).toBeLessThan(10);
  });
});

describe('own lines', () => {
  it('a notification becomes a line of its own after the work it was part of', () => {
    const items = routineRun(0, 'a', { notify: 'The second bet settled.' });
    const lines = withOwnLines(items);
    const notified = lines.find((item) => item.kind === 'notice');
    expect(notified?.kind === 'notice' && notified.notice.subject?.kind).toBe(NOTIFIED);
    expect(notified?.kind === 'notice' && notified.notice.text).toBe('The second bet settled.');
    // The empty thought is gone; the notification sits right before the answer.
    expect(lines.map((item) => item.kind)).toEqual([
      'user',
      'tool',
      'tool',
      'notice',
      'text',
      'turnEnd',
    ]);
    // The work stays one group: the line does not cut it in two.
    expect(buildRows(lines, { running: false }).map((row) => row.kind)).toEqual([
      'user',
      'work',
      'notice',
      'text',
      'footer',
    ]);
  });

  it('gives the browser’s glyph to its steps a tool did not mark as the browser’s', () => {
    const node = (name: string, category: ToolCall['category']): WorkNode =>
      ({
        item: { kind: 'tool', tool: { ...call(name, {}, 'done', T0, 10), category } },
        children: [],
      }) as unknown as WorkNode;
    // Recorded with a free model: its tool names the app's own calls with an underscore.
    expect(browsesUnmarked(node('complot-browser_navigate', 'other'))).toBe(true);
    expect(browsesUnmarked(node('complot-browser.navigate', 'browser'))).toBe(false);
    expect(browsesUnmarked(node('complot-memory_recall', 'other'))).toBe(false);
  });

  it('folds the words after a task card that only say the card again', () => {
    const handed = (said: string, turnId: string, task = 'Find the price of a ticket.'): Item[] => [
      {
        ...base(`u-${turnId}`, turnId, T0),
        kind: 'user',
        text: 'Find the price of a ticket.',
        attachments: [],
      },
      {
        ...base(`a-${turnId}`, turnId, T0 + 100),
        kind: 'tool',
        tool: call(
          'mcp__complot-agents__assign',
          { agent: 'Scout', task },
          'done',
          T0 + 100,
          50,
          'Handed to Scout.',
        ),
      },
      { ...base(`t-${turnId}`, turnId, T0 + 200), kind: 'text', text: said, streaming: false },
    ];
    // The card right there names Scout and the task: handing it over says nothing new.
    const again = withOwnLines(handed('I asked Scout to take this on.', 'a'));
    expect(again.some((item) => item.kind === 'text' && !isAside(item))).toBe(false);
    const es = withOwnLines(
      handed('Le encargué a Scout buscar el precio.', 'b', 'Buscar el precio de la entrada.'),
    );
    expect(es.some((item) => item.kind === 'text' && !isAside(item))).toBe(false);
    // Words that add something stand.
    const more = withOwnLines(
      handed('I asked Scout. Meanwhile I will draft the invitation myself.', 'c'),
    );
    expect(more.some((item) => item.kind === 'text' && !isAside(item))).toBe(true);
  });

  it('folds the words that only say an offer again: its card names it and has the buttons', () => {
    const offered = (
      tool: string,
      input: Record<string, unknown>,
      said: string,
      turnId: string,
    ): Item[] => [
      {
        ...base(`c-${turnId}`, turnId, T0 + 100),
        kind: 'tool',
        name: tool,
        tool: call(tool, input, 'done', T0 + 100, 50, 'Offered.'),
      } as unknown as Item,
      { ...base(`t-${turnId}`, turnId, T0 + 200), kind: 'text', text: said, streaming: false },
    ];
    const stands = (items: readonly Item[]): boolean =>
      withOwnLines(items).some((item) => item.kind === 'text' && !isAside(item));
    const routine = { name: 'Morning inbox', prompt: 'Check the inbox', schedule: {} };
    const suggest = 'mcp__complot-routines__suggest_routine';
    const propose = 'mcp__complot-agents__propose_team';
    const team = { members: [{ name: 'Planner', role: 'Breaks work into steps' }] };
    expect(stands(offered(suggest, routine, 'I suggested a routine, Morning inbox.', 'a'))).toBe(
      false,
    );
    expect(stands(offered(propose, team, 'I suggested a team for you to look at.', 'b'))).toBe(
      false,
    );
    expect(stands(offered(propose, team, 'Te propuse un equipo con Planner.', 'c'))).toBe(false);
    expect(
      stands(offered(suggest, routine, 'Before that, your calendar needs a sign-in.', 'd')),
    ).toBe(true);
  });

  it('does not say the notification twice when the last words only repeat it', () => {
    // Recorded with a free model: it notified, then answered with the same sentence.
    const said = 'Two chairs: shipped, due Monday.';
    const same = routineRun(0, 'a', { notify: said }).map((item) =>
      item.kind === 'text' ? { ...item, text: 'two chairs:  shipped, due Monday' } : item,
    );
    const lines = withOwnLines(same);
    // The words fold into the work, before the bell line: the notification is the news.
    expect(lines.map((item) => item.kind)).toEqual([
      'user',
      'tool',
      'tool',
      'reasoning',
      'notice',
      'turnEnd',
    ]);
    expect(isAside(lines[3] as Item)).toBe(true);
    // While they are being written, the words it begins with do not show for a moment.
    const writing = same.map((item) =>
      item.kind === 'text' ? { ...item, text: 'Two chairs: ship', streaming: true } : item,
    );
    expect(withOwnLines(writing).some((item) => item.kind === 'text')).toBe(false);
    // Other words stay, and so do the same words in another run.
    const other = withOwnLines(routineRun(1, 'b', { notify: said }));
    expect(other.some((item) => item.kind === 'text')).toBe(true);
    const later = routineRun(2, 'c').map((item) =>
      item.kind === 'text' ? { ...item, text: said } : item,
    );
    expect(withOwnLines([...same, ...later]).filter((item) => item.kind === 'text')).toHaveLength(
      1,
    );
  });

  it('lets last words stand after a notification only when they add to it', () => {
    const told = 'The two chairs shipped. They arrive Monday.';
    const answered = (text: string, turnId: string, run: number): readonly Item[] => {
      const items = routineRun(run, turnId, { notify: told });
      const words = items.findIndex((item) => item.kind === 'text');
      // An earlier word between two steps, so the turn has more than its last words.
      const early: Item = {
        ...base(`early${run}`, turnId, (items[1] as Item).at + 50),
        kind: 'text',
        text: 'Opening the orders.',
        streaming: false,
      };
      return [
        ...items.slice(0, 2),
        early,
        ...items.slice(2, words),
        { ...(items[words] as Item), text } as Item,
        ...items.slice(words + 1),
      ];
    };
    const rows = (items: readonly Item[]) =>
      buildRows(withAsides(withOwnLines(items), false), { running: false }).map((row) => row.kind);
    // Near the same, in other words and with "the rest is as before": said once, by the bell.
    for (const [text, run] of [
      ['The two chairs shipped and arrive Monday. The rest is as before.', 0],
      ['Las dos sillas salieron y llegan el lunes. El resto sigue igual.', 1],
      ['The chairs ship Monday; nothing else changed.', 2],
    ] as const) {
      const items =
        run === 1
          ? answered(text, 'b', run).map((item) =>
              item.kind === 'tool' && notifyOf(item.tool) !== null
                ? {
                    ...item,
                    tool: {
                      ...item.tool,
                      detail: {
                        type: 'generic' as const,
                        input: JSON.stringify({
                          text: 'Las dos sillas salieron. Llegan el lunes.',
                        }),
                        output: 'Notified.',
                      },
                    },
                  }
                : item,
            )
          : answered(text, `t${run}`, run);
      // No bubble: the early words do not become the answer either.
      expect(rows(items)).toEqual(['user', 'work', 'notice', 'footer']);
    }
    // Words that add to it stand as the answer, after the bell line.
    for (const [text, run] of [
      ['The two chairs shipped and arrive Monday. The lamp moved to the 20th.', 3],
      ['Also, the lamp was cancelled.', 4],
    ] as const) {
      expect(rows(answered(text, `t${run}`, run))).toEqual([
        'user',
        'work',
        'notice',
        'text',
        'footer',
      ]);
    }
  });

  it('says each piece of news once: the bell, the reminder, the end', () => {
    for (const language of ['en', 'es'] as const) {
      const cases = new Map(readingCases(language).map((one) => [one.id, one.items]));
      const read = (id: string) =>
        withAsides(
          withOwnLines(cases.get(id) ?? [], {
            isReminder: (routine) => routine === 'reminder-rug',
          }),
          false,
        );
      const kinds = (id: string) => buildRows(read(id), { running: false }).map((row) => row.kind);
      // A watch's news is its bell line; the bubble that says it again folds into the work.
      // A reminder that came due is its mark; the bubble that says it again is not drawn.
      expect(kinds('watch'), language).toEqual([
        'user',
        'work',
        'notice',
        'footer',
        'user',
        'footer',
      ]);
      // A routine that ended: the end says the reason; the bell that says the same is not drawn;
      // the last words name one of the orders it watched and that it stopped: said once, by
      // the end, and folded into the work.
      const ended = read('ended');
      expect(
        ended.filter((item) => item.kind === 'notice' && item.notice.subject?.kind === NOTIFIED),
        language,
      ).toEqual([]);
      expect(
        ended.filter((item) => item.kind === 'text'),
        language,
      ).toEqual([]);
      expect(
        ended.some((item) => isAside(item)),
        language,
      ).toBe(true);
      // The run that notified among quiet ones: the bell, no bubble.
      const quiet = read('quiet');
      const news = quiet.filter((item) => item.turnId === quiet.at(-1)?.turnId);
      expect(
        news.some((item) => item.kind === 'text'),
        language,
      ).toBe(false);
    }
  });

  it('names an app’s step by the app and a plain verb, in the screen’s language', () => {
    expect(appStep('mcp__app-mail__read_message', 'en')).toBe('Mail: read a message');
    expect(appStep('mcp__app-mail__list_messages', 'en')).toBe('Mail: read messages');
    expect(appStep('mcp__app-mail__read_message', 'es')).toBe('Mail: leyó un mensaje');
    // A group's line: two actions about the same things say them once.
    expect(appStep('mcp__app-mail__read_message', 'en', true)).toBe(
      appStep('mcp__app-mail__list_messages', 'en', true),
    );
    expect(appStep('app-calendar.create_event', 'es')).toBe('Calendar: creó un evento');
    // No words for it yet: the app and a neutral verb, never its id.
    expect(appStep('mcp__app-mail__sync_mailbox_now', 'en')).toBe('Mail: used');
    expect(appStep('mcp__app-mail__sync_mailbox_now', 'es')).toBe('Mail: usó');
    expect(appStep('mcp__complot-browser__navigate', 'en')).toBeNull();
  });

  it('says every step of the store connector in plain words, with its count', () => {
    const steps: [string, string, string][] = [
      ['list_orders', 'Shopify: read 3 orders', 'Shopify: leyó 3 pedidos'],
      ['get_order', 'Shopify: read an order', 'Shopify: leyó un pedido'],
      ['list_products', 'Shopify: read 3 products', 'Shopify: leyó 3 productos'],
      ['get_product', 'Shopify: read a product', 'Shopify: leyó un producto'],
      ['list_customers', 'Shopify: read 3 customers', 'Shopify: leyó 3 clientes'],
      ['list_locations', 'Shopify: read 3 locations', 'Shopify: leyó 3 ubicaciones'],
      ['list_inventory', 'Shopify: read 3 stock levels', 'Shopify: leyó 3 niveles de inventario'],
      ['update_product', 'Shopify: changed a product', 'Shopify: cambió un producto'],
      ['set_price', 'Shopify: changed a price', 'Shopify: cambió un precio'],
      ['set_stock', 'Shopify: changed stock', 'Shopify: cambió el inventario'],
      ['fulfil_order', 'Shopify: fulfilled an order', 'Shopify: preparó un pedido'],
    ];
    for (const [tool, en, es] of steps) {
      expect(appStep(`mcp__app-shopify__${tool}`, 'en', false, { count: 3 })).toBe(en);
      expect(appStep(`mcp__app-shopify__${tool}`, 'es', false, { count: 3 })).toBe(es);
    }
    expect(appStep('mcp__app-shopify__fulfil_order', 'en', false, { failed: true })).toBe(
      'Shopify: could not fulfil an order',
    );
    // The same steps as each tool names them: server and tool joined by a dot or an underscore.
    expect(appStep('app-shopify_list_orders', 'en', false, { count: 4 })).toBe(
      'Shopify: read 4 orders',
    );
    expect(appStep('app-github.list_tasks', 'en')).toBe('GitHub: read tasks');
    expect(appStep('app-github_list_tasks', 'es')).toBe('GitHub: leyó tareas');
    expect(appStep('read_file', 'en')).toBeNull();
  });

  it('says how many an app step brought back when it says: on its row and on its group’s line', () => {
    const listed = call(
      'mcp__app-gmail__list_messages',
      { folder: 'Inbox' },
      'done',
      T0,
      900,
      JSON.stringify({ messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }),
    );
    const read = call('mcp__app-gmail__read_message', { id: 'm1' }, 'done', T0, 700);
    // The catalogue's name for the app, in the screen's language.
    expect(appStepOf(listed, 'en')).toBe('Gmail: read 3 messages');
    expect(appStepOf(listed, 'es')).toBe('Gmail: leyó 3 mensajes');
    expect(appStepOf(read, 'en')).toBe('Gmail: read a message');
    const group = appGroupLabels([listed, read], 'en');
    expect(group(read)).toBe('Gmail: read 3 messages');
    expect(group(listed)).toBe('Gmail: read 3 messages');
    // A step that failed says what it could not do, with no count.
    const failed = call('mcp__app-gmail__list_messages', {}, 'failed', T0, 900);
    expect(appStepOf(failed, 'en')).toBe('Gmail: could not read messages');
    expect(appGroupLabels([read], 'en')(read)).toBe('Gmail: read messages');
  });

  it('says when a notification was not shown, from the toolset’s own answer', () => {
    const off = call(
      'complot-person.notify',
      { text: 'Hi' },
      'done',
      T0,
      10,
      'The person turned notifications off; it was not shown.',
    );
    expect(notifyOf(off)?.shown).toBe('off');
    expect(notifyOf(call('complot-person.notify', { text: 'Hi' }, 'failed', T0, 10))).toBeNull();
  });

  it('draws no step for ending a routine when its ended line says it', () => {
    const ended: Item = {
      ...base('end', 'a', T0 + 3000),
      kind: 'notice',
      notice: {
        level: 'info',
        code: 'ended',
        text: 'Parcel check ended: every parcel has arrived',
        resetsAt: null,
        subject: { kind: 'routine', id: 'r1' },
        life: { kind: 'routine', name: 'Parcel check', reason: 'every parcel has arrived' },
      },
    };
    const endCall = (status: ToolCall['status']): Item => ({
      ...base('call', 'a', T0 + 1000),
      kind: 'tool',
      tool: call(
        'mcp__complot-routines__end_routine',
        { reason: 'every parcel has arrived' },
        status,
        T0 + 1000,
        200,
      ),
    });
    expect(withOwnLines([endCall('done'), ended]).map((item) => item.id)).toEqual(['end']);
    // A call that failed says what it could not do; without the line, the step stays.
    expect(withOwnLines([endCall('failed'), ended]).map((item) => item.id)).toEqual([
      'call',
      'end',
    ]);
    expect(withOwnLines([endCall('done')]).map((item) => item.id)).toEqual(['call']);
  });

  it('puts the end of a routine right above the agent’s last words of that run', () => {
    const run = routineRun(0, 'a');
    const ended: Item = {
      ...base('end', 'a', T0 + 6000),
      kind: 'notice',
      notice: {
        level: 'info',
        code: 'ended',
        text: 'Bet check ended: all four bets are settled',
        resetsAt: null,
        subject: { kind: 'routine', id: 'r1' },
        life: { kind: 'routine', name: 'Bet check', reason: 'all four bets are settled' },
      },
    };
    const said = (text: string) =>
      withOwnLines([
        ...run.map((item) => (item.kind === 'text' ? { ...item, text } : item)),
        ended,
      ]);
    // Last words that say more than the reason stand, right under the end.
    const lines = said('The last one paid out forty euros.');
    const at = lines.findIndex((item) => item.id === 'end');
    expect(lines[at + 1]?.kind).toBe('text');
    // Words that only say it again fold into the work: the end says it once.
    const again = said('All four bets are settled now. I stopped checking.');
    expect(again.some((item) => item.kind === 'text')).toBe(false);
    expect(again.some((item) => isAside(item))).toBe(true);
    // …and the end closes that work: it comes after them, never between the steps and them.
    expect(again.findIndex((item) => item.id === 'end')).toBeGreaterThan(
      again.findIndex((item) => isAside(item)),
    );
    // The words of ending and a number, written either way, are said by the end too.
    for (const text of [
      'Every bet is settled: all 4. No longer checking.',
      'Están las cuatro apuestas. Dejé de revisar.',
    ]) {
      expect(
        said(text).some((item) => item.kind === 'text'),
        text,
      ).toBe(false);
    }
    // Naming one of what the routine was asked to watch is no news either.
    const asked = (text: string) =>
      withOwnLines([
        ...run.map((item) =>
          item.kind === 'user'
            ? { ...item, text: 'Check my four bets: the derby, the final, the cup and the open.' }
            : item.kind === 'text'
              ? { ...item, text }
              : item,
        ),
        ended,
      ]);
    expect(
      asked(
        'The derby settled this morning, so all four bets are settled. I stopped checking.',
      ).some((item) => item.kind === 'text'),
    ).toBe(false);
    expect(asked('The derby paid out forty euros.').some((item) => item.kind === 'text')).toBe(
      true,
    );
  });
});

describe('steps', () => {
  /** The thirteen steps of a check, as a coding tool reported them. */
  function checkSteps(): WorkNode[] {
    const t = 'w';
    const at = T0;
    const thought = (id: string, ms: number | null): Item => ({
      ...base(id, t, at),
      kind: 'reasoning',
      text: '',
      streaming: false,
      durationMs: ms,
    });
    return [
      thought('a', null),
      tool('b', t, 'navigate', { action: 'reload' }, 'done', at, 2800),
      tool('c', t, 'wait', {}, 'done', at, 3300),
      thought('d', null),
      tool('e', t, 'navigate', { action: 'reload' }, 'done', at, 1700),
      tool('f', t, 'find', { query: 'First match' }, 'done', at, 400),
      thought('g', null),
      tool('h', t, 'navigate', { url: `https://${SITE}/live` }, 'done', at, 600),
      tool('i', t, 'wait', {}, 'done', at, 5200),
      tool('j', t, 'find', { query: 'Second match' }, 'done', at, 1100),
      thought('k', 1500),
      tool('l', t, 'read', {}, 'done', at, 1300),
      thought('m', 1300),
    ].map(node);
  }

  it('drops thoughts with nothing in them', () => {
    const entries = shapeSteps(checkSteps(), keyOf);
    expect(entries).toHaveLength(8);
    expect(entries.every((entry) => entry.kind === 'step')).toBe(true);
  });

  it('the same act on the same thing in a row is one row with a count', () => {
    const t = 'w';
    const nodes = [
      tool('a', t, 'navigate', { action: 'reload' }, 'done', T0, 1000),
      {
        ...base('x', t, T0),
        kind: 'reasoning',
        text: '',
        streaming: false,
        durationMs: null,
      } as Item,
      tool('b', t, 'navigate', { action: 'reload' }, 'done', T0, 2000),
      tool('c', t, 'navigate', { action: 'reload' }, 'done', T0, 500),
      tool('d', t, 'read', {}, 'done', T0, 100),
    ].map(node);
    const entries = shapeSteps(nodes, keyOf);
    expect(entries.map((entry) => [entry.node.item.id, entry.times])).toEqual([
      ['c', 3],
      ['d', 1],
    ]);
    expect(entryMs(entries[0] as (typeof entries)[0])).toBe(3500);
  });

  /** One turn of picture five's kind: an open refused by asks that were cancelled four times. */
  function askedFiveTimes(): WorkNode[] {
    const t = 'w';
    const at = T0;
    const ask = (id: string, state: 'cancelled' | 'answered'): Item => ({
      ...base(id, t, at),
      kind: 'request',
      request: {
        id,
        type: 'approval',
        title: `Open ${SITE}?`,
        detail: null,
        questions: [],
        choices: [
          { id: 'allow', label: 'Allow', role: 'allow' },
          { id: 'deny', label: 'Deny', role: 'deny' },
        ],
        state,
        answeredWith: state === 'answered' ? 'allow' : null,
      },
    });
    const open = (id: string, status: 'done' | 'failed', ms = 300) =>
      tool(id, t, 'navigate', { url: `https://${SITE}/live` }, status, at, ms);
    const thought = (id: string, text = ''): Item => ({
      ...base(id, t, at),
      kind: 'reasoning',
      text,
      streaming: false,
      durationMs: 1000,
    });
    return [
      thought('t1'),
      tool('look', t, 'screenshot', {}, 'failed', at, 100),
      thought('t2'),
      open('o1', 'failed'),
      ask('a1', 'cancelled'),
      thought('t3'),
      tool('tabs', t, 'tabs', { action: 'list' }, 'done', at, 100),
      thought('t4'),
      open('o2', 'failed'),
      ask('a2', 'cancelled'),
      thought('t5', 'The page asks first. I will try again.'),
      tool('w1', t, 'wait', {}, 'failed', at, 100),
      open('o3', 'failed'),
      ask('a3', 'cancelled'),
      thought('t6'),
      tool('newtab', t, 'tabs', { action: 'new' }, 'failed', at, 100),
      ask('a4', 'cancelled'),
      thought('t7'),
      open('o4', 'done', 11_000),
      ask('a5', 'answered'),
      thought('t8'),
      open('o5', 'done'),
      tool('w2', t, 'wait', {}, 'done', at, 5000),
      tool('read', t, 'read', {}, 'done', at, 400),
    ].map(node);
  }

  it('an ask put five times is one row that says how it ended', () => {
    const entries = shapeSteps(askedFiveTimes(), keyOf);
    const asks = entries.filter((entry) => entry.kind === 'ask');
    expect(asks).toHaveLength(1);
    const [only] = asks;
    expect(only?.node.item.id).toBe('a5');
    expect(only?.tries).toBe(4);
  });

  it('a try that failed while an ask waited for the answer then given is behind the ask, never red', () => {
    const ids = (list: readonly { readonly item: Item }[]) => list.map((work) => work.item.id);
    const failed = (entries: readonly { readonly node: WorkNode }[]) =>
      entries.filter(
        (entry) => entry.node.item.kind === 'tool' && entry.node.item.tool.status === 'failed',
      );
    const entries = shapeSteps(askedFiveTimes(), keyOf);
    const asked = entries.find((entry) => entry.kind === 'ask');
    // Asked five times: four before the one allowed, and the tries that waited on them.
    expect(asked?.tries).toBe(4);
    expect(ids(asked?.earlier ?? [])).toEqual([
      'look',
      'o1',
      'a1',
      'o2',
      'a2',
      'w1',
      'o3',
      'a3',
      'newtab',
      'a4',
      'o4',
    ]);
    expect(failed(entries)).toEqual([]);
    // Twenty-four items read as six rows; the site is said opened once, after the ask.
    expect(entries.map((entry) => entry.node.item.id)).toEqual([
      'tabs',
      't5',
      'a5',
      'o5',
      'w2',
      'read',
    ]);
    // Never answered, the tries did fail: they stay where they happened.
    const unanswered = askedFiveTimes().map((work) =>
      work.item.kind === 'request' && work.item.id === 'a5'
        ? node({
            ...work.item,
            request: { ...work.item.request, state: 'cancelled', answeredWith: null },
          })
        : work,
    );
    expect(failed(shapeSteps(unanswered, keyOf)).length).toBeGreaterThan(0);
  });

  it('an act the person denied is behind its ask, and no line says it was done', () => {
    const t = 'w';
    const at = T0;
    const run = (id: string, status: ToolCall['status']): Item => ({
      ...base(id, t, at),
      kind: 'tool',
      tool: {
        name: 'Bash',
        category: 'command',
        title: 'git status',
        status,
        detail: {
          type: 'command',
          command: 'git status',
          cwd: null,
          output: '',
          truncated: false,
          exitCode: null,
        },
        startedAt: at,
        endedAt: at + 100,
        parentItemId: null,
      },
    });
    const ask = (id: string, answeredWith: 'allow' | 'deny'): Item => ({
      ...base(id, t, at),
      kind: 'request',
      request: {
        id,
        type: 'approval',
        title: 'Run git status?',
        detail: null,
        questions: [],
        choices: [
          { id: 'allow', label: 'Allow', role: 'allow' },
          { id: 'deny', label: 'Deny', role: 'deny' },
        ],
        state: 'answered',
        answeredWith,
        note: answeredWith === 'deny' ? 'Compare two more lamps first' : null,
      },
    });
    const label = (named: ToolCall) => named.title;
    const said = (nodes: readonly WorkNode[]) =>
      summaryWords(phrasesOf(nodes.map((work) => actOf(work, label))), readingStrings.en);
    const rows = (nodes: readonly WorkNode[]) =>
      shapeSteps(nodes, keyOf).map((entry) => [
        entry.node.item.id,
        entry.earlier.map((work) => work.item.id),
      ]);

    // Denied: one row, the ask's, which says the denial and the person's words. The act did
    // nothing, so it is behind that row and no part of what the closed group says was done.
    const denied = [run('run', 'denied'), ask('ask', 'deny')].map(node);
    expect(rows(denied)).toEqual([['ask', ['run']]]);
    expect(said(denied)).toBeNull();
    // A tool that reports the act after its ask: the same.
    const after = [ask('ask', 'deny'), run('run', 'denied')].map(node);
    expect(rows(after)).toEqual([['ask', ['run']]]);
    // Among other work, only what was done is said.
    const among = [
      tool('look', t, 'screenshot', {}, 'done', at, 100),
      run('run', 'denied'),
      ask('ask', 'deny'),
    ].map(node);
    expect(rows(among)).toEqual([
      ['look', []],
      ['ask', ['run']],
    ]);
    expect(said(among)).not.toContain('git status');
    // Allowed, the act is said as done, on its own row.
    const allowed = [run('run', 'done'), ask('ask', 'allow')].map(node);
    expect(said(allowed)).toBe('Ran git status');
    expect(rows(allowed).map(([id]) => id)).toContain('run');
    // A denial nobody asked about, right after an ask that was allowed, is not that ask's.
    const other = [ask('ask', 'allow'), run('run', 'denied')].map(node);
    expect(rows(other)).toEqual([
      ['ask', []],
      ['run', []],
    ]);
  });

  it('a try that failed and then worked is one row, the tries behind it; red stays for what ended failed', () => {
    const t = 'f';
    const entries = shapeSteps(
      [
        tool('w1', t, 'wait', {}, 'failed', T0, 100),
        tool('w2', t, 'wait', {}, 'failed', T0, 100),
        tool('w3', t, 'wait', {}, 'done', T0, 900),
        tool('shot', t, 'screenshot', {}, 'failed', T0, 100),
        tool('read', t, 'read', {}, 'done', T0, 400),
      ].map(node),
      keyOf,
    );
    expect(entries.map((entry) => entry.node.item.id)).toEqual(['w3', 'shot', 'read']);
    expect(entries[0]?.tries).toBe(2);
    expect(entries[0]?.earlier.map((work) => work.item.id)).toEqual(['w1', 'w2']);
    expect(
      entries
        .filter(
          (entry) => entry.node.item.kind === 'tool' && entry.node.item.tool.status === 'failed',
        )
        .map((entry) => entry.node.item.id),
    ).toEqual(['shot']);
  });

  it('closed, the group says where it went, not how many steps it took', () => {
    const label = () => 'Other';
    const phrases = phrasesOf(checkSteps().map((work) => actOf(work, label)));
    expect(phrases).toEqual([{ kind: 'browse', things: [SITE], count: 8 }]);
    const thoughts = phrasesOf(
      [
        node({
          ...base('r', 'w', T0),
          kind: 'reasoning',
          text: 'Hmm',
          streaming: false,
          durationMs: 1,
        }),
      ].map((work) => actOf(work, label)),
    );
    expect(thoughts.map((phrase) => phrase.kind)).toEqual(['think']);
  });

  it('knows which site each browser step was on', () => {
    const steps = checkSteps();
    const sites = sitesAlong(steps);
    expect(sites.get(steps[1] as WorkNode)).toBeUndefined();
    expect(sites.get(steps[11] as WorkNode)).toBe(SITE);
  });
});

describe('what the reading says', () => {
  const en = readingStrings.en;

  it('a closed group says where it went and what it did, in two phrases at most', () => {
    expect(
      summaryWords(
        [
          { kind: 'browse', things: [SITE], count: 4 },
          { kind: 'read', things: ['notes.md'], count: 1 },
          { kind: 'remember', things: [], count: 1 },
        ],
        en,
      ),
    ).toBe(`Browsed ${SITE} and read notes.md`);
    expect(
      summaryWords([{ kind: 'browse', things: ['a.test', 'b.test', 'c.test'], count: 3 }], en),
    ).toBe('Browsed a.test and 2 more sites');
    // An app's step keeps its name's capital after "and".
    expect(
      summaryWords(
        [
          { kind: 'browse', things: [SITE], count: 1 },
          { kind: 'app', things: [], count: 1, label: 'Mail: send mail' },
        ],
        en,
      ),
    ).toBe(`Browsed ${SITE} and Mail: send mail`);
    expect(summaryWords([], en)).toBeNull();
  });

  it('the step under way says what it does and where', () => {
    const steps = [
      tool('n', 'w', 'navigate', { url: `https://${SITE}/open` }, 'done', T0, 100),
      tool('r', 'w', 'read', {}, 'running', T0, 0),
    ].map(node);
    const sites = sitesAlong(steps);
    const other = () => 'Other';
    expect(
      liveWords(steps[1] as WorkNode, sites.get(steps[1] as WorkNode) ?? null, en, other),
    ).toBe(`Reading ${SITE}`);
    expect(liveWords(steps[0] as WorkNode, null, en, other)).toBe(`Opening ${SITE}`);
    expect(
      liveWords(
        steps[1] as WorkNode,
        sites.get(steps[1] as WorkNode) ?? null,
        readingStrings.es,
        other,
      ),
    ).toBe(`Leyendo ${SITE}`);
  });

  it('a routine’s failed run offers to run the routine again', () => {
    const items = routineRun(0, 'a', { status: 'failed' });
    expect(routineRetryOf(items)).toEqual({ turnId: 'a', routineId: 'r1' });
    expect(routineRetryOf(routineRun(1, 'b'))).toBeNull();
  });

  it('the run a block shows is a new row each time the block grows, the same row otherwise', () => {
    const three = Array.from({ length: 3 }, (_, run) => routineRun(run, `g${run}`)).flat();
    const once = foldQuietRuns(three).items.find((item) => item.kind === 'user');
    const again = foldQuietRuns(three).items.find((item) => item.kind === 'user');
    expect(once).toBe(again);
    expect(once === undefined ? null : foldOf(once)?.count).toBe(3);
    const four = [...three, ...routineRun(3, 'g3')];
    const grown = foldQuietRuns(four).items.find((item) => item.kind === 'user');
    expect(grown).not.toBe(once);
    expect(grown === undefined ? null : foldOf(grown)?.count).toBe(4);
  });

  it('says why a briefing was not written in the screen’s language', () => {
    expect(briefingReason('Complot stopped before the briefing was written', en)).toBe(
      'Complot closed before it was written',
    );
    // Never a failure without a reason: when the tool gave none, that is said.
    expect(briefingReason('The turn ended failed', en)).toBe(
      'The tool ended the turn without saying why',
    );
    expect(briefingReason(null, en)).toBe('The tool ended the turn without saying why');
    expect(briefingReason('The usage limit was reached.', en)).toBe('The usage limit was reached');
  });
});

describe('words between the steps', () => {
  /** Picture six: eleven steps, scroll and wait in turn, each followed by "Done.", then the answer. */
  function stepAndDone(turnId: string, end: boolean): Item[] {
    const items: Item[] = [
      {
        ...base(`${turnId}-u`, turnId, T0),
        kind: 'user',
        text: 'Read the reviews and tell me what people complain about.',
        attachments: [],
      } as Item,
    ];
    for (let step = 0; step < 11; step++) {
      const at = T0 + step * 3000;
      items.push(
        step % 2 === 0
          ? tool(`${turnId}-s${step}`, turnId, 'scroll', { direction: 'down' }, 'done', at, 400)
          : tool(`${turnId}-s${step}`, turnId, 'wait', {}, 'done', at, 1500),
        {
          ...base(`${turnId}-d${step}`, turnId, at + 2000),
          kind: 'text',
          text: 'Done.',
          streaming: false,
        },
      );
    }
    items.push({
      ...base(`${turnId}-a`, turnId, T0 + 40_000),
      kind: 'text',
      text: 'Most complaints are about late deliveries.',
      streaming: false,
    });
    if (end) {
      items.push({
        ...base(`${turnId}-e`, turnId, T0 + 41_000),
        kind: 'turnEnd',
        summary: {
          status: 'completed',
          durationMs: 41_000,
          model: 'Demo',
          filesChanged: 0,
          added: 0,
          removed: 0,
          error: null,
        },
      } as Item);
    }
    return items;
  }

  it('reads eleven step-and-Done pairs as one line of work and one answer', () => {
    const items = withAsides(stepAndDone('six', true), false);
    // Every "Done." became part of the work; only the last words stand.
    expect(items.filter((item) => item.kind === 'text').map((item) => item.id)).toEqual(['six-a']);
    expect(items.filter((item) => isAside(item))).toHaveLength(11);
    expect(buildRows(items, { running: false }).map((row) => row.kind)).toEqual([
      'user',
      'work',
      'text',
      'footer',
    ]);
    // Opened: the two acts once each, with how many times; the "Done." say nothing more.
    const rows = buildRows(items, { running: false });
    const work = rows.find((row) => row.kind === 'work');
    const entries = shapeSteps(work?.kind === 'work' ? work.nodes : [], keyOf);
    expect(entries.map((entry) => [ownOf(entry), entry.times])).toEqual([
      ['scroll', 6],
      ['wait', 5],
    ]);
    expect(entryMs(entries[1] as (typeof entries)[0])).toBe(7500);
    // Closed, the line is not "Thought it over": the words between steps are no thoughts.
    expect(
      work?.kind === 'work' ? work.nodes.map((n) => actOf(n, () => 'x')).filter(Boolean) : [],
    ).toHaveLength(11);
  });

  it('lets words that tell the person something stand, and keeps a running turn’s newest', () => {
    const items = stepAndDone('q', true).map((item) =>
      item.id === 'q-d3' && item.kind === 'text'
        ? { ...item, text: 'The page asks for my age. Should I say I am over 18?' }
        : item.id === 'q-d5' && item.kind === 'text'
          ? { ...item, text: 'x'.repeat(ASIDE_MAX + 1) }
          : item,
    );
    const shown = withAsides(items, false);
    expect(shown.filter((item) => item.kind === 'text').map((item) => item.id)).toEqual([
      'q-d3',
      'q-d5',
      'q-a',
    ]);
    // Running: even its newest words are said on the live line until the turn ends.
    const live = withAsides(stepAndDone('r', false), true);
    expect(live.some((item) => item.kind === 'text')).toBe(false);
    // The same words in a turn that did not end and is not running are its answer.
    expect(
      withAsides(stepAndDone('r', false), false)
        .filter((item) => item.kind === 'text')
        .map((item) => item.id),
    ).toEqual(['r-a']);
    // Nothing to change: the same list back.
    const plainTurn = routineRun(0, 'p');
    expect(withAsides(plainTurn, false)).toBe(plainTurn);
  });

  it('folds the same few steps repeated in turn, and leaves other orders alone', () => {
    const t = 'c';
    const step = (id: string, name: string): WorkNode =>
      node(tool(id, t, name, {}, 'done', T0, 1000));
    const cycle = shapeSteps(
      ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b'].map((name, at) => step(`n${at}`, name)),
      keyOf,
    );
    expect(cycle.map((entry) => [ownOf(entry), entry.times])).toEqual([
      ['a', 3],
      ['b', 3],
      ['c', 2],
    ]);
    const once = shapeSteps(
      ['a', 'b', 'c', 'b', 'a'].map((name, at) => step(`m${at}`, name)),
      keyOf,
    );
    expect(once.map((entry) => entry.times)).toEqual([1, 1, 1, 1, 1]);
  });

  it('says a password the agent was stopped from typing as a line of its own', () => {
    const refused: Item = {
      ...base('pw', 'z', T0),
      kind: 'tool',
      tool: call(
        'mcp__complot-browser__type',
        { ref: 'e2', text: 'a guess' },
        'done',
        T0,
        10,
        NO_CREDENTIALS,
      ),
    };
    expect(refusedCredential(refused.kind === 'tool' ? refused.tool : (null as never))).toBe(true);
    const lines = withOwnLines([...routineRun(0, 'z').slice(0, 3), refused]);
    const line = lines.find((item) => item.kind === 'notice');
    expect(line?.kind === 'notice' && line.notice.subject?.kind).toBe(REFUSED);
    expect(lines.some((item) => item.id === 'pw' && item.kind === 'tool')).toBe(false);
  });
});

function ownOf(entry: { readonly node: WorkNode }): string {
  return entry.node.item.kind === 'tool'
    ? (ownCall(entry.node.item.tool.name)?.tool ?? entry.node.item.tool.name)
    : entry.node.item.kind;
}

describe('one act once', () => {
  const t = 'once';
  const ask = (answeredWith: string | null, state: 'answered' | 'pending' = 'answered'): Item => ({
    ...base('ask', t, T0),
    kind: 'request',
    request: {
      id: 'ask',
      type: 'approval',
      title: `Open ${SITE}?`,
      address: `https://www.${SITE}/live?x=1`,
      detail: null,
      questions: [],
      choices: [
        { id: 'allow', label: 'Allow', role: 'allow' },
        { id: 'always', label: `Always allow ${SITE}`, role: 'allowAlways' },
        { id: 'deny', label: 'Deny', role: 'deny' },
      ],
      state,
      answeredWith,
    },
  });
  const end: Item = {
    ...base('end', t, T0 + 10),
    kind: 'turnEnd',
    summary: {
      status: 'completed',
      durationMs: 100,
      model: null,
      filesChanged: 0,
      added: 0,
      removed: 0,
      error: null,
    },
  };
  const wake: Item = {
    ...base('wake', 'next', T0 + 20),
    kind: 'user',
    text: 'The person allowed your earlier request "Open bets.example.test?". Go on.',
    attachments: [],
    origin: { kind: 'answer' } as Extract<Item, { kind: 'user' }>['origin'],
  };
  const opened = (status: 'done' | 'failed', url = `https://${SITE}/live`) =>
    tool('open', 'next', 'navigate', { url }, status, T0 + 30, 400);
  const ids = (items: readonly Item[]) => items.map((item) => item.id);

  it('the page an allowed ask opened, right under it, is the ask’s act', () => {
    for (const answer of ['allow', 'always']) {
      const items = [ask(answer), end, wake, opened('done')];
      expect(ids(withoutActTwice(items)), answer).toEqual(['ask', 'end', 'wake']);
    }
    // A new tab on the address is the same act.
    const tab = tool(
      'tab',
      'next',
      'tabs',
      { action: 'new', url: `https://${SITE}/` },
      'done',
      T0,
      9,
    );
    expect(ids(withoutActTwice([ask('allow'), tab]))).toEqual(['ask']);
  });

  it('the call that waited on the ask and went through once allowed is the ask’s act too', () => {
    // Put while the call ran (the ask's time falls inside it): one act, said by the ask.
    const waited = tool(
      'wait',
      t,
      'navigate',
      { url: `https://${SITE}/live` },
      'done',
      T0 - 300,
      11_000,
    );
    expect(ids(withoutActTwice([waited, ask('allow')]))).toEqual(['ask']);
    // An open that ended before the ask was put is an act of its own; so is one that failed.
    const before = tool(
      'before',
      t,
      'navigate',
      { url: `https://${SITE}/` },
      'done',
      T0 - 900,
      300,
    );
    expect(ids(withoutActTwice([before, ask('allow')]))).toEqual(['before', 'ask']);
    const failed = tool(
      'failed',
      t,
      'navigate',
      { url: `https://${SITE}/` },
      'failed',
      T0 - 300,
      11_000,
    );
    expect(ids(withoutActTwice([failed, ask('allow')]))).toEqual(['failed', 'ask']);
    expect(ids(withoutActTwice([waited, ask('deny')]))).toEqual(['wait', 'ask']);
  });

  it('keeps what failed, another site, a denial, an open ask, and anything in between', () => {
    const keeps = (items: Item[]) => expect(withoutActTwice(items)).toBe(items);
    keeps([ask('allow'), end, wake, opened('failed')]);
    keeps([ask('allow'), opened('done', 'https://other.example.test/')]);
    keeps([ask('deny'), opened('done')]);
    keeps([ask(null, 'pending'), opened('done')]);
    keeps([ask('allow'), tool('read', 'next', 'read', {}, 'done', T0, 9), opened('done')]);
  });

  it('reads the request a row stands for through the room (a late answer’s notice)', () => {
    const request = ask('allow');
    const notice: Item = {
      ...base('late', t, T0),
      kind: 'notice',
      notice: {
        level: 'info',
        code: 'question',
        text: '',
        resetsAt: null,
        subject: { kind: 'question', id: 'q1' },
      },
    };
    const askOf = (item: Item) =>
      item.id === 'late' && request.kind === 'request' ? request.request : null;
    expect(ids(withoutActTwice([notice, wake, opened('done')], askOf))).toEqual(['late', 'wake']);
  });
});

describe('a watch in the conversation', () => {
  const watchCall = (id: string, tool: string, input: Record<string, unknown>): Item => ({
    ...base(id, 'w', T0 + 1000),
    kind: 'tool',
    tool: call(`mcp__complot-watches__${tool}`, input, 'done', T0 + 1000, 200),
  });

  it('a turn that starts a watch names it: “Started watching Score”', () => {
    const label = () => '';
    const started = [
      watchCall('a', 'watch_page', { name: 'Score', part: 'Score' }),
      watchCall('b', 'watch_address', { url: 'https://league.test/table.json' }),
    ];
    const acts = started.map((item) => actOf(node(item), label));
    expect(summaryWords(phrasesOf(acts), readingStrings.en)).toBe(
      'Started watching Score and league.test',
    );
    expect(summaryWords(phrasesOf(acts.slice(0, 1)), readingStrings.es)).toBe(
      'Empezó a vigilar Score',
    );
    // Listing them starts nothing: the plain words stay.
    const listed = actOf(node(watchCall('c', 'list_watches', {})), label);
    expect(summaryWords(phrasesOf([listed]), readingStrings.en)).toBe('Worked on its watches');
  });

  it('its end is said once: the step that ended it is not drawn above the ended line', () => {
    const items: Item[] = [
      {
        ...base('u', 'w', T0),
        kind: 'user',
        text: 'You can stop watching the match clock',
        attachments: [],
      },
      watchCall('stop', 'stop_watch', { id: 'Match clock', reason: 'the match ended' }),
      {
        ...base('end', 'w', T0 + 2000),
        kind: 'notice',
        notice: {
          level: 'info',
          code: 'ended',
          text: 'Stopped watching “Match clock” · the match ended',
          resetsAt: null,
          subject: { kind: 'watch', id: 'w1' },
          life: { kind: 'watch', name: 'Match clock', reason: 'the match ended', shape: 'address' },
        },
      },
    ];
    const lines = withOwnLines(items);
    expect(lines.map((item) => item.id)).toEqual(['u', 'end']);
    // Without its line (an end that failed, or written elsewhere) the step stays.
    expect(withOwnLines(items.slice(0, 2)).map((item) => item.id)).toEqual(['u', 'stop']);
  });
});

describe('a thought once its turn is settled', () => {
  const thought = (id: string, text: string): Item => ({
    ...base(id, 't', T0 + 100),
    kind: 'reasoning',
    text,
    streaming: false,
    durationMs: 4000,
  });

  it('never puts the model’s own words on its row: the app’s words, the thought behind them', () => {
    // A greeter's instruction echoed back, and a model's note to itself (seen live, 2026-12-14).
    const echoed = thought('e', 'Greet, one line on how things stand, up to 3 items. Facts: [1] …');
    const note = thought('n', 'Done. Report briefly. Keep short.\nThen stop.');
    expect(thoughtLine(echoed, true)).toBeUndefined();
    expect(thoughtLine(note, true)).toBeUndefined();
    // While the turn runs nothing changes: the thought is its first line.
    expect(thoughtLine(note, false)).toBe('Done. Report briefly. Keep short.');
    // Not a thought: the row's own words.
    expect(
      thoughtLine({ ...base('x', 't', T0), kind: 'text', text: 'Hi', streaming: false }, true),
    ).toBeUndefined();
  });

  it('keeps the words the agent said between its steps: they are its own, to the person', () => {
    const items: Item[] = [
      { ...base('u', 't', T0), kind: 'user', text: 'Check the shop', attachments: [] },
      {
        ...base('s', 't', T0 + 200),
        kind: 'text',
        text: 'Opening the shop page now',
        streaming: false,
      },
      {
        ...base('a', 't', T0 + 400),
        kind: 'text',
        text: 'Nothing changed on the shop.',
        streaming: false,
      },
    ];
    const aside = withAsides(items, false).find((item) => item.id === 's');
    expect(aside !== undefined && isAside(aside)).toBe(true);
    expect(thoughtLine(aside as Item, true)).toBe('Opening the shop page now');
  });
});

describe('words that grow beside the list', () => {
  const turn = (text: string): Item[] => [
    { ...base('gu', 'g', T0), kind: 'user', text: 'Find the open bets.', attachments: [] },
    tool('gnav', 'g', 'navigate', { url: `https://${SITE}/open` }, 'done', T0 + 100, 200),
    { ...base('gt', 'g', T0 + 400), kind: 'text', text, streaming: true },
  ];
  const grow = (items: readonly Item[], live: LiveTextStore, more: string): readonly Item[] =>
    mergeItemOps(items, [{ op: 'append', id: 'gt', text: more }], live, keepsReading);
  const last = (items: readonly Item[]): Item => withAsides(items, true).at(-1) as Item;

  it('keeps the list while the words read as the same row, and changes it once where they stop', () => {
    const live = createLiveTexts();
    const items = turn('I found three open bets');
    const short = grow(items, live, ' on the page');
    expect(short).toBe(items);
    expect(live.read('gt')).toBe('I found three open bets on the page');
    // Said between the steps while short: one quiet line among them.
    expect(isAside(last(short))).toBe(true);
    // Longer than an aside, the words are a message of their own: the list changes, once.
    const long = grow(short, live, `, ${'and one more that closes tonight '.repeat(5)}`);
    expect(long).not.toBe(short);
    expect((long.at(-1) as { text: string }).text.length).toBeGreaterThan(ASIDE_MAX);
    expect(last(long).kind).toBe('text');
    expect(grow(long, live, 'with a final word')).toBe(long);
  });

  it('changes the list when the words come to ask, or to say more than a few words', () => {
    const live = createLiveTexts();
    const items = turn('Which of the two bets should I keep');
    expect(grow(items, live, ' open')).toBe(items);
    const asking = grow(items, live, '?');
    expect(asking).not.toBe(items);
    expect(last(asking).kind).toBe('text');

    const few = turn('Done');
    const fewLive = createLiveTexts();
    expect(grow(few, fewLive, ' here')).toBe(few);
    expect(grow(few, fewLive, ' with the first page')).not.toBe(few);
  });

  it('changes the list when the words come to add to what the turn already told', () => {
    const told = 'Two chairs: shipped, due Monday.';
    const items = routineRun(0, 'a', { notify: told }).map((item) =>
      item.kind === 'text' ? { ...item, text: 'Two chairs: shipped, due', streaming: true } : item,
    );
    const id = (items.find((item) => item.kind === 'text') as Item).id;
    const live = createLiveTexts();
    const more = (list: readonly Item[], text: string) =>
      mergeItemOps(list, [{ op: 'append', id, text }], live, keepsReading);
    // Saying the notification again, word by word: the same row (folded into the work).
    const again = more(items, ' Monday');
    expect(again).toBe(items);
    // Words it had not said: the last words stand, and the list changes for them.
    const news = more(again, '. The rug arrives on Friday with another tracking number');
    expect(news).not.toBe(items);
    expect(withOwnLines(news).some((item) => item.kind === 'text')).toBe(true);
    expect(withOwnLines(items).some((item) => item.kind === 'text')).toBe(false);
  });
});
