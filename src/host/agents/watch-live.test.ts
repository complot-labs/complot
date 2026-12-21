import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, Watch, WatchDraft, WatchLook } from '../../shared/agents';
import type { Notification, NotifyRequest } from '../../shared/notify';
import type { Item, Notice } from '../../shared/sessions';
import type { PagePart } from '../../shared/watch-kinds';
import type {
  BrowserService,
  BrowserTabEvent,
  PartFound,
  WatchPagesService,
} from '../browser/service';
import type { PartRead } from '../browser/watch-pages';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import type { ToolsetDefinition } from '../tools/types';
import { agentsMigrations } from './migrations';
import { FakeClock, makeCore, results, until } from './testing';
import { WatchStore } from './watches';

/**
 * Watches that follow a page, an address or an app's tool, on a fake clock:
 * what wakes the agent, what holds a wake back, how a watch that keeps
 * failing stops and says so once, how it ends. The site and the page are
 * stand-ins in memory; the browser is a stand-in with the real service's
 * shape (its watch pages read a part of the stand-in page).
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

const draft = (name: string, extra: Partial<AgentDraft> = {}): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
  ...extra,
});

/** A site in memory: what its address answers, and whether the network is there. */
interface Site {
  status: number;
  body: string;
  down: boolean;
  reads: number;
}

/** A page in memory: the part's text, or nothing (gone), or a sign-in form. */
interface Page {
  text: string | null;
  signIn: boolean;
  opened: number;
  closed: number;
  reads: number;
  /** Pages opened in the person's hands: profile and address. */
  held: string[];
  /** Who listens to the tabs (a held page handed back is said here). */
  tabs?: ((event: BrowserTabEvent) => void) | null;
}

const PART: PagePart = { css: '#score', anchor: 'Live', tag: 'div', label: 'Score' };

function standInBrowser(site: Site, page: Page): BrowserService {
  const pages: WatchPagesService = {
    available: true,
    open: async () => {
      page.opened++;
      return `watch-tab-${page.opened}`;
    },
    has: (tabId) => tabId === `watch-tab-${page.opened}` && page.closed < page.opened,
    read: async (): Promise<PartRead> => {
      page.reads++;
      if (page.text === null)
        return { status: 'gone', signIn: page.signIn, url: 'https://score.test/live' };
      return { status: 'found', text: page.text, url: 'https://score.test/live', title: 'Live' };
    },
    close: async () => {
      page.closed++;
    },
    leftovers: () => [],
  };
  return {
    available: true,
    tabs: () => [],
    subscribe: (listener) => {
      page.tabs = listener;
      return () => {
        if (page.tabs === listener) page.tabs = null;
      };
    },
    close: async () => undefined,
    closeProfile: async () => undefined,
    tab: () => null,
    openHeld: async (profile, url) => {
      page.held.push(`${profile} ${url}`);
      return { id: `held-${page.held.length}` } as Awaited<ReturnType<BrowserService['openHeld']>>;
    },
    handBack: () => undefined,
    fetchIn: async (_profile, url) => {
      site.reads++;
      if (site.down) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      return { status: site.status, url, contentType: 'application/json', body: site.body };
    },
    clearSite: async () => undefined,
    setSignedIn: () => () => undefined,
    partOf: async (_call, what): Promise<PartFound> => ({
      tabId: 'agent-tab',
      url: 'https://score.test/live',
      title: 'Live',
      part: what === null ? { css: '', anchor: null, tag: 'body', label: '' } : PART,
      text: page.text ?? '',
    }),
    watchPages: pages,
  };
}

/** The browser toolset, present so a grant with the browser holds (its tools are not used here). */
const browserTools: ToolsetDefinition<unknown> = {
  id: 'browser',
  parseOptions: (raw) => raw,
  tools: [
    {
      name: 'tabs',
      description: 'Tabs.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => 'none',
    },
  ],
};

