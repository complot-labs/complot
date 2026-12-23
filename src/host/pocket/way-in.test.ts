import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DOOR } from '../../shared/pocket';
import { setDriverLoadersForTests } from '../sessions';
import { ADDRESS, ANDROID, ask, cookieOf, TestPhone, Way } from './testing';

// A host, its sockets and other programs: on a busy computer each step takes its time.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

beforeAll(() => setDriverLoadersForTests({}));
afterAll(() => setDriverLoadersForTests(null));
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});
const open = async (): Promise<Way> => (await Way.open(cleanup)).on();

const wrongCode = 'x'.repeat(32);
/** Whether a page with that cookie is let in, as the page itself asks. */
const isIn = async (way: Way, cookie?: string): Promise<boolean> => {
  const answer = await ask(way.port, DOOR.me, { headers: { cookie } });
  expect(answer.status).toBe(200);
  return answer.body !== 'null';
};

describe('the way in', () => {
  it('has nothing listening until it is turned on, nor after it is turned off', async () => {
    const way = await Way.open(cleanup);
    expect((await way.window.call('pocket.state')).on).toBe(false);
    await expect(way.window.call('pocket.invite')).rejects.toMatchObject({
      code: 'pocket.not_ready',
    });
    await way.on();
    expect((await ask(way.port, '/')).status).toBe(200);
    const phone = await way.phone();
    await way.window.call('pocket.turnOff');
    expect(await phone.ended()).toBe(4003);
    await expect(ask(way.port, '/')).rejects.toThrow(/ECONNREFUSED/);
    // The port is the same one the next time, and the phone is still paired.
    const port = way.port;
    await way.on();
    expect(way.port).toBe(port);
    expect((await way.window.call('pocket.state')).phones).toHaveLength(1);
  });

  it('lets a phone in by the QR, the two digits and the press on the computer', async () => {
    const way = await open();
    const code = await way.code();
    expect(code).toHaveLength(32);
    const asked = await ask(way.port, DOOR.pair, { body: { code, model: '' } });
    const { ticket, number } = JSON.parse(asked.body) as { ticket: string; number: string };
    expect(asked.status).toBe(200);
    expect(asked.headers['set-cookie']).toBeUndefined();
    const { asking } = await way.window.call('pocket.state');
    expect(asking).toMatchObject({ name: 'iPhone', kind: 'iphone', number });
    expect(number).toMatch(/^[1-9]\d$/);
    // Not in yet, whatever it asks.
    expect(await isIn(way)).toBe(false);
    const waits = ask(way.port, DOOR.wait, { body: { ticket } });
    await way.window.call('pocket.answer', { id: asking?.id ?? '', letIn: true });
    const answer = await waits;
    expect(JSON.parse(answer.body)).toEqual({ state: 'in' });
    const set = String(answer.headers['set-cookie']);
    for (const word of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=5184000']) {
      expect(set).toContain(word);
    }
    const cookie = cookieOf(answer);
    expect(await isIn(way, cookie)).toBe(true);
    // Only its hash is kept, and none of it is in the log.
    const key = cookie.split('=')[1] ?? '';
    const kept = JSON.stringify([
      way.kernel.db.prepare('SELECT * FROM pocket_keys').all(),
      way.kernel.db.prepare('SELECT * FROM pocket_kept').all(),
      way.logged,
    ]);
    for (const secret of [key, code, ticket]) expect(kept).not.toContain(secret);
  });

  it('asks anew, with another number, when its code is opened a second time', async () => {
    const way = await open();
    const code = await way.code();
    const pair = async (address: string, body: object = { code }) => {
      const headers = { 'x-forwarded-for': address };
      const { status, body: said } = await ask(way.port, DOOR.pair, { headers, body });
      return { status, ...(JSON.parse(said) as { number?: string; ticket?: string }) };
    };
    const wait = (ticket?: string) => ask(way.port, DOOR.wait, { body: { ticket } });
    const asked = async () => (await way.window.call('pocket.state')).asking;
    const first = await pair('100.64.0.7');
    expect(first.status).toBe(200);
    const one = await asked();
    const waits = wait(first.ticket);
    // Another code of the same box waits its turn.
    expect((await pair('100.64.0.9', { code: await way.code() })).status).toBe(403);
    // Someone else who saw the QR, by an address of the other kind.
    const second = await pair('fd7a:115c:a1e0::8');
    expect(second.status).toBe(200);
    expect(second.number).not.toBe(first.number);
    const two = await asked();
    expect(two).toMatchObject({ number: second.number });
    expect(two?.id).not.toBe(one?.id);
    // Who had the question hears no, and a yes on its way to it lets nobody in.
    expect((await waits).status).toBe(403);
    await way.window.call('pocket.answer', { id: one?.id ?? '', letIn: true }).catch(() => {});
    expect((await way.window.call('pocket.state')).phones).toEqual([]);
    expect(await asked()).toEqual(two);
    // The same phone reads its page again: anew as well.
    const third = await pair('fd7a:115c:a1e0::8');
    expect(third.number).not.toBe(second.number);
    await way.window.call('pocket.answer', { id: (await asked())?.id ?? '', letIn: true });
    expect((await wait(second.ticket)).status).toBe(403);
    expect((await wait(third.ticket)).body).toContain('"in"');
    // Once in, the code is over for that phone too.
    expect((await pair('fd7a:115c:a1e0::8')).status).toBe(403);
  });

  it('does not ask for ever: one code is opened a few times while it waits', async () => {
    const way = await open();
    const code = await way.code();
    const said: number[] = [];
    for (let at = 0; at < 6; at++) {
      const headers = { 'x-forwarded-for': `100.64.0.${at}` };
      said.push((await ask(way.port, DOOR.pair, { headers, body: { code } })).status);
    }
    expect(said).toEqual([200, 200, 200, 200, 200, 403]);
  });

  it('keeps a code good beside a newer one, and ends all of it when the box closes', async () => {
    const way = await open();
    const old = await way.code();
    const newer = await way.code();
    const asked = await ask(way.port, DOOR.pair, { body: { code: old } });
    expect(asked.status).toBe(200);
    const { ticket } = JSON.parse(asked.body) as { ticket: string };
    const waits = ask(way.port, DOOR.wait, { body: { ticket } });
    await way.window.call('pocket.endInvite');
    expect((await waits).status).toBe(403);
    expect((await way.window.call('pocket.state')).asking).toBeNull();
    // A phone that asked took every code of the box with it.
    expect((await ask(way.port, DOOR.pair, { body: { code: newer } })).status).toBe(403);
    const last = await way.code();
    await way.window.call('pocket.endInvite');
    expect((await ask(way.port, DOOR.pair, { body: { code: last } })).status).toBe(403);
  });

  it('gives a phone that was turned down nothing', async () => {
    const way = await open();
    const asked = await ask(way.port, DOOR.pair, { body: { code: await way.code() } });
    const { ticket } = JSON.parse(asked.body) as { ticket: string };
    const { asking } = await way.window.call('pocket.state');
    await way.window.call('pocket.answer', { id: asking?.id ?? '', letIn: false });
    const answer = await ask(way.port, DOOR.wait, { body: { ticket } });
    expect(answer.status).toBe(403);
    expect(answer.headers['set-cookie']).toBeUndefined();
    expect((await way.window.call('pocket.state')).phones).toEqual([]);
    // Nor can the answer be given twice, to turn a no into a yes.
    await expect(
      way.window.call('pocket.answer', { id: asking?.id ?? '', letIn: true }),
    ).rejects.toMatchObject({ code: 'pocket.not_found' });
  });

  it('answers every wrong code the same, in the same time, and few of them', async () => {
    const way = await open();
    const code = await way.code();
    const took: number[] = [];
    const said = new Set<string>();
    const wrong = [wrongCode, '', 'short', null, { a: 1 }, `${code.slice(0, 31)}_`];
    for (const one of wrong) {
      const from = performance.now();
      const answer = await ask(way.port, DOOR.pair, { body: { code: one } });
      took.push(performance.now() - from);
      said.add(`${answer.status} ${answer.body} ${Object.keys(answer.headers).sort().join()}`);
    }
    expect(said.size).toBe(1);
    // Held to one length, far longer than reading any of them takes.
    expect(Math.min(...took)).toBeGreaterThan(590);
    // Six wrong ones from one place: from there not even the right one is read any more.
    expect((await ask(way.port, DOOR.pair, { body: { code } })).status).toBe(403);
    const headers = { 'x-forwarded-for': '100.64.0.9' };
    expect((await ask(way.port, DOOR.pair, { headers, body: { code } })).status).toBe(200);
  });

  it('does not let one device use up everyone’s tries', async () => {
    const way = await open();
    const code = await way.code();
    const from = { 'x-forwarded-for': '100.64.0.66' };
    await Promise.all(
      Array.from({ length: 45 }, () =>
        ask(way.port, DOOR.pair, { headers: from, body: { code: wrongCode } }),
      ),
    );
    expect((await ask(way.port, DOOR.pair, { body: { code } })).status).toBe(200);
  });

  it('reads nobody twice once many places were wrong, and always the phone that never was', async () => {
    const way = await open();
    const code = await way.code();
    const from = (address: string) => ({ 'x-forwarded-for': address });
    const tried = (address: string, body: object) =>
      ask(way.port, DOOR.pair, { headers: from(address), body });
    // Any program of this computer can write whichever address it likes there.
    await Promise.all(
      Array.from({ length: 30 }, (_, at) => tried(`100.64.1.${at}`, { code: wrongCode })),
    );
    expect(way.logged.filter((line) => line.includes('too many wrong codes'))).toHaveLength(1);
    expect((await tried('100.64.1.4', { code })).status).toBe(403);
    expect((await tried('100.64.2.1', { code })).status).toBe(200);
  });

  it('pairs five at most, and one that is removed is out at once', async () => {
    const way = await open();
    const cookies: string[] = [];
    for (let at = 0; at < 5; at++) cookies.push(await way.pair(ANDROID, 'Pixel 10'));
    await expect(way.window.call('pocket.invite')).rejects.toMatchObject({ code: 'pocket.full' });
    const { phones } = await way.window.call('pocket.state');
    expect(phones.map(({ name }) => name)).toEqual([
      'Pixel 10',
      'Pixel 10 2',
      'Pixel 10 3',
      'Pixel 10 4',
      'Pixel 10 5',
    ]);
    const phone = await way.phone(cookies[2]);
    expect((await way.window.call('pocket.state')).phones[2]?.here).toBe(true);
    await way.window.call('pocket.remove', { id: phones[2]?.id ?? '' });
    expect(await phone.ended()).toBe(4001);
    expect(await isIn(way, cookies[2])).toBe(false);
    const again = new TestPhone(way.port, { cookie: cookies[2] ?? '' });
    await expect(again.ready()).rejects.toThrow();
    expect(await isIn(way, cookies[3])).toBe(true);
  });

  it('says the same to every page without a key that opens it', async () => {
    const way = await open();
    const removed = await way.pair();
    const { phones } = await way.window.call('pocket.state');
    await way.window.call('pocket.remove', { id: phones[0]?.id ?? '' });
    const said = new Set<string>();
    const hear = async (cookie?: string): Promise<void> => {
      const { status, headers, body } = await ask(way.port, DOOR.me, { headers: { cookie } });
      const { date: _date, ...rest } = headers;
      said.add(JSON.stringify([status, rest, body]));
    };
    const strangers = [undefined, removed, 'complot-key=x', `complot-key=${wrongCode}`];
    for (const cookie of strangers) await hear(cookie);
    await way.code();
    for (const cookie of strangers) await hear(cookie);
    expect(said.size).toBe(1);
    const phone = new TestPhone(way.port, { cookie: removed });
    await expect(phone.ready()).rejects.toThrow();
  });

  it('forgets a phone that says so itself', async () => {
    const way = await open();
    const cookie = await way.pair();
    const left = await ask(way.port, DOOR.leave, { headers: { cookie }, body: {} });
    expect(left.status).toBe(204);
    expect(String(left.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await way.window.call('pocket.state')).phones).toEqual([]);
  });

  it('gives a phone its name as text and no more', async () => {
    const way = await open();
    const name = `<img src=x onerror=1>${String.fromCharCode(0x202e, 10, 0)}Pixel`;
    await way.pair(ANDROID, name.repeat(5));
    const [phone] = (await way.window.call('pocket.state')).phones;
    expect(phone?.name).toMatch(/^[\p{L}\p{N} ().+_-]{1,40}$/u);
  });
});

