import { afterEach, describe, expect, it } from 'vitest';
import {
  type ShopifyStandIn,
  type StandInStoreOptions,
  startShopifyStandIn,
} from '../../../scripts/lib/standin-shopify';
import type { AgentDraft, AppStoreResult } from '../../shared/agents';
import { catalogApp, wayOf } from '../../shared/app-catalog';
import { connectStore, type StoreGiven, type StoreTarget } from './app-stores';
import { SHOPIFY_TOOLS, SHOPIFY_VERSION, storeDomain } from './shopify';
import { makeCore, results } from './testing';

/**
 * A store connected through the app's own connector, against a stand-in of
 * Shopify's Admin API: what the person gives is checked first and kept only
 * if the store took it, sealed; each refusal comes back as one reason; the
 * tools are only those the app may use; a change asks first. Every store,
 * client ID, secret and token here is invented for the test.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const DOMAIN = 'harbor-goods.myshopify.com';
const CLIENT = 'invented-client-3c19';
const SECRET = 'invented-secret-a7e2';
const OLD_TOKEN = 'invented-token-old-55d0';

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

async function stand(stores: readonly StandInStoreOptions[]): Promise<ShopifyStandIn> {
  const s = await startShopifyStandIn(stores);
  cleanup.push(() => s.close());
  return s;
}

async function setup(server: ShopifyStandIn, waits: number[] = []) {
  const test = await makeCore({
    storeOrigin: (domain) => `${server.origin}/store/${domain}`,
    storeSleep: async (ms) => {
      waits.push(ms);
    },
    keyCheckMs: 3000,
  });
  cleanup.push(test.dispose);
  return test;
}

type Test = Awaited<ReturnType<typeof setup>>;

function connect(test: Test, given: StoreGiven, target: StoreTarget = { service: 'shopify' }) {
  return connectStore(
    { apps: test.core.apps, accounts: test.core.accounts, now: Date.now },
    target,
    given,
    AbortSignal.timeout(10_000),
  );
}

/** Everything the host could leak a secret into: its rows, its events, the interface's list. */
function places(test: Test): string {
  return [
    JSON.stringify(test.harness.db.prepare('SELECT * FROM agents_apps').all()),
    JSON.stringify(test.events),
    JSON.stringify(test.core.apps.list()),
  ].join('\n');
}

const store = (extra: Partial<StandInStoreOptions> = {}): StandInStoreOptions => ({
  domain: DOMAIN,
  clientId: CLIENT,
  secret: SECRET,
  ...extra,
});

describe('Shopify in the catalogue', () => {
  it('connects as a store, through the app’s own connector, at a pinned API version', () => {
    const shopify = catalogApp('shopify');
    expect(shopify).not.toBeNull();
    if (shopify === null) return;
    expect(wayOf(shopify)).toBe('store');
    expect(shopify.store?.page).toBe('https://dev.shopify.com/dashboard/');
    expect(SHOPIFY_VERSION).toBe('2026-10');
    expect(SHOPIFY_TOOLS.length).toBeLessThanOrEqual(12);
  });

  it('reads a store’s address from what a person would paste', () => {
    expect(storeDomain('harbor-goods')).toBe(DOMAIN);
    expect(storeDomain(' Harbor-Goods.myshopify.com ')).toBe(DOMAIN);
    expect(storeDomain('https://harbor-goods.myshopify.com/admin')).toBe(DOMAIN);
    expect(storeDomain('https://admin.shopify.com/store/harbor-goods/orders')).toBe(DOMAIN);
    expect(storeDomain('harbor-goods.com')).toBeNull();
    expect(storeDomain('https://evil.example/harbor-goods.myshopify.com')).toBeNull();
    expect(storeDomain('')).toBeNull();
  });
});