async function setup() {
  const site: Site = {
    status: 200,
    body: JSON.stringify({ score: '0 – 0' }),
    down: false,
    reads: 0,
  };
  const page: Page = {
    text: 'Lions 0 – 0 Bears',
    signIn: false,
    opened: 0,
    closed: 0,
    reads: 0,
    held: [],
  };
  const notes: (Notification | NotifyRequest)[] = [];
  // 10:00 local time on a Monday.
  const clock = new FakeClock(new Date(2026, 11, 7, 10, 0).getTime());
  const test = await makeCore({
    clock,
    browser: standInBrowser(site, page),
    notify: {
      notify: async (request) => {
        notes.push(request);
        return true;
      },
    },
  });
  const off = test.hub.register(browserTools);
  cleanup.push(async () => {
    off();
    await test.dispose();
  });
  const { core, events } = test;
  const agent = await core.create(draft('Scout'));
  const changes = () => events.filter((e) => e.event === 'watchChanged').length;
  /** Time passes until a watch has looked once more. */
  const look = async (ms: number): Promise<void> => {
    const before = changes();
    await clock.advance(ms);
    await until(() => changes() > before, 10_000);
  };
  const thread = () => core.require(agent.id).mainThreadId;
  const items = (): readonly Item[] => {
    const id = thread();
    return id === null ? [] : test.items(id);
  };
  const wakes = () =>
    items().filter(
      (item): item is Extract<Item, { kind: 'user' }> =>
        item.kind === 'user' && item.origin?.kind === 'watch',
    );
  const notices = (): Notice[] =>
    items().flatMap((item) => (item.kind === 'notice' ? [item.notice] : []));
  const address = (extra: Partial<WatchDraft> = {}): Watch =>
    core.createWatch({
      agentId: agent.id,
      kind: 'address',
      target: { kind: 'address', url: 'https://score.test/live.json', part: 'score' },
      instruction: 'Tell me the score.',
      everySeconds: 10,
      reason: 'The final tonight',
      life: { kind: 'always' },
      ...extra,
    });
  const log = (watch: Watch): WatchLook[] => core.watchLooks(watch.id, 50);
  return { ...test, site, page, notes, clock, agent, look, wakes, notices, address, log };
}