describe('the icon of a Home Screen', () => {
  const homeOf = async (
    way: Way,
    cookie: string,
    more: Readonly<Record<string, string>> = { 'sec-fetch-dest': 'manifest' },
  ): Promise<string | null> => {
    const headers = { cookie, ...more };
    const answer = await ask(way.port, '/manifest.webmanifest', { headers });
    const { start_url, id } = JSON.parse(answer.body) as { start_url: string; id: string };
    expect(id).toBe('/');
    return new URL(start_url, ADDRESS).searchParams.get('home');
  };

  it('opens paired once, by the code its address carries', async () => {
    const way = await open();
    const cookie = await way.pair();
    const code = await homeOf(way, cookie);
    const home = await ask(way.port, DOOR.home, { body: { code } });
    expect(home.status).toBe(200);
    const its = cookieOf(home);
    expect(its).not.toBe(cookie);
    // The answer was lost and it is opened again: another key, and the lost one is worth nothing.
    const again = cookieOf(await ask(way.port, DOOR.home, { body: { code } }));
    expect(await isIn(way, its)).toBe(false);
    expect(await isIn(way, again)).toBe(true);
    // Seen in use, the code is over.
    expect((await ask(way.port, DOOR.home, { body: { code } })).status).toBe(403);
    // One phone, two keys: removed, both are out.
    const { phones } = await way.window.call('pocket.state');
    expect(phones).toHaveLength(1);
    await way.window.call('pocket.remove', { id: phones[0]?.id ?? '' });
    for (const key of [cookie, again]) expect(await isIn(way, key)).toBe(false);
  });

  it('gives its code to the browser alone, and takes it from that phone alone', async () => {
    const way = await open();
    const cookie = await way.pair();
    // A script of the page, or the address opened by hand: the browser says which it is.
    for (const read of ['empty', 'document', 'script', 'image']) {
      expect(await homeOf(way, cookie, { 'sec-fetch-dest': read })).toBeNull();
    }
    expect(await homeOf(way, cookie, {})).toBeNull();
    const at = (address: string) => ({ 'x-forwarded-for': address });
    const code = await homeOf(way, cookie, { 'sec-fetch-dest': 'manifest', ...at('100.64.0.7') });
    const other = { headers: at('100.64.0.8'), body: { code } };
    expect((await ask(way.port, DOOR.home, other)).status).toBe(403);
    // The same phone by its other kind of address.
    const same = { headers: at('fd7a:115c:a1e0::7'), body: { code } };
    expect((await ask(way.port, DOOR.home, same)).status).toBe(200);
  });

  it('has no code for a page that is not paired, nor for Android', async () => {
    const way = await open();
    expect(await homeOf(way, 'complot-key=none')).toBeNull();
    expect(await homeOf(way, await way.pair(ANDROID, 'Pixel 10'))).toBeNull();
  });
});