describe('a store connected with its app’s client ID and secret', () => {
  it('checks them first, keeps the secret sealed, and offers every tool its scopes allow', async () => {
    const server = await stand([store()]);
    const test = await setup(server);
    const done = await connect(test, { store: 'harbor-goods', clientId: CLIENT, secret: SECRET });
    expect(done.failed).toBeNull();
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(app.transport).toMatchObject({
      kind: 'key',
      service: 'shopify',
      url: `https://${DOMAIN}`,
      clientId: CLIENT,
    });
    expect(app.signIn).toMatchObject({ state: 'connected', hosts: [DOMAIN] });
    expect(app.lastTest?.tools).toEqual([...SHOPIFY_TOOLS]);
    // The secret is sealed; neither it nor a token is in a row, an event or the list.
    const text = places(test);
    expect(text).not.toContain(SECRET);
    for (const token of server.issued) expect(text).not.toContain(token);
  });

  it('acts only through the hub: reads say how many, a change asks first and does what the person says', async () => {
    const server = await stand([store()]);
    const test = await setup(server);
    const { core, say, items, sessions } = test;
    const agent = await core.create(draft('Shopkeeper'));
    const done = await connect(test, { store: DOMAIN, clientId: CLIENT, secret: SECRET });
    const app = done.app;
    if (app === null) throw new Error('not connected');
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);

    await say(agent.id, 'call app-shopify.list_orders {"query":"fulfillment_status:unfulfilled"}');
    const threadId = core.require(agent.id).mainThreadId as string;
    const read = JSON.parse((results(items(threadId)).at(-1) ?? '').replace(/^[^\n]*\n/, '')) as {
      orders: { name: string }[];
    };
    expect(read.orders.map((order) => order.name)).toEqual(['#1004', '#1003', '#1002']);

    // A change asks first; denied, nothing changes.
    const asked: string[] = [];
    let off = answer(sessions, 'deny', asked);
    await say(
      agent.id,
      'call app-shopify.set_price {"variant_id":"gid://shopify/ProductVariant/91001","price":"36.00"}',
    );
    off();
    expect(asked).toHaveLength(1);
    expect(server.state(DOMAIN).products[0]?.variants[0]?.price).toBe('34.00');

    // Allowed, it changes.
    off = answer(sessions, 'allow', asked);
    await say(
      agent.id,
      'call app-shopify.set_price {"variant_id":"gid://shopify/ProductVariant/91001","price":"36.00"}',
    );
    expect(server.state(DOMAIN).products[0]?.variants[0]?.price).toBe('36.00');

    // Stock set against what was read: a stale count changes nothing and says so.
    await say(
      agent.id,
      'call app-shopify.set_stock {"variant_id":"gid://shopify/ProductVariant/91001","location_id":"gid://shopify/Location/71001","quantity":20,"current":7}',
    );
    expect(results(items(threadId)).at(-1)).toContain('The stock changed since it was read');
    expect(
      server
        .state(DOMAIN)
        .stock.get('gid://shopify/InventoryItem/61001|gid://shopify/Location/71001'),
    ).toBe(12);
    await say(
      agent.id,
      'call app-shopify.set_stock {"variant_id":"gid://shopify/ProductVariant/91001","location_id":"gid://shopify/Location/71001","quantity":20,"current":12}',
    );
    expect(
      server
        .state(DOMAIN)
        .stock.get('gid://shopify/InventoryItem/61001|gid://shopify/Location/71001'),
    ).toBe(20);

    // Fulfilling closes what was open of the order; the customer is not emailed unless asked.
    await say(agent.id, 'call app-shopify.fulfil_order {"order_id":"gid://shopify/Order/51004"}');
    expect(server.state(DOMAIN).orders[0]?.fulfilment).toBe('FULFILLED');
    off();
    expect(asked).toHaveLength(5);
    expect(asked[0]).toBe('Let Shopify set price?');
    // A token was traded for the check and one for the calls, then reused; the thread holds data only.
    expect(server.issued).toHaveLength(2);
    expect(JSON.stringify(items(threadId))).not.toContain(SECRET);
    for (const token of server.issued) expect(JSON.stringify(items(threadId))).not.toContain(token);
  });

  it('says each refusal once, with what to do, and keeps nothing', async () => {
    const server = await stand([
      store(),
      store({ domain: 'not-installed.myshopify.com', installed: false }),
      store({ domain: 'other-org.myshopify.com', sameOrg: false }),
    ]);
    const test = await setup(server);
    const tries: [StoreGiven, AppStoreResult['failed']][] = [
      [{ store: DOMAIN, clientId: 'invented-unknown', secret: SECRET }, 'unknownClient'],
      [{ store: DOMAIN, clientId: CLIENT, secret: 'invented-wrong' }, 'wrongSecret'],
      [{ store: 'not-installed', clientId: CLIENT, secret: SECRET }, 'notInstalled'],
      [{ store: 'other-org', clientId: CLIENT, secret: SECRET }, 'otherOrg'],
      [{ store: 'no-such-store', clientId: CLIENT, secret: SECRET }, 'noStore'],
    ];
    for (const [given, reason] of tries) {
      const result = await connect(test, given);
      expect(result).toEqual({ app: null, failed: reason, detail: null });
    }
    expect(test.core.apps.list()).toEqual([]);
    expect(places(test)).not.toContain('invented-wrong');
  });
});