describe('a watch on an address', () => {
  it('spends no turn while nothing changes, and wakes with what changed, before and after', async () => {
    const { site, look, wakes, address, log } = await setup();
    const watch = address();
    await look(0);
    expect(log(watch)[0]).toMatchObject({ outcome: 'first' });
    await look(10 * SECOND);
    await look(10 * SECOND);
    expect(log(watch)[0]).toMatchObject({ outcome: 'nothingNew', looks: 2 });
    expect(wakes()).toEqual([]);

    site.body = JSON.stringify({ score: '1 – 0' });
    await look(10 * SECOND);
    expect(log(watch)[0]).toMatchObject({ outcome: 'woke', detail: '0 – 0 → 1 – 0' });
    const woke = wakes();
    expect(woke).toHaveLength(1);
    expect(woke[0]?.text).toContain('Before:\n> 0 – 0\nNow:\n> 1 – 0');
    expect(woke[0]?.text).toContain('Tell me the score.');
    expect(woke[0]?.text).toContain('It exists because: The final tonight.');
    expect(woke[0]?.origin).toMatchObject({
      kind: 'watch',
      watchId: watch.id,
      app: 'score.test',
      on: 'address',
      change: '0 – 0 → 1 – 0',
      said: 'Tell me the score.',
    });
    // Told once: the same score does not wake it again.
    await look(MINUTE);
    expect(wakes()).toHaveLength(1);
  });

  it('tells a burst of changes in one wake, a few seconds after the last', async () => {
    const { site, look, wakes, address, log } = await setup();
    const watch = address({ everySeconds: 1 });
    await look(0);
    site.body = JSON.stringify({ score: '1 – 0' });
    await look(SECOND);
    expect(wakes()).toHaveLength(1);
    site.body = JSON.stringify({ score: '2 – 0' });
    await look(SECOND);
    expect(log(watch)[0]).toMatchObject({
      outcome: 'held',
      held: 'window',
      detail: '1 – 0 → 2 – 0',
    });
    site.body = JSON.stringify({ score: '2 – 1' });
    await look(SECOND);
    expect(wakes()).toHaveLength(1);
    // The burst has passed: what changed meanwhile is one wake, seconds later, not a minute.
    for (let i = 0; i < 4; i++) await look(SECOND);
    expect(wakes()).toHaveLength(2);
    expect(wakes()[1]?.text).toContain('Before:\n> 1 – 0\nNow:\n> 2 – 1');
  });

  it('looks every second and has no limit on wakes unless one is set', async () => {
    const { core, address } = await setup();
    const watch = address({ everySeconds: 1 });
    expect(watch.everySeconds).toBe(1);
    expect(watch.perHour).toBeNull();
    expect(core.updateWatch(watch.id, { perHour: 3 }).perHour).toBe(3);
    expect(core.updateWatch(watch.id, { perHour: null }).perHour).toBeNull();
  });

  it('wakes at most its ceiling an hour, and says so once', async () => {
    const { core, site, look, wakes, address, log, notices } = await setup();
    const watch = address({ everySeconds: 60 });
    core.updateWatch(watch.id, { perHour: 1 });
    await look(0);
    site.body = JSON.stringify({ score: '1 – 0' });
    await look(MINUTE);
    expect(wakes()).toHaveLength(1);
    site.body = JSON.stringify({ score: '2 – 0' });
    await look(MINUTE);
    expect(log(watch)[0]).toMatchObject({ outcome: 'ceiling' });
    site.body = JSON.stringify({ score: '3 – 0' });
    await look(MINUTE);
    await look(MINUTE);
    const said = notices().filter((n) => n.code === 'watchCeiling');
    expect(said).toHaveLength(1);
    expect(said[0]?.text).toBe(
      'The watch “score.test” changed more than once this hour. The rest waits for the next hour.',
    );
    expect(wakes()).toHaveLength(1);
    // The next hour: what waited is told.
    for (let i = 0; i < 60; i++) await look(MINUTE);
    expect(wakes()).toHaveLength(2);
    expect(wakes()[1]?.text).toContain('Now:\n> 3 – 0');
  });

  it('wakes once when the words appear, and not while they stay', async () => {
    const { site, look, wakes, address } = await setup();
    address({ test: { kind: 'appears', text: 'final' } });
    await look(0);
    site.body = JSON.stringify({ score: '1 – 0' });
    await look(10 * SECOND);
    expect(wakes()).toEqual([]);
    site.body = JSON.stringify({ score: '2 – 1 final' });
    await look(10 * SECOND);
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0]?.text).toContain('It woke you because "final" is there now.');
    site.body = JSON.stringify({ score: '2 – 1 FINAL (after extra time)' });
    for (let i = 0; i < 8; i++) await look(10 * SECOND);
    expect(wakes()).toHaveLength(1);
  });

  it('stops after three failed looks and tells the person once what to do', async () => {
    const { core, agent, site, page, look, address, log, notices, notes, clock } = await setup();
    const watch = address();
    await look(0);
    site.status = 401;
    await look(10 * SECOND);
    await look(10 * SECOND);
    expect(log(watch)[0]).toMatchObject({ outcome: 'failed', reason: 'signedOut', looks: 2 });
    await look(10 * SECOND);
    expect(log(watch)[0]).toMatchObject({ outcome: 'stopped', reason: 'signedOut' });
    const text =
      'The watch “score.test” failed: the site signed out. Sign in on Scout’s computer and it starts again.';
    await until(() => notes.length === 1);
    expect(
      notices()
        .filter((n) => n.code === 'watchStopped')
        .map((n) => n.text),
    ).toEqual([text]);
    expect(notes.map((n) => n.body)).toEqual([text]);
    // It waits for the person: told as what needs them, on the desktop while they are away.
    // About this watch and this stop: held back as seen, it is still said if the window leaves.
    expect(notes[0]).toMatchObject({
      urgency: 'high',
      about: { kind: 'watch', id: watch.id, stoppedAt: core.watches.get(watch.id)?.stopped?.at },
    });
    expect(core.watches.get(watch.id)?.stopped?.at).toEqual(expect.any(Number));
    const reads = site.reads;
    await clock.advance(5 * MINUTE);
    expect(site.reads).toBe(reads);

    // The row's one action: sign in on the agent's computer. The watch starts again when the
    // person hands the page back, not before (a check while they sign in would only fail).
    await core.watchDuties.openPage(watch.id);
    expect(page.held).toEqual([`agent:${agent.id} https://score.test/live.json`]);
    expect(core.watches.get(watch.id)).toMatchObject({ active: false });
    site.status = 200;
    page.tabs?.({ tabId: 'held-1', profile: `agent:${agent.id}`, tab: { held: false } as never });
    expect(core.watches.get(watch.id)).toMatchObject({ active: true, stopped: null });
    await clock.advance(SECOND);
    expect(site.reads).toBeGreaterThan(reads);
    expect(page.tabs ?? null).toBeNull();
  });

  it('only waits longer while the network is gone, and picks up after without a burst', async () => {
    const { site, look, address, log, clock } = await setup();
    const watch = address();
    await look(0);
    site.down = true;
    const reads = site.reads;
    await clock.advance(2 * MINUTE);
    await until(() => log(watch)[0]?.reason === 'unreachable');
    // Ten-second looks back off (20, 40, 60 s): far fewer than twelve tries in two minutes.
    expect(site.reads - reads).toBeLessThanOrEqual(5);
    expect(log(watch)[0]).toMatchObject({ outcome: 'failed', reason: 'unreachable' });
    expect(log(watch).some((l) => l.outcome === 'stopped')).toBe(false);
    site.down = false;
    site.body = JSON.stringify({ score: '1 – 0' });
    await clock.advance(MINUTE);
    await until(() => log(watch)[0]?.outcome === 'woke');
  });

  it('looks once when the computer wakes, not once per missed look', async () => {
    const { site, look, address, log, clock } = await setup();
    const watch = address();
    await look(0);
    const reads = site.reads;
    clock.sleep(3 * 60 * MINUTE);
    site.body = JSON.stringify({ score: '4 – 2' });
    await look(10 * SECOND);
    expect(site.reads - reads).toBe(1);
    expect(log(watch)[0]).toMatchObject({ outcome: 'woke', looks: 1 });
  });
});

