/**
 * Recorded shapes of an agent's conversation, invented end to end: an agent that
 * checks a stand-in shop on a schedule. The dev page draws each case through the
 * real presentation; the tests read them. Type imports only, so a script run by
 * Node can import this file as it is.
 */
import type { Item, PersonRequest, ToolCall } from '../../../../shared/sessions';

export const SHOP = 'shop.example.test';
export const TICKETS = 'tickets.example.test';

/** What the person and the agent wrote, in the language of the screen it is drawn on. */
const w = (en: string, es: string): string => (Recorder.language === 'es' ? es : en);

const routineName = (): string => w('Order check', 'Revisar pedidos');
const instruction = (): string =>
  w(
    [
      'Look at the open orders on the shop page in your browser (Orders, then Open).',
      'There are four: a desk lamp, two chairs, a bookshelf and a rug.',
      'For each one read the delivery date and the state shown on its page.',
      'Tell me only when something changed: a date moved, an order shipped,',
      'one was cancelled or a refund appeared. Keep the message short, four lines at most,',
      'in plain words. When every order has arrived, tell me once and end this routine.',
    ].join(' '),
    [
      'Mira los pedidos abiertos en la página de la tienda en tu navegador (Pedidos, luego Abiertos).',
      'Son cuatro: una lámpara de escritorio, dos sillas, una estantería y una alfombra.',
      'De cada uno lee la fecha de entrega y el estado que muestra su página.',
      'Avísame solo cuando algo cambie: una fecha que se mueve, un pedido enviado,',
      'uno cancelado o un reembolso. Mensajes cortos, cuatro líneas como mucho,',
      'en palabras simples. Cuando hayan llegado todos, dímelo una vez y termina esta rutina.',
    ].join(' '),
  );

type ToolStatus = ToolCall['status'];

/** Builds a conversation item by item, a few seconds apart, from a fixed start. */
/** The words the app gives a request's choices, in the screen's language (the host's own). */
const CHOICES = {
  en: { allow: 'Allow', deny: 'Deny' },
  es: { allow: 'Permitir', deny: 'Denegar' },
} as const;

export class Recorder {
  /** The language the requests' choices are written in. */
  static language: 'en' | 'es' = 'en';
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

