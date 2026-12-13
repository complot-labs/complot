/**
 * Recorded shapes of an agent's conversation, invented end to end: an agent that
 * checks a stand-in shop on a schedule. The dev page draws each case through the
 * real presentation; the tests read them. Type imports only, so a script run by
 * Node can import this file as it is.
 */
import type { Item, PersonRequest, ToolCall } from '../../../../shared/sessions';

export const SHOP = 'shop.example.test';
export const TICKETS = 'tickets.example.test';
export const ROUTINE_NAME = 'Order check';
export const INSTRUCTION = [
  'Look at the open orders on the shop page in your browser (Orders, then Open).',
  'There are four: a desk lamp, two chairs, a bookshelf and a rug.',
  'For each one read the delivery date and the state shown on its page.',
  'Tell me with notify only when something changed: a date moved, an order shipped,',
  'one was cancelled or a refund appeared. Keep the message short, four lines at most,',
  'in plain words. When every order has arrived, tell me once and end this routine.',
].join(' ');

type ToolStatus = ToolCall['status'];

/** Builds a conversation item by item, a few seconds apart, from a fixed start. */
export class Recorder {
  readonly items: Item[] = [];
  private seq = 0;
  private turnId: string | null = null;
  private turns = 0;
  clock: number;

  constructor(
    private readonly prefix: string,
    start: number,
  ) {
    this.clock = start;
  }

  private next(): { id: string; seq: number; turnId: string | null; at: number } {
    this.seq += 1;
    return { id: `${this.prefix}-${this.seq}`, seq: this.seq, turnId: this.turnId, at: this.clock };
  }

  at(time: number): this {
    this.clock = time;
    return this;
  }

  wait(ms: number): this {
    this.clock += ms;
    return this;
  }

  /** A message: the person's, or a routine's, a watch's (with its origin). */
  user(text: string, origin: Extract<Item, { kind: 'user' }>['origin'] = undefined): this {
    this.turns += 1;
    this.turnId = `${this.prefix}-turn-${this.turns}`;
    this.items.push({
      ...this.next(),
      kind: 'user',
      text,
      attachments: [],
      ...(origin === undefined ? {} : { origin }),
    });
    this.clock += 800;
    return this;
  }

  routine(name = ROUTINE_NAME, id = 'routine-orders', text = INSTRUCTION): this {
    return this.user(text, { kind: 'routine', routineId: id, name });
  }

  thought(text = '', ms = 1500): this {
    this.items.push({ ...this.next(), kind: 'reasoning', text, streaming: false, durationMs: ms });
    this.clock += ms;
    return this;
  }

  /** One of the app's own tools, as a coding tool names it. */
  call(
    toolset: string,
    tool: string,
    input: Record<string, unknown>,
    options: { ms?: number; status?: ToolStatus; output?: string } = {},
  ): this {
    return this.server(`complot-${toolset}`, tool, input, options);
  }

  /** A connected app's tool (`app-mail`). */
  app(app: string, tool: string, input: Record<string, unknown>, ms = 700): this {
    return this.server(`app-${app}`, tool, input, { ms });
  }

  private server(
    server: string,
    tool: string,
    input: Record<string, unknown>,
    options: { ms?: number; status?: ToolStatus; output?: string } = {},
  ): this {
    const toolset = server.replace(/^complot-/, '');
    const ms = options.ms ?? 600;
    const status = options.status ?? 'done';
    const base = this.next();
    this.items.push({
      ...base,
      kind: 'tool',
      tool: {
        name: `mcp__${server}__${tool}`,
        category: toolset === 'browser' ? 'browser' : 'other',
        title: tool,
        status,
        detail: {
          type: 'generic',
          input: JSON.stringify(input),
          output: status === 'running' ? null : (options.output ?? 'ok'),
        },
        startedAt: base.at,
        endedAt: status === 'running' ? null : base.at + ms,
        parentItemId: null,
      },
    });
    if (status !== 'running') this.clock += ms;
    return this;
  }

  browse(tool: string, input: Record<string, unknown> = {}, ms = 600, status?: ToolStatus): this {
    return this.call('browser', tool, input, { ms, ...(status === undefined ? {} : { status }) });
  }

  notify(text: string, output = 'Notified.'): this {
    return this.call('person', 'notify', { text }, { ms: 120, output });
  }

  ask(title: string, state: PersonRequest['state'], answeredWith: string | null = null): this {
    this.items.push({
      ...this.next(),
      kind: 'request',
      request: {
        id: `${this.prefix}-ask-${this.seq}`,
        type: 'approval',
        title,
        detail: null,
        questions: [],
        choices: [
          { id: 'allow', label: 'Allow', role: 'allow' },
          { id: 'deny', label: 'Deny', role: 'deny' },
        ],
        state,
        answeredWith,
      },
    });
    this.clock += 400;
    return this;
  }