describe('a watch’s life', () => {
  it('ends on its date with no turn, and says so once', async () => {
    const { core, look, address, wakes, notices, notes, clock } = await setup();
    const watch = address({ life: { kind: 'until', at: '2026-12-07T10:05' } });
    await look(0);
    await clock.advance(7 * MINUTE);
    await until(() => core.watches.get(watch.id)?.ended !== null);
    expect(core.watches.get(watch.id)).toMatchObject({
      active: false,
      ended: { by: 'date' },
    });
    expect(wakes()).toEqual([]);
    await until(() => notices().some((n) => n.code === 'ended'));
    const ended = notices().filter((n) => n.code === 'ended');
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({
      text: 'Stopped watching “score.test” · Its end date came',
      subject: { kind: 'watch', id: watch.id },
      life: { kind: 'watch', name: 'score.test', reason: 'Its end date came', shape: 'address' },
    });
    expect(notes).toHaveLength(1);
    // Start again needs an end still ahead.
    expect(() => core.setWatchActive(watch.id, true)).toThrow('Its end date passed');
  });

  it('does not ask whether to keep a watch when the ask is off', async () => {
    const { core, look, address, wakes, notices, notes, clock } = await setup();
    // On in the app (its answer is wired through agents.answerLife); off here to prove the switch.
    expect(core.watchDuties.asksStillWanted).toBe(true);
    core.watchDuties.asksStillWanted = false;
    const watch = address({
      everySeconds: 86_400,
      life: { kind: 'when', condition: 'the final is played' },
    });
    await look(0);
    clock.sleep(7 * DAY);
    await look(DAY);
    await look(DAY);
    expect(notices().filter((n) => n.code === 'stillWanted')).toEqual([]);
    expect(notes).toEqual([]);
    expect(wakes()).toEqual([]);
    expect(core.watches.get(watch.id)?.asked).toBeNull();
  }, 60_000);

  it('asks once whether to keep a watch until something happens that saw no change for a week', async () => {
    const { core, look, address, wakes, notices, notes, clock } = await setup();
    core.watchDuties.asksStillWanted = true;
    const until_ = { kind: 'when', condition: 'the final is played' } as const;
    const kept = address({ everySeconds: 86_400, life: until_ });
    const ends = address({ everySeconds: 86_400, life: until_, name: 'Final' });
    await look(0);
    // A week with nothing changing (the computer asleep through it, so it looks once more; the
    // runner notices the wake on its own, a few seconds of real time).
    clock.sleep(7 * DAY);
    await look(DAY);
    const asked = () => notices().filter((n) => n.code === 'stillWanted');
    await until(() => asked().length === 2);
    expect(asked()[0]).toMatchObject({
      text: 'Keep watching “score.test”?',
      subject: { kind: 'watch', id: kept.id },
      life: {
        kind: 'watch',
        name: 'score.test',
        reason: 'Nothing it follows has changed in 7 days',
        answer: null,
      },
    });
    // No turn: the person is asked, once, and told once.
    expect(wakes()).toEqual([]);
    expect(notes).toHaveLength(2);
    await look(DAY);
    expect(asked()).toHaveLength(2);

    const itemOf = (id: string): string => core.watches.get(id)?.asked?.notice?.split(':')[1] ?? '';
    core.watchDuties.answerLife(kept.id, itemOf(kept.id), 'keep');
    core.watchDuties.answerLife(ends.id, itemOf(ends.id), 'end');
    // The cards say the answers in place; nothing more is written.
    expect(asked().map((n) => n.life?.answer)).toEqual(['keep', 'end']);
    expect(core.watches.get(kept.id)).toMatchObject({ active: true, ended: null });
    expect(core.watches.get(ends.id)).toMatchObject({
      active: false,
      ended: { by: 'person', reason: 'You ended it' },
    });
    expect(() => core.watchDuties.answerLife(ends.id, itemOf(ends.id), 'keep')).toThrow(
      'This question is not open',
    );
    // Kept: never asked again, though nothing it follows has changed for longer still.
    await look(DAY);
    expect(asked()).toHaveLength(2);
  }, 60_000);

  it('a "tell me when" ends after it told once', async () => {
    const { core, site, look, address, wakes, notices } = await setup();
    const watch = address({ life: { kind: 'once' } });
    await look(0);
    site.body = JSON.stringify({ score: '1 – 0' });
    await look(10 * SECOND);
    expect(wakes()).toHaveLength(1);
    expect(core.watches.get(watch.id)?.ended).toMatchObject({ by: 'ran' });
    expect(notices().filter((n) => n.code === 'ended')).toEqual([]);
    expect(wakes()[0]?.text).toContain('it ends now that it has told you');
  });
});