  routine(name = routineName(), id = 'routine-orders', text = instruction()): this {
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

  /** A connected app's tool (`app-gmail`), and what it answered. */
  app(app: string, tool: string, input: Record<string, unknown>, ms = 700, output = 'ok'): this {
    return this.server(`app-${app}`, tool, input, { ms, output });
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

  ask(
    title: string,
    state: PersonRequest['state'],
    answeredWith: string | null = null,
    address: string | null = null,
  ): this {
    this.items.push({
      ...this.next(),
      kind: 'request',
      request: {
        id: `${this.prefix}-ask-${this.seq}`,
        type: 'approval',
        title,
        ...(address === null ? {} : { address }),
        detail: null,
        questions: [],
        choices: [
          { id: 'allow', label: CHOICES[Recorder.language].allow, role: 'allow' },
          { id: 'deny', label: CHOICES[Recorder.language].deny, role: 'deny' },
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
    .browse('find', { query: w('Open orders', 'Pedidos abiertos') }, 900)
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
    .browse('find', { query: w('First order', 'Primer pedido') }, 400)
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders/open` }, 600)
    .browse('wait', {}, 5200)
    .browse('find', { query: w('Second order', 'Segundo pedido') }, 1100)
    .thought('', 1500)
    .browse('read', {}, 1300)
    .thought('', 1300);
}

/** The fifth picture's shape: an open asked five times (four not answered, one allowed), tries that failed. */
export function askedFiveTimes(r: Recorder): Recorder {
  const title = w(`Open ${TICKETS}?`, `¿Abrir ${TICKETS}?`);
  const address = `https://${TICKETS}/live`;
  const open = (status?: ToolStatus, ms = 300) =>
    r.browse('navigate', { url: `https://${TICKETS}/live` }, ms, status);
  r.thought('');
  r.browse('screenshot', {}, 100, 'failed');
  r.thought('');
  open('failed');
  r.ask(title, 'cancelled', null, address);
  r.thought('');
  r.browse('tabs', { action: 'list' }, 100);
  r.thought('');
  open('failed');
  r.ask(title, 'cancelled', null, address);
  r.thought(
    w('The page asks first. I will try again.', 'La página pregunta antes. Lo intento otra vez.'),
  );
  r.browse('wait', {}, 100, 'failed');
  open('failed');
  r.ask(title, 'cancelled', null, address);
  r.thought('');
  r.browse('tabs', { action: 'new' }, 100, 'failed');
  r.ask(title, 'cancelled', null, address);
  r.thought('');
  open('done', 11_000);
  r.ask(title, 'answered', 'allow', address);
  r.thought('');
  open('done', 900);
  r.browse('wait', {}, 5000);
  r.browse('read', {}, 400);
  return r;
}

/**
 * The sixth picture's shape: eleven steps, each followed by a short message of the agent,
 * two acts in turn (scroll, wait, scroll …), every message "Done.".
 */
export function stepAndDone(r: Recorder): Recorder {
  for (let step = 0; step < 11; step++) {
    if (step % 2 === 0) r.browse('scroll', { direction: 'down' }, 400);
    else r.browse('wait', {}, 1500 + (step > 6 ? 100 : 0));
    r.say(w('Done.', 'Listo.'));
  }
  return r;
}

export interface ReadingCase {
  readonly id: string;
  readonly title: string;
  readonly items: readonly Item[];
  readonly running?: boolean;
  /** The page shows the character in each state and the line above the field, over the items. */
  readonly states?: boolean;
}

/** Ten minutes past one in the afternoon, on a fixed day: every picture reads the same times. */
export const START = new Date(2026, 11, 10, 13, 10).getTime();
const FIVE_MIN = 5 * 60_000;

function routineCase(): ReadingCase {
  const r = new Recorder('routine', START);
  r.user(
    w(
      'Check the shop orders every five minutes and tell me only when something changes.',
      'Revisa los pedidos de la tienda cada cinco minutos y avísame solo si algo cambia.',
    ),
  )
    .thought('')
    .call('routines', 'create_routine', { name: routineName() }, { ms: 300 })
    .say(
      w(
        'Done. I will look every five minutes and only write when something changes.',
        'Hecho. Miraré cada cinco minutos y solo escribiré si algo cambia.',
      ),
    )
    .end();
  r.at(START + FIVE_MIN);
  quietCheck(
    r,
    w(
      'Nothing changed. The four orders are as they were.',
      'Nada cambió. Los cuatro pedidos siguen igual.',
    ),
  );
  return { id: 'routine', title: 'A routine run', items: r.items };
}

function quietCase(): ReadingCase {
  const r = new Recorder('quiet', START);
  for (let run = 0; run < 12; run++) {
    r.at(START + run * FIVE_MIN);
    quietCheck(
      r,
      run === 11
        ? w(
            'Nothing changed. The lamp is still due Friday.',
            'Nada cambió. La lámpara sigue llegando el viernes.',
          )
        : w(`Nothing changed (check ${run + 1}).`, `Nada cambió (revisión ${run + 1}).`),
    );
  }
  r.at(START + 12 * FIVE_MIN);
  r.routine()
    .thought()
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2000)
    .browse('read', {}, 1200)
    .notify(
      w('The two chairs shipped. They arrive Monday.', 'Las dos sillas salieron. Llegan el lunes.'),
    )
    .say(
      w(
        'The two chairs shipped and arrive Monday. The rest is as before.',
        'Las dos sillas salieron y llegan el lunes. El resto sigue igual.',
      ),
    )
    .end();
  return { id: 'quiet', title: 'Twelve quiet runs, then news', items: r.items };
}

function stepsCase(): ReadingCase {
  const r = new Recorder('steps', START);
  r.routine();
  thirteenSteps(r);
  r.say(
    w(
      'Both orders are still on their way. Nothing to tell.',
      'Los dos pedidos siguen en camino. Nada que contar.',
    ),
  ).end();
  return { id: 'steps', title: 'A turn of thirteen steps', items: r.items };
}

function asksCase(): ReadingCase {
  const r = new Recorder('asks', START);
  r.user(
    w(
      `Open ${TICKETS} and tell me when the doors open.`,
      `Abre ${TICKETS} y dime a qué hora abren las puertas.`,
    ),
  );
  askedFiveTimes(r);
  r.say(
    w(
      'Doors open at 7:30 pm. I will tell you if it changes.',
      'Las puertas abren a las 19:30. Te aviso si cambia.',
    ),
  ).end();
  return { id: 'asks', title: 'An ask put five times', items: r.items };
}

function chatterCase(): ReadingCase {
  const r = new Recorder('chatter', START);
  r.user(
    w(
      `Read the reviews on ${SHOP} and tell me what people complain about.`,
      `Lee las opiniones de ${SHOP} y dime de qué se queja la gente.`,
    ),
  )
    .browse('navigate', { url: `https://${SHOP}/reviews` }, 1200)
    .say(w('Done.', 'Listo.'));
  stepAndDone(r);
  r.browse('read', {}, 900)
    .say(
      w(
        'Most complaints are about late deliveries; a few about the rug’s colour.',
        'Casi todas las quejas son por entregas tardías; algunas, por el color de la alfombra.',
      ),
    )
    .end();
  return { id: 'chatter', title: 'A message after every step', items: r.items };
}

function liveCase(): ReadingCase {
  const now = Date.now();
  const r = new Recorder('live', now - 40_000);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2100)
    .browse('wait', {}, 3200)
    .browse('find', { query: w('Open orders', 'Pedidos abiertos') }, 900);
  r.at(now - 4000);
  r.browse('read', {}, 0, 'running');
  return { id: 'live', title: 'A run under way', items: r.items, running: true };
}

function failedCase(): ReadingCase {
  const r = new Recorder('failed', START);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 30_000, 'failed')
    .end('failed', w(`${SHOP} did not answer in 30 s`, `${SHOP} no respondió en 30 s`));
  return { id: 'failed', title: 'A run that failed', items: r.items };
}

function watchCase(): ReadingCase {
  const r = new Recorder('watch', START);
  r.user(
    w(
      'Watch my mail for anything from the shop and tell me what it says.',
      'Vigila mi correo por si escribe la tienda y dime qué dice.',
    ),
    {
      kind: 'watch',
      watchId: 'watch-mail',
      app: 'Gmail',
      count: 3,
      said: w(
        'Tell me about anything from the shop: shipping, delays, refunds.',
        'Cuéntame lo que llegue de la tienda: envíos, retrasos, reembolsos.',
      ),
    },
  )
    .app(
      'gmail',
      'list_messages',
      { folder: 'Inbox' },
      900,
      JSON.stringify({ messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }),
    )
    .app('gmail', 'read_message', { id: 'm1' }, 700)
    .notify(
      w(
        'The shop moved the rug to next Thursday.',
        'La tienda pasó la alfombra al jueves que viene.',
      ),
    )
    .say(
      w(
        'Three new mails. One matters: the rug now arrives next Thursday.',
        'Tres correos nuevos. Importa uno: la alfombra llega el jueves que viene.',
      ),
    )
    .end();
  r.at(START + 40 * 60_000);
  r.user(w('Call the shop about the rug.', 'Llamar a la tienda por la alfombra.'), {
    kind: 'routine',
    routineId: 'reminder-rug',
    name: w('Call about the rug', 'Llamar por la alfombra'),
  })
    .say(
      w(
        'Reminder: call the shop about the rug today.',
        'Recordatorio: hoy llama a la tienda por la alfombra.',
      ),
    )
    .end();
  return { id: 'watch', title: 'A watch woke it, a reminder came due', items: r.items };
}

function endedCase(): ReadingCase {
  const r = new Recorder('ended', START);
  r.routine()
    .thought('')
    .browse('navigate', { url: `https://${SHOP}/orders` }, 2000)
    .browse('read', {}, 1200)
    .notify(w('All four orders have arrived.', 'Llegaron los cuatro pedidos.'))
    .call(
      'routines',
      'end_routine',
      { name: routineName(), reason: w('every order arrived', 'llegaron todos los pedidos') },
      { ms: 200 },
    )
    .notice({
      level: 'info',
      code: 'ended',
      text: w(
        `${routineName()} ended: every order has arrived`,
        `${routineName()} terminó: llegaron todos los pedidos`,
      ),
      resetsAt: null,
      subject: { kind: 'routine', id: 'routine-orders' },
      life: {
        kind: 'routine',
        name: routineName(),
        reason: w('every order has arrived', 'llegaron todos los pedidos'),
      },
    })
    .say(
      w(
        'The rug arrived this morning, so all four orders are in. I stopped checking.',
        'La alfombra llegó esta mañana: están los cuatro pedidos. Dejé de revisar.',
      ),
    )
    .end();
  r.at(START + 3 * 60 * 60_000).outside();
  r.notice({
    level: 'info',
    code: 'ended',
    text: w(
      'Shop mail ended: the shop closed the account',
      'Correo de la tienda terminó: la tienda cerró la cuenta',
    ),
    resetsAt: null,
    subject: { kind: 'watch', id: 'watch-mail' },
    life: {
      kind: 'watch',
      name: w('Shop mail', 'Correo de la tienda'),
      reason: w('the shop closed the account', 'la tienda cerró la cuenta'),
    },
  });
  return { id: 'ended', title: 'A routine and a watch that ended', items: r.items };
}

function keepCase(): ReadingCase {
  const r = new Recorder('keep', START);
  r.routine(
    w('Ticket price check', 'Precio de entradas'),
    'routine-tickets',
    w(
      `Check ${TICKETS} for the concert price every hour.`,
      `Mira el precio del concierto en ${TICKETS} cada hora.`,
    ),
  )
    .thought('')
    .browse('navigate', { url: `https://${TICKETS}/concert` }, 1800)
    .browse('read', {}, 900)
    .say(
      w(
        'The concert was last night, so the price no longer matters.',
        'El concierto fue anoche: el precio ya no importa.',
      ),
    )
    .end();
  r.notice({
    level: 'info',
    code: 'stillWanted',
    text: w('Keep Ticket price check?', '¿Mantener Precio de entradas?'),
    resetsAt: null,
    subject: { kind: 'routine', id: 'routine-tickets' },
    life: {
      kind: 'routine',
      name: w('Ticket price check', 'Precio de entradas'),
      reason: w(
        'The concert it watches was last night. Nothing is left to check.',
        'El concierto que mira fue anoche. No queda nada que revisar.',
      ),
      answer: null,
    },
  });
  r.at(START + 2 * 60 * 60_000).outside();
  r.notice({
    level: 'info',
    code: 'stillWanted',
    text: w('Keep Order check?', '¿Mantener Revisar pedidos?'),
    resetsAt: null,
    subject: { kind: 'routine', id: 'routine-orders' },
    life: {
      kind: 'routine',
      name: routineName(),
      reason: w(
        'Three of four orders arrived a week ago.',
        'Tres de los cuatro pedidos llegaron hace una semana.',
      ),
      answer: 'keep',
    },
  });
  return { id: 'keep', title: 'Is it still wanted?', items: r.items };
}

/**
 * Two settled turns that thought: one whose only work is a thought (the model's note to
 * itself, its instruction said back), one with a thought among its steps. Neither shows the
 * model's own words on a closed row.
 */
function thoughtCase(): ReadingCase {
  const r = new Recorder('thought', START);
  r.user(w('How are the orders doing?', '¿Cómo van los pedidos?'))
    .thought(
      w(
        'Answer in one line, up to 3 items. Facts: [1] chairs shipped; [2] lamp due Friday. Keep short.',
        'Responder en una línea, hasta 3 puntos. Datos: [1] sillas enviadas; [2] lámpara el viernes. Breve.',
      ),
      4200,
    )
    .say(
      w(
        'The two chairs shipped and the lamp is still due Friday.',
        'Las dos sillas salieron y la lámpara sigue llegando el viernes.',
      ),
    )
    .end();
  r.wait(FIVE_MIN)
    .user(w('Is the rug back in stock?', '¿Volvió a haber stock de la alfombra?'))
    .browse('navigate', { url: `https://${SHOP}/rug` }, 1800)
    .thought(
      w(
        'Stock line says 0. Report briefly, no apology.',
        'La línea de stock dice 0. Informar breve, sin disculpas.',
      ),
      2600,
    )
    .browse('read', {}, 900)
    .say(w('Not yet: the rug is still out of stock.', 'Todavía no: la alfombra sigue sin stock.'))
    .end();
  return { id: 'thought', title: w('Settled thoughts', 'Pensamientos cerrados'), items: r.items };
}

/** Every case the dev page draws, in order. */
export function readingCases(language: 'en' | 'es' = 'en'): readonly ReadingCase[] {
  Recorder.language = language;
  return [
    routineCase(),
    quietCase(),
    stepsCase(),
    asksCase(),
    chatterCase(),
    liveCase(),
    failedCase(),
    watchCase(),
    endedCase(),
    keepCase(),
    thoughtCase(),
    {
      ...liveCase(),
      id: 'states',
      title: w('The face and the line above the field', 'La cara y la línea sobre el campo'),
      states: true,
    },
  ];
}
