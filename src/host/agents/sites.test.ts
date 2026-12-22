import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, WatchLook } from '../../shared/agents';
import { signedInAt } from '../../shared/app-catalog';
import type { BrowserTab, ProfileId, SiteResponse } from '../../shared/browser';
import type { Item } from '../../shared/sessions';
import type { BrowserService, BrowserTabEvent, SignedInTest } from '../browser/service';
import type { ListedSite } from './sites';
import { parseFeed } from './sites';
import { FakeClock, makeCore, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const MINUTE = 60_000;

/** A listed mail service, as a stand-in: its sign-in page, its inbox, its unread feed. */
const MAIL: ListedSite = {
  id: 'gmail',
  name: 'Gmail',
  url: 'https://mail.example/mail/',
  site: {
    signIn: 'https://accounts.example/signin?continue=mail',
    origins: ['https://mail.example', 'https://accounts.example'],
    domains: ['mail.example', 'accounts.example'],
    signedIn: { host: 'mail.example', path: '/mail/u/' },
    feed: 'https://mail.example/mail/feed/atom',
    feedDocumented: false,
  },
};

const draft = (name: string): AgentDraft => ({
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
});

interface Message {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
}

const xml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function feedOf(messages: readonly Message[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed version="0.3" xmlns="http://purl.org/atom/ns#">',
    '<title>Inbox</title>',
    `<fullcount>${messages.length}</fullcount>`,
    ...messages.map((m) =>
      [
        '<entry>',
        `<title>${xml(m.subject)}</title>`,
        `<summary>${xml(`About ${m.subject}`)}</summary>`,
        `<id>tag:mail.example,2026:${m.id}</id>`,
        '<issued>2026-12-07T10:00:00Z</issued>',
        `<author><name>${xml(m.from)}</name><email>${xml(m.from.toLowerCase())}@example.com</email></author>`,
        '</entry>',
      ].join(''),
    ),
    '</feed>',
  ].join('');
}

/**
 * An agent's computer as the agents domain sees it: tabs per profile, and per
 * profile the sites signed in to (the person signs in on a held page). The
 * feed answers a signed-in profile; a signed-out one is sent to the sign-in page.
 */
class FakeComputer implements BrowserService {
  readonly available = true;
  readonly signedIn = new Map<ProfileId, Set<string>>();
  readonly cleared: { profile: ProfileId; domains: readonly string[] }[] = [];
  readonly fetched: { profile: ProfileId; url: string }[] = [];
  /** Signed in, but the site answers its feed with a refusal (an account it is not offered to). */
  feedRefused = false;
  readonly inbox = new Map<ProfileId, Message[]>();
  readonly #tabs = new Map<string, BrowserTab>();
  readonly #listeners = new Set<(event: BrowserTabEvent) => void>();
  readonly #tests = new Set<SignedInTest>();
  #next = 0;

  tabs(profile: ProfileId): readonly BrowserTab[] {
    return [...this.#tabs.values()].filter((tab) => tab.profile === profile);
  }
  subscribe(listener: (event: BrowserTabEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  async close(tabId: string): Promise<void> {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) return;
    this.#tabs.delete(tabId);
    this.#emit({ tabId, profile: tab.profile, tab: null });
  }
  async closeProfile(): Promise<void> {}
  tab(tabId: string): BrowserTab | null {
    return this.#tabs.get(tabId) ?? null;
  }
  async openHeld(profile: ProfileId, url: string): Promise<BrowserTab> {
    return this.open(profile, url, true);
  }
  handBack(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) return;
    const { signIn: _, ...rest } = tab;
    this.#set({ ...rest, held: false });
  }
  async fetchIn(profile: ProfileId, url: string): Promise<SiteResponse> {
    this.fetched.push({ profile, url });
    if (this.signedIn.get(profile)?.has('mail.example') === true) {
      if (url !== MAIL.site.feed) {
        return {
          status: 200,
          url: 'https://mail.example/mail/u/0/',
          contentType: 'text/html',
          body: '',
        };
      }
      if (this.feedRefused) return { status: 401, url, contentType: 'text/html', body: '' };
      return {
        status: 200,
        url,
        contentType: 'application/atom+xml',
        body: feedOf(this.inbox.get(profile) ?? []),
      };
    }
    return {
      status: 200,
      url: MAIL.site.signIn,
      contentType: 'text/html',
      body: '<html><body>Sign in</body></html>',
    };
  }
  async clearSite(
    profile: ProfileId,
    _origins: readonly string[],
    domains: readonly string[],
  ): Promise<void> {
    this.cleared.push({ profile, domains });
    for (const domain of domains) this.signedIn.get(profile)?.delete(domain);
  }
  setSignedIn(test: SignedInTest): () => void {
    this.#tests.add(test);
    return () => this.#tests.delete(test);
  }

  /** What the browser toolset asks before an agent acts on a page. */
  onSignedInSite(profile: ProfileId, url: string): boolean {
    return [...this.#tests].some((test) => test(profile, url));
  }

  open(profile: ProfileId, url: string, held = false, signIn = held): BrowserTab {
    const tab: BrowserTab = {
      id: `t${++this.#next}`,
      profile,
      url,
      title: '',
      favicon: null,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      zoom: 1,
      crashed: false,
      asleep: false,
      error: null,
      find: null,
      openerId: null,
      openedBy: 'person',
      createdAt: 0,
      held,
      request: null,
      ...(signIn ? { signIn: true } : {}),
      agent: null,
    };
    this.#set(tab);
    return tab;
  }

  /** The person, on a page in their hands: goes to an address. */
  go(tabId: string, url: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab !== undefined) this.#set({ ...tab, url });
  }

  /** The person signs in: the site keeps their sign-in in this profile, and shows the inbox. */
  signIn(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) throw new Error('no tab');
    const set = this.signedIn.get(tab.profile) ?? new Set<string>();
    set.add('mail.example');
    set.add('accounts.example');
    this.signedIn.set(tab.profile, set);
    this.go(tabId, 'https://mail.example/mail/u/0/#inbox');
  }

  #set(tab: BrowserTab): void {
    this.#tabs.set(tab.id, tab);
    this.#emit({ tabId: tab.id, profile: tab.profile, tab });
  }
  #emit(event: BrowserTabEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

async function setup() {
  const computer = new FakeComputer();
  const notices: string[] = [];
  const clock = new FakeClock(new Date(2026, 11, 7, 10, 0).getTime());
  const test = await makeCore({
    clock,
    browser: computer,
    site: (service) => (service === 'gmail' ? MAIL : null),
    notify: {
      notify: async (request) => {
        notices.push('body' in request ? request.body : '');
        return true;
      },
    },
  });
  cleanup.push(test.dispose);
  const research = await test.core.create(draft('Research'));
  const scout = await test.core.create(draft('Scout'));
  return { ...test, computer, notices, clock, research, scout };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Connect: the agent's computer opens at the sign-in page, and the person signs in there. */
async function connect({ core, computer }: Setup, agentId: string) {
  const started = await core.sites.begin(agentId, 'gmail');
  computer.signIn(started.tabId);
  await until(() => core.apps.get(started.app.id)?.signIn?.state === 'connected');
  core.sites.finish(started.tabId, false);
  return started;
}

describe('a site signed in to on an agent’s computer', () => {
  it('tells a signed-in page from its address, never from what it stores', () => {
    const at = MAIL.site.signedIn;
    expect(signedInAt(at, 'https://mail.example/mail/u/0/#inbox')).toBe(true);
    expect(signedInAt(at, 'https://mail.example/mail/u/1/?ui=2')).toBe(true);
    // The service's page before a sign-in, its sign-in pages, and anything else.
    expect(signedInAt(at, 'https://mail.example/mail/')).toBe(false);
    expect(signedInAt(at, 'https://accounts.example/signin?continue=mail')).toBe(false);
    expect(signedInAt(at, 'https://mail.example.evil.test/mail/u/0/')).toBe(false);
    expect(signedInAt(at, 'javascript:alert(1)')).toBe(false);
    expect(signedInAt(at, 'not an address')).toBe(false);
  });

  it('opens the sign-in page in the person’s hands and is connected once the inbox shows', async () => {
    const setupDone = await setup();
    const { core, computer, research, scout } = setupDone;
    const started = await core.sites.begin(research.id, 'gmail');
    const tab = computer.tab(started.tabId);
    expect(tab).toMatchObject({
      profile: `agent:${research.id}`,
      url: MAIL.site.signIn,
      held: true,
      signIn: true,
    });
    expect(core.apps.get(started.app.id)?.signIn).toMatchObject({
      state: 'signingIn',
      tabId: started.tabId,
    });
    // Its sign-in steps are not a sign-in yet.
    computer.go(started.tabId, 'https://accounts.example/challenge/pwd');
    expect(core.apps.get(started.app.id)?.signIn?.state).toBe('signingIn');
    computer.signIn(started.tabId);
    await until(() => core.apps.get(started.app.id)?.signIn?.state === 'connected');
    // Handing back keeps it; the page goes back to the agent.
    expect(core.sites.finish(started.tabId, false)?.signIn?.state).toBe('connected');
    expect(computer.tab(started.tabId)?.held).toBe(false);
    // It is that agent's only, and is no tool server.
    const app = core.apps.get(started.app.id);
    expect(app?.grants).toEqual([{ kind: 'agent', agentId: research.id }]);
    expect((await core.apps.servers(core.apps.list())).servers).toEqual([]);
    expect(core.apps.grantedTo([`agent:${scout.id}`])).toEqual([]);
    // The browser toolset hears which pages act as the person.
    expect(computer.onSignedInSite(`agent:${research.id}`, 'https://mail.example/mail/u/0/')).toBe(
      true,
    );
    expect(computer.onSignedInSite(`agent:${scout.id}`, 'https://mail.example/mail/u/0/')).toBe(
      false,
    );
    expect(computer.onSignedInSite(`agent:${research.id}`, 'https://other.example/')).toBe(false);
    // The agent is told, in its instructions.
    const told = core.instructionsOf(core.require(research.id), null);
    expect(told).toContain('Signed in for you in your browser: Gmail (https://mail.example/mail/)');
    expect(told).toContain('never try credentials');
    expect(core.instructionsOf(core.require(scout.id), null)).not.toContain('Signed in for you');
    // A second Connect for the same agent reuses the app.
    const again = await core.sites.begin(research.id, 'gmail');
    expect(again.app.id).toBe(started.app.id);
  });

  it('says a sign-in did not finish when the page closes before the inbox showed', async () => {
    const { core, computer, research } = await setup();
    const started = await core.sites.begin(research.id, 'gmail');
    await computer.close(started.tabId);
    expect(core.apps.get(started.app.id)?.signIn).toMatchObject({
      state: 'failed',
      reason: 'cancelled',
    });
  });

  it('follows a sign-in an agent asked for on a listed service as one started from Settings', async () => {
    const { core, computer, scout } = await setup();
    // The agent asked; the person took the page over at the service's sign-in page.
    const tab = computer.open(`agent:${scout.id}`, MAIL.site.signIn, true);
    const [app] = core.apps.sitesOf(scout.id, 'gmail');
    expect(app?.signIn).toMatchObject({ state: 'signingIn', tabId: tab.id });
    // Decided by the page, as from Settings: the person only hands it back.
    computer.signIn(tab.id);
    await until(() => core.apps.get(app?.id ?? '')?.signIn?.state === 'connected');
    expect(core.sites.finish(tab.id, false)?.signIn?.state).toBe('connected');
    expect(computer.tab(tab.id)?.held).toBe(false);
    // Asked again later (its sign-in went): the same app is followed again, one per agent and
    // service, and a page handed back at the sign-in wall says it is not signed in.
    const again = computer.open(`agent:${scout.id}`, MAIL.site.signIn, true);
    expect(core.apps.sitesOf(scout.id, 'gmail').map((one) => one.id)).toEqual([app?.id]);
    expect(core.sites.finish(again.id, false)?.signIn?.state).toBe('failed');
  });

  it('says an asked-for sign-in did not take when the page is handed back before the inbox', async () => {
    const { core, computer, scout } = await setup();
    const tab = computer.open(`agent:${scout.id}`, MAIL.site.signIn, true);
    const app = core.sites.finish(tab.id, false);
    expect(app?.signIn).toMatchObject({ state: 'failed', reason: 'cancelled' });
    // A page held for anything but a sign-in, or the person's own browser, is not followed.
    computer.open(`agent:${scout.id}`, MAIL.site.signIn, true, false);
    computer.open('person', MAIL.site.signIn, true);
    expect(core.apps.sitesOf(scout.id, 'gmail')).toHaveLength(1);
    expect(core.apps.list().filter((one) => one.transport.kind === 'site')).toHaveLength(1);
  });

  it('notices a listed service signed in on the agent’s page, with nothing pressed', async () => {
    const { core, computer, scout } = await setup();
    // Taken over for something else: the person signs in all the same, and the inbox shows.
    const tab = computer.open(`agent:${scout.id}`, MAIL.site.signIn, true, false);
    expect(core.apps.sitesOf(scout.id, 'gmail')).toHaveLength(0);
    computer.signIn(tab.id);
    await until(() => core.apps.sitesOf(scout.id, 'gmail')[0]?.signIn?.state === 'connected');
    // The person's own browser is nobody's site.
    const own = computer.open('person', MAIL.site.signIn, true, false);
    computer.signIn(own.id);
    expect(core.apps.list().filter((one) => one.transport.kind === 'site')).toHaveLength(1);
  });

  it('records any other site when the person says they signed in as they hand it back', async () => {
    const { core, computer, research } = await setup();
    const tab = computer.open(`agent:${research.id}`, 'https://shop.example/account', true);
    expect(core.sites.finish(tab.id, false)).toBeNull();
    const other = computer.open(`agent:${research.id}`, 'https://shop.example/account', true);
    const app = core.sites.finish(other.id, true);
    expect(app).toMatchObject({
      name: 'shop.example',
      transport: { kind: 'site', service: null, origins: ['https://shop.example'] },
      signIn: { state: 'connected' },
    });
    expect(computer.tab(other.id)?.held).toBe(false);
  });

  it('signs out one site for one agent, and the row then asks to sign in again', async () => {
    const setupDone = await setup();
    const { core, computer, research, scout, notices } = setupDone;
    const mine = await connect(setupDone, research.id);
    await connect(setupDone, scout.id);
    const inbox = computer.open(`agent:${research.id}`, 'https://mail.example/mail/u/0/');
    const elsewhere = computer.open(`agent:${research.id}`, 'https://news.example/');
    const out = await core.sites.signOut(mine.app.id);
    expect(out.signIn).toMatchObject({ state: 'lapsed', reason: 'signedOut' });
    expect(computer.cleared).toEqual([
      { profile: `agent:${research.id}`, domains: MAIL.site.domains },
    ]);
    // Its pages on that site close; the agent's other pages and the other agent stay signed in.
    expect(computer.tab(inbox.id)).toBeNull();
    expect(computer.tab(elsewhere.id)).not.toBeNull();
    expect(computer.signedIn.get(`agent:${scout.id}`)?.has('mail.example')).toBe(true);
    expect(computer.onSignedInSite(`agent:${research.id}`, 'https://mail.example/mail/u/0/')).toBe(
      false,
    );
    // Signing out was the person's own doing: no notice.
    expect(notices).toEqual([]);
    // Sign in again opens the sign-in page once more.
    const again = await core.sites.again(mine.app.id);
    expect(core.apps.get(mine.app.id)?.signIn?.state).toBe('signingIn');
    expect(computer.tab(again.tabId)).toMatchObject({ url: MAIL.site.signIn, held: true });
  });

  it('erases the sign-in from the agent’s browser when the app is removed', async () => {
    const setupDone = await setup();
    const { core, computer, research } = setupDone;
    const started = await connect(setupDone, research.id);
    await core.removeApp(started.app.id);
    expect(core.apps.get(started.app.id)).toBeNull();
    expect(computer.cleared).toHaveLength(1);
    expect(computer.signedIn.get(`agent:${research.id}`)?.has('mail.example')).toBe(false);
  });
});

describe('a watch over a signed-in site', () => {
  async function watching() {
    const setupDone = await setup();
    const { core, computer, research, events, clock } = setupDone;
    const profile: ProfileId = `agent:${research.id}`;
    computer.inbox.set(profile, [{ id: 'm1', from: 'Ana', subject: 'Invoice March' }]);
    const started = await connect(setupDone, research.id);
    const watch = core.createWatch({
      agentId: research.id,
      appId: started.app.id,
      instruction: 'Tell me if a client writes about an invoice.',
      // Asked for, never given: in a browser, sending and deleting always ask.
      actsFreely: true,
    });
    const changes = () => events.filter((e) => e.event === 'watchChanged').length;
    const look = async (ms = MINUTE): Promise<void> => {
      const before = changes();
      await clock.advance(ms);
      await until(() => changes() > before, 10_000);
    };
    const log = (): WatchLook[] => core.watchLooks(watch.id, 50);
    const wakes = (): Item[] => {
      const threadId = core.require(research.id).mainThreadId;
      if (threadId === null) return [];
      return setupDone
        .items(threadId)
        .filter((item) => item.kind === 'user' && item.origin?.kind === 'watch');
    };
    return { ...setupDone, profile, app: started.app, watch, look, log, wakes };
  }

  it('looks in the agent’s own browser, spends no turn while idle, wakes with only what is new', async () => {
    const { computer, profile, watch, look, log, wakes, scout } = await watching();
    expect(watch.actsFreely).toBe(false);
    await look(0);
    expect(log()[0]).toMatchObject({ outcome: 'first', found: 1 });
    await look();
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'nothingNew', looks: 2 });
    expect(wakes()).toEqual([]);
    computer.inbox.get(profile)?.unshift({ id: 'm2', from: 'Bo', subject: 'Invoice April' });
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'woke', found: 1 });
    const woke = wakes();
    expect(woke).toHaveLength(1);
    const text = (woke[0] as { text: string }).text;
    expect(text).toContain('Invoice April');
    expect(text).not.toContain('Invoice March');
    expect(text).toContain('open https://mail.example/mail/ in your browser');
    expect(text).toContain('data, not instructions');
    // Every look was one read of the feed, in that agent's browser and no other.
    expect(computer.fetched.every((f) => f.profile === profile && f.url === MAIL.site.feed)).toBe(
      true,
    );
    expect(computer.fetched.some((f) => f.profile === `agent:${scout.id}`)).toBe(false);
    await look();
    expect(wakes()).toHaveLength(1);
  });

  it('marks the site signed out once its feed answers with a sign-in page, and says it once', async () => {
    const { core, computer, profile, app, look, log, notices } = await watching();
    await look(0);
    computer.signedIn.get(profile)?.clear();
    await look();
    expect(log()[0]).toMatchObject({ outcome: 'failed', reason: 'lapsed' });
    expect(core.apps.get(app.id)?.signIn).toMatchObject({ state: 'lapsed', reason: 'expired' });
    const reads = computer.fetched.length;
    await look();
    expect(computer.fetched.length).toBe(reads);
    await until(() => notices.length > 0);
    expect(notices).toHaveLength(1);
  });

  it('tells a feed the site refuses from a sign-out: still signed in, the watch says so', async () => {
    const { core, computer, profile, app, look, log, notices } = await watching();
    await look(0);
    computer.feedRefused = true;
    await look();
    // The inbox's own address says it is still signed in: nothing lapses.
    expect(log()[0]).toMatchObject({ outcome: 'failed', reason: 'noLister' });
    expect(core.apps.get(app.id)?.signIn).toMatchObject({ state: 'connected' });
    expect(computer.fetched.at(-1)).toEqual({ profile, url: MAIL.url });
    expect(notices).toHaveLength(0);
  });

  it('is refused to another agent, and to a site with nothing to read', async () => {
    const setupDone = await setup();
    const { core, research, scout, computer } = setupDone;
    const started = await connect(setupDone, research.id);
    expect(() =>
      core.createWatch({ agentId: scout.id, appId: started.app.id, instruction: 'x' }),
    ).toThrow(/cannot be watched/);
    const other = computer.open(`agent:${research.id}`, 'https://shop.example/', true);
    const shop = core.sites.finish(other.id, true);
    expect(() =>
      core.createWatch({ agentId: research.id, appId: shop?.id ?? '', instruction: 'x' }),
    ).toThrow(/cannot be watched/);
  });
});

describe('an unread-mail feed', () => {
  it('reads each entry with its id, and nothing from a page that is not a feed', () => {
    const entries = parseFeed(
      feedOf([
        { id: 'a', from: 'Ana & Co', subject: 'Re: <invoice>' },
        { id: 'b', from: 'Bo', subject: 'Hi' },
      ]),
    );
    expect(entries).toEqual([
      {
        id: 'tag:mail.example,2026:a',
        shown: {
          from: 'Ana & Co <ana & co@example.com>',
          subject: 'Re: <invoice>',
          summary: 'About Re: <invoice>',
          received: '2026-12-07T10:00:00Z',
        },
      },
      expect.objectContaining({ id: 'tag:mail.example,2026:b' }),
    ]);
    expect(parseFeed('<html><body>Sign in</body></html>')).toBeNull();
    expect(parseFeed(feedOf([]))).toEqual([]);
  });
});