describe('a store connected with an older app’s access token', () => {
  it('takes the token, refuses a wrong one, and lapses when the store stops taking it', async () => {
    const server = await stand([{ domain: DOMAIN, token: OLD_TOKEN }]);
    const test = await setup(server);
    const wrong = await connect(test, { store: DOMAIN, token: 'invented-token-wrong' });
    expect(wrong).toEqual({ app: null, failed: 'refused', detail: null });

    const done = await connect(test, { store: DOMAIN, token: OLD_TOKEN });
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(app.transport).not.toHaveProperty('clientId');
    expect(places(test)).not.toContain(OLD_TOKEN);

    const agent = await test.core.create(draft('Shopkeeper'));
    test.core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    server.revokeTokens(DOMAIN);
    await test.say(agent.id, 'call app-shopify.list_products {}');
    const threadId = test.core.require(agent.id).mainThreadId as string;
    expect(results(test.items(threadId)).at(-1)).toContain('Shopify stopped letting the app in');
    expect(test.core.apps.get(app.id)?.signIn?.state).toBe('lapsed');
  });
});

describe('what a store’s app may use', () => {
  it('offers only the tools its scopes allow, and refuses an app that may use none', async () => {
    const server = await stand([
      store({ scopes: ['read_orders'] }),
      store({ domain: 'bare.myshopify.com', scopes: ['read_themes'] }),
    ]);
    const test = await setup(server);
    const none = await connect(test, { store: 'bare', clientId: CLIENT, secret: SECRET });
    expect(none).toEqual({ app: null, failed: 'noScope', detail: null });

    const done = await connect(test, { store: DOMAIN, clientId: CLIENT, secret: SECRET });
    expect(done.app?.lastTest?.tools).toEqual(['list_orders', 'get_order']);

    // A scope taken back after the tools were offered: the call says which scope, in words.
    const app = done.app;
    if (app === null) throw new Error('not connected');
    const agent = await test.core.create(draft('Shopkeeper'));
    test.core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    await test.say(agent.id, 'call app-shopify.get_order {"id":"51001"}');
    server.grant(DOMAIN, ['read_products']);
    await test.say(agent.id, 'call app-shopify.list_orders {}');
    const threadId = test.core.require(agent.id).mainThreadId as string;
    expect(results(test.items(threadId)).at(-1)).toContain('read_orders');
  });
});

describe('a store that asks to slow down', () => {
  it('waits by itself for a short wait, says how long for a long one, and refuses to connect while busy', async () => {
    const server = await stand([store()]);
    const waits: number[] = [];
    const test = await setup(server, waits);
    server.throttle(1, 500);
    const done = await connect(test, { store: DOMAIN, clientId: CLIENT, secret: SECRET });
    expect(done.failed).toBeNull();
    expect(waits).toEqual([1000]);

    const app = done.app;
    if (app === null) throw new Error('not connected');
    const agent = await test.core.create(draft('Shopkeeper'));
    test.core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    server.throttle(1, 9000);
    await test.say(agent.id, 'call app-shopify.list_locations {}');
    const threadId = test.core.require(agent.id).mainThreadId as string;
    expect(results(test.items(threadId)).at(-1)).toContain(
      'Shopify asked to slow down. Try again in 9 seconds.',
    );
    expect(test.core.apps.get(app.id)?.signIn?.state).toBe('connected');

    // While the store is busy, connecting again keeps what worked and says so.
    server.throttle(1, 9000);
    const busy = await connect(
      test,
      { store: DOMAIN, clientId: CLIENT, secret: SECRET },
      { id: app.id },
    );
    expect(busy.failed).toBe('busy');
    expect(busy.app?.signIn?.state).toBe('connected');
  });
});

/** Answers every approval in the threads with this choice; returns the way to stop. */
function answer(
  sessions: Test['sessions'],
  choiceId: 'allow' | 'deny',
  asked: string[],
): () => void {
  return sessions.subscribe((event) => {
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      if (op.item.request.state !== 'pending' || op.item.request.type !== 'approval') continue;
      asked.push(op.item.request.title);
      const requestId = op.item.request.id;
      setTimeout(() =>
        sessions.answer({
          threadId: event.threadId,
          requestId,
          answer: { choiceId, text: null, picks: {} },
        }),
      );
    }
  });
}