  say(text: string): this {
    this.items.push({ ...this.next(), kind: 'text', text, streaming: false });
    this.clock += 1200;
    return this;
  }

  /** What follows belongs to no turn: an event of its own. */
  outside(): this {
    this.turnId = null;
    return this;
  }

  notice(notice: Extract<Item, { kind: 'notice' }>['notice']): this {
    this.items.push({ ...this.next(), kind: 'notice', notice });
    return this;
  }

  end(
    status: 'completed' | 'failed' | 'interrupted' = 'completed',
    error: string | null = null,
  ): this {
    this.items.push({
      ...this.next(),
      kind: 'turnEnd',
      summary: {
        status,
        durationMs: 9500,
        model: 'Demo',
        filesChanged: 0,
        added: 0,
        removed: 0,
        error,
      },
    });
    this.clock += 400;
    return this;
  }
}

/** A quiet check of the shop: a thought with nothing in it, four browser steps, a short answer. */
export function quietCheck(r: Recorder, said: string): Recorder {
  return r
    .routine()
    .thought()
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2100)
    .browse('wait', {}, 3200)
    .browse('find', { query: 'Open orders' }, 900)
    .browse('read', {}, 1300)
    .say(said)
    .end();
}

/** The second picture's shape: thirteen steps, empty thoughts among them, the same reload twice. */
export function thirteenSteps(r: Recorder): Recorder {
  return r
    .thought('')
    .browse('navigate', { action: 'reload' }, 2800)
    .browse('wait', {}, 3300)
    .thought('')
    .browse('navigate', { action: 'reload' }, 1700)
    .browse('find', { query: 'First order' }, 400)
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders/open` }, 600)
    .browse('wait', {}, 5200)
    .browse('find', { query: 'Second order' }, 1100)
    .thought('', 1500)
    .browse('read', {}, 1300)
    .thought('', 1300);
}

/** The fifth picture's shape: an open asked five times (four not answered, one allowed), tries that failed. */
export function askedFiveTimes(r: Recorder): Recorder {
  const title = `Open ${TICKETS}?`;
  const open = (status?: ToolStatus, ms = 300) =>
    r.browse('navigate', { url: `https://${TICKETS}/live` }, ms, status);
  r.thought('');
  r.browse('screenshot', {}, 100, 'failed');
  r.thought('');
  open('failed');
  r.ask(title, 'cancelled');
  r.thought('');
  r.browse('tabs', { action: 'list' }, 100);
  r.thought('');
  open('failed');
  r.ask(title, 'cancelled');
  r.thought('The page asks first. I will try again.');
  r.browse('wait', {}, 100, 'failed');
  open('failed');
  r.ask(title, 'cancelled');
  r.thought('');
  r.browse('tabs', { action: 'new' }, 100, 'failed');
  r.ask(title, 'cancelled');
  r.thought('');
  open('done', 11_000);
  r.ask(title, 'answered', 'allow');
  r.thought('');
  open('done', 900);
  r.browse('wait', {}, 5000);
  r.browse('read', {}, 400);
  return r;
}

export interface ReadingCase {
  readonly id: string;
  readonly title: string;
  readonly items: readonly Item[];
  readonly running?: boolean;
}

/** Ten minutes past one in the afternoon, on a fixed day: every picture reads the same times. */
export const START = new Date(2026, 11, 10, 13, 10).getTime();
const FIVE_MIN = 5 * 60_000;

function routineCase(): ReadingCase {
  const r = new Recorder('routine', START);
  r.user('Check the shop orders every five minutes and tell me only when something changes.')
    .thought('')
    .call('routines', 'create_routine', { name: ROUTINE_NAME }, { ms: 300 })
    .say('Done. I will look every five minutes and only write when something changes.')
    .end();
  r.at(START + FIVE_MIN);
  quietCheck(r, 'Nothing changed. The four orders are as they were.');
  return { id: 'routine', title: 'A routine run', items: r.items };
}

function quietCase(): ReadingCase {
  const r = new Recorder('quiet', START);
  for (let run = 0; run < 12; run++) {
    r.at(START + run * FIVE_MIN);
    quietCheck(
      r,
      run === 11
        ? 'Nothing changed. The lamp is still due Friday.'
        : `Nothing changed (check ${run + 1}).`,
    );
  }
  r.at(START + 12 * FIVE_MIN);
  r.routine()
    .thought()
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2000)
    .browse('read', {}, 1200)
    .notify('The two chairs shipped. They arrive Monday.')
    .say('The two chairs shipped and arrive Monday. The rest is as before.')
    .end();
  return { id: 'quiet', title: 'Twelve quiet runs, then news', items: r.items };
}

function stepsCase(): ReadingCase {
  const r = new Recorder('steps', START);
  r.routine();
  thirteenSteps(r);
  r.say('Both orders are still on their way. Nothing to tell.').end();
  return { id: 'steps', title: 'A turn of thirteen steps', items: r.items };
}

