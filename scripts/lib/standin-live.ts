/**
 * TEST ONLY, never packaged: stand-ins for what an agent keeps an eye on, all
 * on 127.0.0.1 and nothing real behind them. One HTTP server holds:
 *
 *   - a scoreboard behind a stand-in sign-in: `/signin` (an address, a
 *     password, Sign in) gives a seat cookie kept a day; `/` without one is sent to
 *     `/signin`. The board shows a match: its score, which the page keeps
 *     current over a WebSocket (`/live`) the moment it changes, and a match
 *     clock the page ticks every second (what a watch must not wake on). The
 *     score changes when the test says so (`goal`) or on a timer (`every`);
 *     `signOut` ends every seat, so the next look meets the sign-in page;
 *   - `/scores.json`: the same match as JSON, no sign-in;
 *   - `/clock.json`: the match clock, a new value every ten seconds (a watch on it wakes with
 *     nothing worth telling, as often as its window lets it);
 *   - `/feed.xml`: an RSS feed with one item per goal;
 *
 * The league's tool server is the mail stand-in's (`standin-mail.ts`, with its
 * own sign-in) carrying `leagueTools`: `get_standings` reads the table,
 * `post_comment` would act (a watch must refuse it).
 *
 * `SCORE_HOST` is mapped to this server with `scoreSwitch()`; addresses are
 * read at `127.0.0.1` (the agent's browser reads plain http only from this
 * computer). Every request is counted, so a run can set what the app did
 * against what the stand-ins did.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { StandInTool } from './standin-mail.ts';

export const SCORE_HOST = 'score.test';

/** The Chromium switch that sends `score.test` to this computer. */
export function scoreSwitch(): string {
  return `--host-resolver-rules=MAP ${SCORE_HOST} 127.0.0.1`;
}

export interface Goal {
  readonly at: number;
  readonly side: 'home' | 'away';
  readonly score: string;
}

export interface Standing {
  readonly id: string;
  readonly team: string;
  readonly points: number;
}

export interface LiveStandIns {
  /** `http://score.test:<port>`: the board, as the agent's browser opens it. */
  readonly board: string;
  /** `http://127.0.0.1:<port>`: the addresses. */
  readonly local: string;
  readonly json: string;
  readonly feed: string;
  readonly clock: string;
  /** "1 – 0" */
  score(): string;
  readonly goals: readonly Goal[];
  /** Requests by kind: board pages, sign-in pages, JSON reads, feed reads, sockets opened. */
  readonly hits: {
    board: number;
    signIn: number;
    json: number;
    feed: number;
    clock: number;
    live: number;
  };
  /** The league table, best first. */
  standings(): readonly Standing[];
  /** Reads of the table through `get_standings`. */
  readonly tableReads: number;
  /** Open WebSocket connections now. */
  sockets(): number;
  /** Seats given out and still good. */
  seats(): number;
  goal(side?: 'home' | 'away'): Goal;
  /** A goal every `seconds` (alternating sides); `0` stops it. */
  every(seconds: number): void;
  /** Adds a team point to the table (`get_standings` then reads it). */
  point(team: string): void;
  /** Ends every seat: the board now asks to sign in again. */
  signOut(): void;
  /** The match as it began (1 – 0, no goals since), for a second run against the same board. */
  restart(): void;
  /** The network is gone: connections are refused until `mend` (same address, same seats). */
  cut(): Promise<void>;
  mend(): Promise<void>;
  close(): Promise<void>;
}

const esc = (text: string): string =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

const STYLE = `body{font:15px/1.5 system-ui;margin:0;color:#14202b;background:#eef2f5}
header{display:flex;justify-content:space-between;padding:12px 24px;background:#14202b;color:#eef2f5;font-weight:600}
main{max-width:520px;margin:32px auto;padding:24px 28px;background:#fff;border-radius:12px;box-shadow:0 1px 3px #0002}
h1{font-size:20px;margin:0 0 4px}h2{font-size:13px;margin:16px 0 4px;color:#5b6773;text-transform:uppercase;letter-spacing:.06em}
.teams{display:flex;justify-content:space-between;font-weight:600}
.score{font-size:44px;font-weight:700;text-align:center;margin:8px 0;font-variant-numeric:tabular-nums}
.minute{color:#5b6773;text-align:center;font-variant-numeric:tabular-nums}
label{display:block;margin:8px 0 2px;color:#5b6773}input{font:inherit;padding:6px 8px;width:100%;box-sizing:border-box}
button{margin-top:14px;font:inherit;padding:8px 18px;border:0;border-radius:8px;background:#1f6f5c;color:#fff}`;