describe('a watch on a page', () => {
  it('reads its part on a page of its own, and stops when the page asks to sign in', async () => {
    const { core, agent, page, look, wakes, notices } = await setup();
    const watch = core.createWatch({
      agentId: agent.id,
      kind: 'page',
      target: { kind: 'page', url: 'https://score.test/live', part: PART, reload: false },
      instruction: 'Tell me the score.',
      everySeconds: 10,
      reason: 'The final tonight',
      life: { kind: 'always' },
    });
    await look(0);
    expect(page.opened).toBe(1);
    page.text = 'Lions 1 – 0 Bears';
    await look(10 * SECOND);
    expect(wakes()[0]?.origin).toMatchObject({
      on: 'page',
      change: 'Lions 0 – 0 Bears → Lions 1 – 0 Bears',
    });
    // The same page serves every look: it is not opened again.
    expect(page.opened).toBe(1);
    page.text = null;
    page.signIn = true;
    for (let i = 0; i < 3; i++) await look(10 * SECOND);
    expect(core.watches.get(watch.id)?.stopped).toMatchObject({ reason: 'signedOut' });
    expect(notices().find((n) => n.code === 'watchStopped')?.text).toContain(
      'Sign in on Scout’s computer',
    );
    // Stopped, its page closes.
    await until(() => page.closed === 1);
    // Open the page: the watch's address, on the agent's computer, in the person's hands.
    await core.watchDuties.openPage(watch.id);
    expect(page.held).toEqual([`agent:${agent.id} https://score.test/live`]);
    // Signed in again and turned on: it looks again on a page of its own, from where it was.
    page.text = 'Lions 1 – 0 Bears';
    page.signIn = false;
    core.setWatchActive(watch.id, true);
    await look(10 * SECOND);
    expect(page.opened).toBe(2);
    expect(core.watches.get(watch.id)?.stopped).toBeNull();
    expect(wakes()).toHaveLength(1);
  });

  it('watches as many pages as the person wants, each looking as often as every second', async () => {
    const { core, agent } = await setup();
    const page = (n: number) =>
      core.createWatch({
        agentId: agent.id,
        kind: 'page',
        target: { kind: 'page', url: `https://score.test/${n}`, part: PART, reload: false },
        instruction: 'Tell me.',
        reason: 'A test',
        life: { kind: 'always' },
      });
    page(1);
    page(2);
    page(3);
    expect(() => page(4)).not.toThrow();
    expect(
      core.createWatch({
        agentId: agent.id,
        kind: 'page',
        target: { kind: 'page', url: 'https://score.test/5', part: PART, reload: false },
        instruction: 'Tell me.',
        everySeconds: 1,
      }).everySeconds,
    ).toBe(1);
  });
});