function asksCase(): ReadingCase {
  const r = new Recorder('asks', START);
  r.user(`Open ${TICKETS} and tell me when the doors open.`);
  askedFiveTimes(r);
  r.say('Doors open at 7:30 pm. I will tell you if it changes.').end();
  return { id: 'asks', title: 'An ask put five times', items: r.items };
}

function liveCase(): ReadingCase {
  const now = Date.now();
  const r = new Recorder('live', now - 40_000);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2100)
    .browse('wait', {}, 3200)
    .browse('find', { query: 'Open orders' }, 900);
  r.at(now - 4000);
  r.browse('read', {}, 0, 'running');
  return { id: 'live', title: 'A run under way', items: r.items, running: true };
}

function failedCase(): ReadingCase {
  const r = new Recorder('failed', START);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 30_000, 'failed')
    .end('failed', `${SHOP} did not answer in 30 s`);
  return { id: 'failed', title: 'A run that failed', items: r.items };
}

function watchCase(): ReadingCase {
  const r = new Recorder('watch', START);
  r.user('Watch my mail for anything from the shop and tell me what it says.', {
    kind: 'watch',
    watchId: 'watch-mail',
    app: 'Mail',
    count: 3,
    said: 'Tell me about anything from the shop: shipping, delays, refunds.',
  })
    .app('mail', 'list_messages', { folder: 'Inbox' }, 900)
    .app('mail', 'read_message', { id: 'm1' }, 700)
    .notify('The shop moved the rug to next Thursday.')
    .say('Three new mails. One matters: the rug now arrives next Thursday.')
    .end();
  r.at(START + 40 * 60_000);
  r.user('Call the shop about the rug.', {
    kind: 'routine',
    routineId: 'reminder-rug',
    name: 'Call about the rug',
  })
    .say('Reminder: call the shop about the rug today.')
    .end();
  return { id: 'watch', title: 'A watch woke it, a reminder came due', items: r.items };
}

function endedCase(): ReadingCase {
  const r = new Recorder('ended', START);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2000)
    .browse('read', {}, 1200)
    .notify('All four orders have arrived.')
    .call(
      'routines',
      'end_routine',
      { name: ROUTINE_NAME, reason: 'every order arrived' },
      { ms: 200 },
    )
    .notice({
      level: 'info',
      code: 'ended',
      text: `${ROUTINE_NAME} ended: every order has arrived`,
      resetsAt: null,
      subject: { kind: 'routine', id: 'routine-orders' },
      life: { kind: 'routine', name: ROUTINE_NAME, reason: 'every order has arrived' },
    })
    .say('The rug arrived this morning, so all four orders are in. I stopped checking.')
    .end();
  r.at(START + 3 * 60 * 60_000).outside();
  r.notice({
    level: 'info',
    code: 'ended',
    text: 'Mail watch ended: the shop closed the account',
    resetsAt: null,
    subject: { kind: 'watch', id: 'watch-mail' },
    life: { kind: 'watch', name: 'Shop mail', reason: 'the shop closed the account' },
  });
  return { id: 'ended', title: 'A routine and a watch that ended', items: r.items };
}

function keepCase(): ReadingCase {
  const r = new Recorder('keep', START);
  r.routine(
    'Ticket price check',
    'routine-tickets',
    `Check ${TICKETS} for the concert price every hour.`,
  )
    .thought('')
    .browse('navigate', { url: `https://${TICKETS}/concert` }, 1800)
    .browse('read', {}, 900)
    .say('The concert was last night, so the price no longer matters.')
    .end();
  r.notice({
    level: 'info',
    code: 'stillWanted',
    text: 'Keep Ticket price check?',
    resetsAt: null,
    subject: { kind: 'routine', id: 'routine-tickets' },
    life: {
      kind: 'routine',
      name: 'Ticket price check',
      reason: 'The concert it watches was last night. Nothing is left to check.',
      answer: null,
    },
  });
  r.at(START + 2 * 60 * 60_000).outside();
  r.notice({
    level: 'info',
    code: 'stillWanted',
    text: 'Keep Order check?',
    resetsAt: null,
    subject: { kind: 'routine', id: 'routine-orders' },
    life: {
      kind: 'routine',
      name: ROUTINE_NAME,
      reason: 'Three of four orders arrived a week ago.',
      answer: 'keep',
    },
  });
  return { id: 'keep', title: 'Is it still wanted?', items: r.items };
}

/** Every case the dev page draws, in order. */
export function readingCases(): readonly ReadingCase[] {
  return [
    routineCase(),
    quietCase(),
    stepsCase(),
    asksCase(),
    liveCase(),
    failedCase(),
    watchCase(),
    endedCase(),
    keepCase(),
  ];
}