const page = (title: string, body: string, script = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body><header><span>Harbor League</span><span>Stand-in</span></header><main>${body}</main>${script}</body></html>`;

const SIGN_IN = page(
  'Sign in · Harbor League',
  `<form method="post" action="/signin"><h1>Sign in</h1><p>to follow live scores</p>
<label for="email">Email</label><input id="email" name="email" type="email" required>
<label for="password">Password</label><input id="password" name="password" type="password" required>
<button type="submit">Sign in</button></form>`,
);

/** The page keeps its score current over the socket and ticks its own match clock. */
const LIVE_SCRIPT = `<script>
(() => {
  const minute = document.getElementById('minute');
  let seconds = Number(minute.dataset.start || 0);
  setInterval(() => { seconds++; minute.textContent = Math.floor(seconds / 60) + "'" + String(seconds % 60).padStart(2, '0'); }, 1000);
  let refused = 0;
  const connect = () => {
    const ws = new WebSocket('ws://' + location.host + '/live');
    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      document.getElementById('home-goals').textContent = data.home;
      document.getElementById('away-goals').textContent = data.away;
    };
    // As a live site does: a socket refused twice means the seat ended; the page loads again
    // (and meets the sign-in page).
    ws.onopen = () => { refused = 0; };
    ws.onclose = () => { refused++; if (refused >= 2) location.reload(); else setTimeout(connect, 2000); };
  };
  connect();
})();
</script>`;

function boardPage(home: number, away: number, startedAt: number): string {
  const seconds = Math.floor((Date.now() - startedAt) / 1000);
  return page(
    'Harbor City v Rovers · Harbor League',
    `<h1>Harbor City v Rovers</h1>