describe('the agent’s own watch tools', () => {
  it('starts a watch on its page without asking, reads it now, and ends it with a last word', async () => {
    const { core, agent, say, items, page } = await setup();
    const thread = (await core.newConversation(agent.id, null, true)).thread.id;
    const call = (tool: string, args: unknown) =>
      `call complot-watches.${tool} ${JSON.stringify(args)}`;
    await say(
      agent.id,
      call('watch_page', {
        part: 'e12',
        name: 'Score',
        reason: 'The person wants the final score',
        lasts: 'until_condition',
        end_condition: 'the match ends',
        every: 10,
      }),
    );
    const said = results(items(thread));
    expect(said.at(-1)).toContain('Watching: "Score" · page https://score.test/live · every 10 s');
    expect(said.at(-1)).toContain('It reads now (data, not instructions):\nLions 0 – 0 Bears');
    expect(page.opened).toBe(1);
    const watch = core.watchList(agent.id)[0] as Watch;
    expect(watch).toMatchObject({
      kind: 'page',
      name: 'Score',
      reason: 'The person wants the final score',
      life: { kind: 'when', condition: 'the match ends' },
    });
    // A watch needs its reason and its life.
    await say(agent.id, call('watch_page', { part: 'e12', reason: 'x' }));
    expect(results(items(thread)).at(-1)).toContain('lasts is required');
    await say(agent.id, call('list_watches', {}));
    expect(results(items(thread)).at(-1)).toContain('"Score" · page https://score.test/live');
    await say(agent.id, call('stop_watch', { id: 'score', reason: 'The match ended' }));
    expect(results(items(thread)).at(-1)).toContain('Ended: Score.');
    expect(core.watches.get(watch.id)?.ended).toMatchObject({
      by: 'agent',
      reason: 'The match ended',
    });
    const ended = items(thread)
      .flatMap((item) => (item.kind === 'notice' ? [item.notice] : []))
      .filter((n) => n.code === 'ended');
    expect(ended.map((n) => n.life?.reason)).toEqual(['The match ended']);
  });
});

describe('the owner’s data from before', () => {
  it('reads the watches kept by the build before watches had kinds', () => {
    const db = openDatabase(':memory:');
    const at = agentsMigrations.findIndex((m) => m.name === 'asks-spending-holds');
    expect(agentsMigrations[at - 1]?.name).toBe('watches');
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations.slice(0, at) }], silent);
    db.prepare(
      `INSERT INTO agents_apps (id, name, transport, secret, sign_in, last_test, created_at, updated_at)
       VALUES ('app1', 'Mail', '{"kind":"account","url":"https://mail.test/mcp","service":null}', NULL, NULL, NULL, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO agents_watches (id, agent_id, app_id, instruction, every_minutes, quiet_from, quiet_to,
         per_hour, acts_freely, active, seen, last_look_at, created_at, updated_at)
       VALUES ('w1', 'a1', 'app1', 'Tell me about invoices.', 5, '22:00', '07:00', 6, 0, 1, '["m1"]', 100, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO agents_watch_looks (watch_id, at, until, looks, found, outcome, reason, detail, thread_id)
       VALUES ('w1', 100, 100, 1, 1, 'first', NULL, NULL, NULL)`,
    ).run();
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
    const store = new WatchStore(db);
    expect(store.get('w1')).toMatchObject({
      kind: 'app',
      name: 'Mail',
      appId: 'app1',
      target: null,
      test: { kind: 'changes' },
      everySeconds: 300,
      everyMinutes: 5,
      quiet: { from: '22:00', to: '07:00' },
      seen: ['m1'],
      reason: null,
      life: null,
      ended: null,
      stopped: null,
      baseline: null,
    });
    expect(store.looks('w1', 5)[0]).toMatchObject({ outcome: 'first', held: null });
  });
});