describe('the server itself', () => {
  it('answers only at its own address', async () => {
    const way = await open();
    const cookie = await way.pair();
    for (const host of ['evil.example', `127.0.0.1:${way.port}`, 'localhost', '127.0.0.1:5199.']) {
      expect((await ask(way.port, '/', { headers: { host } })).status).toBe(421);
      expect((await ask(way.port, DOOR.me, { headers: { host, cookie } })).status).toBe(421);
    }
  });

  it('takes nothing from another site', async () => {
    const way = await open();
    const cookie = await way.pair();
    for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:5198', undefined]) {
      const headers = { origin, cookie };
      expect((await ask(way.port, DOOR.leave, { headers, body: {} })).status).toBe(403);
    }
    const site = { cookie, 'sec-fetch-site': 'cross-site' };
    expect((await ask(way.port, DOOR.me, { headers: site })).status).toBe(403);
    for (const origin of ['https://evil.example', '']) {
      const phone = new TestPhone(way.port, { cookie, origin });
      await expect(phone.ready()).rejects.toThrow();
    }
    const bare = new TestPhone(way.port, {});
    await expect(bare.ready()).rejects.toThrow();
  });

  it('opens a socket once by a pass, where a browser leaves its cookie out', async () => {
    const way = await open();
    const cookie = await way.pair();
    expect((await ask(way.port, DOOR.pass, { body: {} })).status).toBe(401);
    const other = { cookie, origin: 'https://evil.example' };
    expect((await ask(way.port, DOOR.pass, { headers: other, body: {} })).status).toBe(403);
    const passOf = async (): Promise<string> => {
      const answer = await ask(way.port, DOOR.pass, { headers: { cookie }, body: {} });
      return (JSON.parse(answer.body) as { pass: string }).pass;
    };
    const pass = await passOf();
    const evil = new TestPhone(way.port, { origin: 'https://evil.example' }, ['complot', pass]);
    await expect(evil.ready()).rejects.toThrow();
    const phone = new TestPhone(way.port, {}, ['complot', pass]);
    await phone.ready();
    expect(await phone.call('projects.list')).toEqual([]);
    const again = new TestPhone(way.port, {}, ['complot', pass]);
    await expect(again.ready()).rejects.toThrow();
    const guess = new TestPhone(way.port, {}, ['complot', wrongCode]);
    await expect(guess.ready()).rejects.toThrow();
    // Given to a phone that was removed meanwhile, it opens nothing.
    const late = await passOf();
    const { phones } = await way.window.call('pocket.state');
    await way.window.call('pocket.remove', { id: phones[0]?.id ?? '' });
    const gone = new TestPhone(way.port, {}, ['complot', late]);
    await expect(gone.ready()).rejects.toThrow();
  });

  it('serves the page’s own files and nothing by a path', async () => {
    const way = await open();
    const page = await ask(way.port, '/');
    expect(page.status).toBe(200);
    const policy = String(page.headers['content-security-policy']);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    const etag = String(page.headers.etag);
    expect((await ask(way.port, '/', { headers: { 'if-none-match': etag } })).status).toBe(304);
    const small = await ask(way.port, '/', { headers: { 'accept-encoding': 'gzip, br' } });
    expect(small.headers['content-encoding']).toBe('br');
    const asset = await ask(way.port, '/assets/index-abc.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await ask(way.port, '/worker.js')).headers['cache-control']).toBe('no-cache');
    for (const path of [
      '/../secret.txt',
      '/..%2fsecret.txt',
      '/%2e%2e/secret.txt',
      '/assets/../../secret.txt',
      '//secret.txt',
      '/notes.txt',
      '/index.html',
      '/C:/Windows/win.ini',
      '/door/',
      '/door/nothing',
    ]) {
      expect([401, 404]).toContain((await ask(way.port, path)).status);
    }
    expect((await ask(way.port, '/', { method: 'PUT' })).status).toBe(405);
  });

  it('closes at once, also with a phone that sleeps and answers nothing', async () => {
    const way = await open();
    const phone = await way.phone();
    (phone.socket as unknown as { _socket: { pause(): void } })._socket.pause();
    const from = performance.now();
    await way.window.call('pocket.turnOff');
    expect(performance.now() - from).toBeLessThan(3000);
    phone.socket.terminate();
  });

  it('answers nothing that says it came from the internet, and ends no phone for it', async () => {
    const way = await open();
    const phone = await way.phone();
    const headers = { 'tailscale-funnel-request': '?1' };
    expect((await ask(way.port, '/', { headers })).status).toBe(421);
    expect((await ask(way.port, DOOR.me, { headers })).status).toBe(421);
    expect(await phone.call('pocket.look')).toBeTruthy();
    expect(phone.closed).toBeNull();
  });

  it('gives its manifest to its own page alone', async () => {
    const way = await open();
    const cookie = await way.pair();
    const read = async (headers: Record<string, string>) =>
      (await ask(way.port, '/manifest.webmanifest', { headers: { cookie, ...headers } })).status;
    expect(await read({ 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'manifest' })).toBe(200);
    expect(await read({ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'manifest' })).toBe(403);
    expect(await read({ origin: 'https://evil.example' })).toBe(403);
  });

  it('keeps a picture by what it holds, and refuses what is not one', async () => {
    const way = await open();
    const cookie = await way.pair();
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
    const headers = { cookie, 'content-type': 'image/png', 'x-name': '..%2F..%2Fa.png' };
    const kept = await ask(way.port, DOOR.picture, { method: 'POST', headers, raw: png });
    expect(kept.status).toBe(200);
    const { path, name } = JSON.parse(kept.body) as { path: string; name: string };
    expect(path.startsWith(way.dir)).toBe(true);
    expect(path).toMatch(/attachments.\d{4}-\d{2}.[0-9a-f-]{36}\.png$/);
    expect(name).not.toMatch(/[\\/]/);
    const page = Buffer.from('<html><script>1</script></html>');
    const refused = await ask(way.port, DOOR.picture, { method: 'POST', headers, raw: page });
    expect(refused.status).toBe(415);
    const large = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]);
    const answer = await ask(way.port, DOOR.picture, { method: 'POST', headers, raw: large });
    expect(answer.status).toBe(413);
    const bare = { ...headers, cookie: undefined };
    const out = await ask(way.port, DOOR.picture, { method: 'POST', headers: bare, raw: png });
    expect(out.status).toBe(401);
  });
});