<section class="match" aria-label="Match">
<div class="teams"><span>Harbor City</span><span>Rovers</span></div>
<p class="score" id="score"><span id="home-goals">${home}</span> – <span id="away-goals">${away}</span></p>
<p class="minute">Match clock <span id="minute" data-start="${seconds}">${Math.floor(seconds / 60)}'${String(seconds % 60).padStart(2, '0')}</span></p>
</section>
<h2>Next</h2><p>Lighthouse FC v Dockers · Saturday</p>`,
    LIVE_SCRIPT,
  );
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > 20_000) req.destroy();
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

/** One unmasked WebSocket text frame, server to page. */
function frame(text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  const head =
    data.length < 126
      ? Buffer.from([0x81, data.length])
      : Buffer.from([0x81, 126, data.length >> 8, data.length & 0xff]);
  return Buffer.concat([head, data]);
}

export async function serveLive(): Promise<LiveStandIns> {
  let home = 1;
  let away = 0;
  const startedAt = Date.now() - 23 * 60_000;
  const goals: Goal[] = [];
  const seats = new Set<string>();
  const sockets = new Set<Socket>();
  const hits = { board: 0, signIn: 0, json: 0, feed: 0, clock: 0, live: 0 };
  const table: { id: string; team: string; points: number }[] = [
    { id: 'harbor-city', team: 'Harbor City', points: 31 },
    { id: 'rovers', team: 'Rovers', points: 29 },
    { id: 'lighthouse', team: 'Lighthouse FC', points: 24 },
  ];
  let timer: ReturnType<typeof setInterval> | undefined;
  let next: 'home' | 'away' = 'home';
  let tableReads = 0;
  readTable = () => {
    tableReads++;
  };
  const score = (): string => `${home} – ${away}`;

  const push = (): void => {
    const message = frame(JSON.stringify({ home, away }));
    for (const socket of sockets) socket.write(message);
  };

  const seatOf = (req: IncomingMessage): string | null => {
    const cookie = req.headers.cookie ?? '';
    const seat = /(?:^|;\s*)seat=([a-f0-9]+)/.exec(cookie)?.[1] ?? null;
    return seat !== null && seats.has(seat) ? seat : null;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    if (path === '/signin') {
      if (req.method === 'POST') {
        await readBody(req);
        const seat = randomBytes(12).toString('hex');
        seats.add(seat);
        res.writeHead(303, {
          location: '/',
          // Kept a day, like a site that keeps you signed in: it outlives a restart of the app.
          'set-cookie': `seat=${seat}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax`,
        });
        res.end();
        return;
      }
      hits.signIn++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SIGN_IN);
      return;
    }
    if (path === '/') {
      if (seatOf(req) === null) {
        res.writeHead(302, { location: '/signin' }).end();
        return;
      }
      hits.board++;
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        .end(boardPage(home, away, startedAt));
      return;
    }
    if (path === '/clock.json') {
      hits.clock++;
      const tenths = Math.floor((Date.now() - startedAt) / 10_000);
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ minute: Math.floor(tenths / 6), tick: tenths }));
      return;
    }
    if (path === '/scores.json') {
      hits.json++;
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          match: { home: 'Harbor City', away: 'Rovers', score: score(), goals: goals.length },
        }),
      );
      return;
    }
    if (path === '/feed.xml') {
      hits.feed++;
      const items = [...goals]
        .reverse()
        .map(
          (goal, index) =>
            `<item><guid>goal-${goals.length - index}</guid><title>Goal for ${goal.side === 'home' ? 'Harbor City' : 'Rovers'} · ${esc(goal.score)}</title><pubDate>${new Date(goal.at).toUTCString()}</pubDate></item>`,
        )
        .join('');
      res
        .writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' })
        .end(
          `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Harbor League goals</title>${items}</channel></rss>`,
        );
      return;
    }
    res.writeHead(404).end();
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.on('upgrade', (req, socket: Socket) => {
    const key = req.headers['sec-websocket-key'];
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/live' || typeof key !== 'string' || seatOf(req) === null) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    hits.live++;
    sockets.add(socket);
    // What the page sends (pings, a close) is not read: the socket only pushes the score.
    socket.on('data', (data: Buffer) => {
      if ((data[0] ?? 0) % 16 === 8) socket.end();
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const local = `http://127.0.0.1:${port}`;

  const goal = (side?: 'home' | 'away'): Goal => {
    const who = side ?? next;
    next = who === 'home' ? 'away' : 'home';
    if (who === 'home') home++;
    else away++;
    const made = { at: Date.now(), side: who, score: score() };
    goals.push(made);
    push();
    return made;
  };

  return {
    board: `http://${SCORE_HOST}:${port}`,
    local,
    json: `${local}/scores.json`,
    feed: `${local}/feed.xml`,
    clock: `${local}/clock.json`,
    score,
    goals,
    hits,
    standings: () => [...table].sort((x, y) => y.points - x.points),
    get tableReads() {
      return tableReads;
    },
    sockets: () => sockets.size,
    seats: () => seats.size,
    goal,
    every(seconds) {
      if (timer !== undefined) clearInterval(timer);
      timer = seconds > 0 ? setInterval(() => goal(), seconds * 1000) : undefined;
    },
    point(team) {
      const row = table.find((entry) => entry.team === team);
      if (row !== undefined) row.points++;
    },
    signOut() {
      seats.clear();
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
    restart() {
      home = 1;
      away = 0;
      next = 'home';
      goals.length = 0;
      push();
    },
    cut: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    mend: () => new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () =>
      new Promise<void>((resolve) => {
        if (timer !== undefined) clearInterval(timer);
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Counts a read of the table, for the server last started (one league per run). */
let readTable = (): void => undefined;

/**
 * The league's tools, for the mail stand-in to carry: `get_standings` reads the table (a watch
 * calls it with fixed arguments), `post_comment` acts (a watch refuses it).
 */
export function leagueTools(live: LiveStandIns): StandInTool[] {
  return [
    {
      name: 'get_standings',
      description: 'Lists the Harbor League table: each team and its points.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      answer: () => {
        readTable();
        return { standings: live.standings() };
      },
    },
    {
      name: 'post_comment',
      description: 'Posts a comment under a match.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      answer: () => ({ posted: true }),
    },
  ];
}
