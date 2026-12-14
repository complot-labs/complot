/**
 * TEST ONLY, never packaged: a stand-in for Shopify's Admin API, on 127.0.0.1,
 * serving invented stores under `/store/<domain>`. Nothing here is a real
 * store, order, customer or credential: everything is made up at start and
 * kept in memory.
 *
 * It answers as Shopify's own pages say Shopify does (read 2026-12-14):
 *   - the token address `/admin/oauth/access_token` takes the client
 *     credentials grant and answers `{ access_token, scope, expires_in }`,
 *     or `Oauth error <code>: …` for application_cannot_be_found,
 *     app_not_installed and shop_not_permitted. A wrong secret's answer is
 *     not on Shopify's pages: here it is a 400 `invalid_client`;
 *   - `/admin/api/2026-10/graphql.json` reads `X-Shopify-Access-Token`
 *     (401 when it does not know it) and answers 200 with `data`, or with
 *     `errors` whose code is THROTTLED (and its cost) or ACCESS_DENIED;
 *   - a store that does not exist answers 404.
 * It reads the operation by its name (the connector names every one), not by
 * parsing GraphQL.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const SHOPIFY_ALL_SCOPES = [
  'read_orders',
  'write_products',
  'read_customers',
  'write_inventory',
  'read_locations',
  'write_merchant_managed_fulfillment_orders',
] as const;

export interface StandInStoreOptions {
  /** `<name>.myshopify.com` */
  readonly domain: string;
  /** The app made in the Dev Dashboard for it (client ID and secret). */
  readonly clientId?: string;
  readonly secret?: string;
  /** The access token of an app made in the store's admin before 2026. */
  readonly token?: string;
  /** What the app may use (default: everything the connector uses). */
  readonly scopes?: readonly string[];
  /** `false`: the app is not installed on the store. */
  readonly installed?: boolean;
  /** `false`: the app and the store are in two organizations. */
  readonly sameOrg?: boolean;
}

interface Variant {
  id: string;
  title: string;
  sku: string;
  price: string;
  compareAtPrice: string | null;
  item: string;
}
interface Product {
  id: string;
  title: string;
  status: string;
  vendor: string;
  productType: string;
  tags: string[];
  descriptionHtml: string;
  variants: Variant[];
}
interface Order {
  id: string;
  name: string;
  createdAt: string;
  note: string | null;
  payment: string;
  fulfilment: string;
  total: string;
  items: { name: string; quantity: number; sku: string }[];
  fulfillmentOrders: { id: string; status: string }[];
}

interface StoreState {
  readonly options: StandInStoreOptions;
  scopes: string[];
  readonly tokens: Set<string>;
  /** The older app's token was revoked. */
  tokenOff: boolean;
  readonly products: Product[];
  readonly orders: Order[];
  readonly customers: Record<string, unknown>[];
  readonly locations: { id: string; name: string; isActive: boolean }[];
  /** Available counts by `<item>|<location>`. */
  readonly stock: Map<string, number>;
}

export interface ShopifyStandIn {
  /** `http://127.0.0.1:<port>`: what the app's `storeOrigin` puts `/store/<domain>` after. */
  readonly origin: string;
  /** Operation names in order, by store. */
  readonly calls: readonly string[];
  /** Every credential value the store was sent, in order (the test's own invented ones). */
  readonly seen: readonly string[];
  /** Tokens it gave for a client ID and secret. */
  readonly issued: readonly string[];
  /** The next `count` API requests are throttled, each needing `waitMs` to pass. */
  throttle(count: number, waitMs: number): void;
  /** The store's app may use only these from now on. */
  grant(domain: string, scopes: readonly string[]): void;
  /** Every token so far stops working, the older app's own included. */
  revokeTokens(domain: string): void;
  /** The store's state, for a test to read what changed. */
  state(domain: string): {
    readonly products: readonly Product[];
    readonly orders: readonly Order[];
    readonly stock: ReadonlyMap<string, number>;
  };
  close(): Promise<void>;
}

const VERSION = '2026-10';

function seed(options: StandInStoreOptions): StoreState {
  const loc1 = 'gid://shopify/Location/71001';
  const loc2 = 'gid://shopify/Location/71002';
  const products: Product[] = [
    {
      id: 'gid://shopify/Product/81001',
      title: 'Linen apron',
      status: 'ACTIVE',
      vendor: 'Harbor Goods',
      productType: 'Kitchen',
      tags: ['linen'],
      descriptionHtml: '<p>A stand-in apron.</p>',
      variants: [
        {
          id: 'gid://shopify/ProductVariant/91001',
          title: 'Sand',
          sku: 'APR-SAND',
          price: '34.00',
          compareAtPrice: null,
          item: 'gid://shopify/InventoryItem/61001',
        },
      ],
    },
    {
      id: 'gid://shopify/Product/81002',
      title: 'Oak cutting board',
      status: 'ACTIVE',
      vendor: 'Harbor Goods',
      productType: 'Kitchen',
      tags: ['oak'],
      descriptionHtml: '<p>A stand-in board.</p>',
      variants: [
        {
          id: 'gid://shopify/ProductVariant/91002',
          title: 'Large',
          sku: 'BRD-L',
          price: '58.00',
          compareAtPrice: '64.00',
          item: 'gid://shopify/InventoryItem/61002',
        },
      ],
    },
    {
      id: 'gid://shopify/Product/81003',
      title: 'Enamel mug',
      status: 'DRAFT',
      vendor: 'Harbor Goods',
      productType: 'Kitchen',
      tags: [],
      descriptionHtml: '<p>A stand-in mug.</p>',
      variants: [
        {
          id: 'gid://shopify/ProductVariant/91003',
          title: 'White',
          sku: 'MUG-W',
          price: '18.00',
          compareAtPrice: null,
          item: 'gid://shopify/InventoryItem/61003',
        },
      ],
    },
  ];
  const order = (n: number, fulfilment: string, items: Order['items'], total: string): Order => ({
    id: `gid://shopify/Order/5${n}`,
    name: `#${n}`,
    createdAt: `2026-12-1${n % 10}T10:00:00Z`,
    note: null,
    payment: 'PAID',
    fulfilment,
    total,
    items,
    fulfillmentOrders: [
      {
        id: `gid://shopify/FulfillmentOrder/7${n}`,
        status: fulfilment === 'FULFILLED' ? 'CLOSED' : 'OPEN',
      },
    ],
  });
  return {
    options,
    scopes: [...(options.scopes ?? SHOPIFY_ALL_SCOPES)],
    tokens: new Set(),
    tokenOff: false,
    products,
    orders: [
      order(
        1004,
        'UNFULFILLED',
        [{ name: 'Linen apron - Sand', quantity: 2, sku: 'APR-SAND' }],
        '68.00',
      ),
      order(
        1003,
        'UNFULFILLED',
        [{ name: 'Enamel mug - White', quantity: 1, sku: 'MUG-W' }],
        '18.00',
      ),
      order(
        1002,
        'UNFULFILLED',
        [{ name: 'Oak cutting board - Large', quantity: 1, sku: 'BRD-L' }],
        '58.00',
      ),
      order(
        1001,
        'FULFILLED',
        [{ name: 'Linen apron - Sand', quantity: 1, sku: 'APR-SAND' }],
        '34.00',
      ),
    ],
    customers: [
      {
        id: 'gid://shopify/Customer/41001',
        displayName: 'Ana Ruiz',
        email: 'ana@example.com',
        orders: 3,
        spent: '120.00',
      },
      {
        id: 'gid://shopify/Customer/41002',
        displayName: 'Tom Becker',
        email: 'tom@example.com',
        orders: 1,
        spent: '58.00',
      },
      {
        id: 'gid://shopify/Customer/41003',
        displayName: 'Mia Lund',
        email: 'mia@example.com',
        orders: 2,
        spent: '52.00',
      },
    ],
    locations: [
      { id: loc1, name: 'Back room', isActive: true },
      { id: loc2, name: 'Market stall', isActive: true },
    ],
    stock: new Map([
      [`gid://shopify/InventoryItem/61001|${loc1}`, 12],
      [`gid://shopify/InventoryItem/61001|${loc2}`, 3],
      [`gid://shopify/InventoryItem/61002|${loc1}`, 5],
      [`gid://shopify/InventoryItem/61003|${loc1}`, 0],
    ]),
  };
}

/** The scope an operation needs; a write scope includes its read. */
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  ListOrders: ['read_orders'],
  GetOrder: ['read_orders'],
  OpenFulfilments: ['read_orders', 'read_merchant_managed_fulfillment_orders'],
  ListProducts: ['read_products'],
  GetProduct: ['read_products'],
  VariantOf: ['read_products'],
  ListCustomers: ['read_customers'],
  ListLocations: ['read_locations'],
  ListInventory: ['read_inventory', 'read_products', 'read_locations'],
  UpdateProduct: ['write_products'],
  SetPrice: ['write_products'],
  SetStock: ['write_inventory'],
  FulfilOrder: ['write_merchant_managed_fulfillment_orders'],
};

const has = (scopes: readonly string[], scope: string): boolean =>
  scopes.includes(scope) ||
  (scope.startsWith('read_') && scopes.includes(`write_${scope.slice('read_'.length)}`));

const money = (amount: string) => ({ shopMoney: { amount, currencyCode: 'USD' } });

function run(
  store: StoreState,
  operation: string,
  variables: Record<string, unknown>,
): Record<string, unknown> {
  const first = Math.min(Number(variables.first ?? 10), 25);
  const query = typeof variables.query === 'string' ? variables.query : '';
  const variant = (id: unknown) =>
    store.products.flatMap((p) => p.variants.map((v) => ({ p, v }))).find((x) => x.v.id === id);
  const variantNode = (v: Variant) => ({
    id: v.id,
    title: v.title,
    sku: v.sku,
    price: v.price,
    compareAtPrice: v.compareAtPrice,
  });
  switch (operation) {
    case 'Granted':
      return {
        currentAppInstallation: { accessScopes: store.scopes.map((handle) => ({ handle })) },
      };
    case 'ListOrders': {
      const wanted = /fulfillment_status:unfulfilled/.test(query)
        ? store.orders.filter((o) => o.fulfilment === 'UNFULFILLED')
        : store.orders;
      return {
        orders: {
          nodes: wanted.slice(0, first).map((o) => ({
            id: o.id,
            name: o.name,
            createdAt: o.createdAt,
            displayFinancialStatus: o.payment,
            displayFulfillmentStatus: o.fulfilment,
            totalPriceSet: money(o.total),
          })),
        },
      };
    }
    case 'GetOrder': {
      const o = store.orders.find((each) => each.id === variables.id);
      return {
        order:
          o === undefined
            ? null
            : {
                id: o.id,
                name: o.name,
                createdAt: o.createdAt,
                note: o.note,
                displayFinancialStatus: o.payment,
                displayFulfillmentStatus: o.fulfilment,
                totalPriceSet: money(o.total),
                lineItems: { nodes: o.items },
              },
      };
    }
    case 'OpenFulfilments': {
      const o = store.orders.find((each) => each.id === variables.id);
      return {
        order:
          o === undefined
            ? null
            : { id: o.id, name: o.name, fulfillmentOrders: { nodes: o.fulfillmentOrders } },
      };
    }
    case 'ListProducts':
      return {
        products: {
          nodes: store.products
            .filter((p) => !/status:active/.test(query) || p.status === 'ACTIVE')
            .slice(0, first)
            .map((p) => ({
              id: p.id,
              title: p.title,
              status: p.status,
              vendor: p.vendor,
              variants: { nodes: p.variants.map(variantNode) },
            })),
        },
      };
    case 'GetProduct': {
      const p = store.products.find((each) => each.id === variables.id);
      return {
        product:
          p === undefined
            ? null
            : {
                id: p.id,
                title: p.title,
                status: p.status,
                vendor: p.vendor,
                productType: p.productType,
                tags: p.tags,
                descriptionHtml: p.descriptionHtml,
                variants: { nodes: p.variants.map(variantNode) },
              },
      };
    }
    case 'VariantOf': {
      const found = variant(variables.id);
      return {
        productVariant:
          found === undefined
            ? null
            : { id: found.v.id, product: { id: found.p.id }, inventoryItem: { id: found.v.item } },
      };
    }
    case 'ListCustomers':
      return {
        customers: {
          nodes: store.customers.slice(0, first).map((c) => ({
            id: c.id,
            displayName: c.displayName,
            defaultEmailAddress: { emailAddress: c.email },
            numberOfOrders: String(c.orders),
            amountSpent: { amount: c.spent, currencyCode: 'USD' },
            createdAt: '2026-11-02T09:00:00Z',
          })),
        },
      };
    case 'ListLocations':
      return { locations: { nodes: store.locations.slice(0, first) } };
    case 'ListInventory': {
      const found = variant(variables.id);
      if (found === undefined) return { productVariant: null };
      return {
        productVariant: {
          id: found.v.id,
          displayName: `${found.p.title} - ${found.v.title}`,
          sku: found.v.sku,
          inventoryItem: {
            id: found.v.item,
            inventoryLevels: {
              nodes: store.locations
                .filter((l) => store.stock.has(`${found.v.item}|${l.id}`))
                .map((l) => {
                  const count = store.stock.get(`${found.v.item}|${l.id}`) ?? 0;
                  return {
                    location: { id: l.id, name: l.name },
                    quantities: [
                      { name: 'available', quantity: count },
                      { name: 'on_hand', quantity: count },
                    ],
                  };
                }),
            },
          },
        },
      };
    }
    case 'UpdateProduct': {
      const given = variables.product as Record<string, unknown>;
      const p = store.products.find((each) => each.id === given.id);
      if (p === undefined) {
        return {
          productUpdate: {
            product: null,
            userErrors: [{ field: ['id'], message: 'Product does not exist' }],
          },
        };
      }
      if (typeof given.title === 'string') p.title = given.title;
      if (typeof given.status === 'string') p.status = given.status;
      if (typeof given.descriptionHtml === 'string') p.descriptionHtml = given.descriptionHtml;
      if (Array.isArray(given.tags)) p.tags = given.tags.map(String);
      return {
        productUpdate: { product: { id: p.id, title: p.title, status: p.status }, userErrors: [] },
      };
    }
    case 'SetPrice': {
      const changed = (variables.variants as Record<string, unknown>[]).map((given) => {
        const found = variant(given.id);
        if (found === undefined) return null;
        if (typeof given.price === 'string') found.v.price = given.price;
        if (given.compareAtPrice !== undefined)
          found.v.compareAtPrice = given.compareAtPrice as string | null;
        return { id: found.v.id, price: found.v.price, compareAtPrice: found.v.compareAtPrice };
      });
      if (changed.includes(null)) {
        return {
          productVariantsBulkUpdate: {
            productVariants: null,
            userErrors: [{ field: ['variants'], message: 'Product variant does not exist' }],
          },
        };
      }
      return { productVariantsBulkUpdate: { productVariants: changed, userErrors: [] } };
    }
    case 'SetStock': {
      const input = variables.input as { quantities: Record<string, unknown>[] };
      const changes = [];
      for (const q of input.quantities) {
        const key = `${String(q.inventoryItemId)}|${String(q.locationId)}`;
        const before = store.stock.get(key) ?? 0;
        if (q.changeFromQuantity !== null && q.changeFromQuantity !== before) {
          return {
            inventorySetQuantities: {
              inventoryAdjustmentGroup: null,
              userErrors: [
                {
                  code: 'CHANGE_FROM_QUANTITY_STALE',
                  field: ['input'],
                  message: 'The quantity changed',
                },
              ],
            },
          };
        }
        store.stock.set(key, Number(q.quantity));
        changes.push({
          name: 'available',
          delta: Number(q.quantity) - before,
          quantityAfterChange: Number(q.quantity),
        });
      }
      return { inventorySetQuantities: { inventoryAdjustmentGroup: { changes }, userErrors: [] } };
    }
    case 'FulfilOrder': {
      const given = variables.fulfillment as {
        lineItemsByFulfillmentOrder: { fulfillmentOrderId: string }[];
      };
      const ids = new Set(given.lineItemsByFulfillmentOrder.map((each) => each.fulfillmentOrderId));
      const o = store.orders.find((each) => each.fulfillmentOrders.some((fo) => ids.has(fo.id)));
      if (o === undefined) {
        return {
          fulfillmentCreate: {
            fulfillment: null,
            userErrors: [{ field: ['fulfillment'], message: 'Fulfillment order does not exist' }],
          },
        };
      }
      for (const fo of o.fulfillmentOrders) if (ids.has(fo.id)) fo.status = 'CLOSED';
      o.fulfilment = 'FULFILLED';
      return {
        fulfillmentCreate: {
          fulfillment: { id: `gid://shopify/Fulfillment/3${o.name.slice(1)}`, status: 'SUCCESS' },
          userErrors: [],
        },
      };
    }
    default:
      return {};
  }
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startShopifyStandIn(
  stores: readonly StandInStoreOptions[],
): Promise<ShopifyStandIn> {
  const states = new Map(stores.map((options) => [options.domain, seed(options)]));
  const calls: string[] = [];
  const seen: string[] = [];
  const issued: string[] = [];
  let throttled = { count: 0, waitMs: 0 };

  const send = (res: ServerResponse, status: number, body: unknown, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const match = /^\/store\/([^/]+)(\/.*)$/.exec(url.pathname);
      const store = match === null ? undefined : states.get(match[1] ?? '');
      const body = await bodyOf(req);
      if (req.method !== 'POST' || match === null || store === undefined) {
        send(res, 404, '<h1>There’s nothing here</h1>', 'text/html');
        return;
      }
      const path = match[2];
      if (path === '/admin/oauth/access_token') {
        const form = new URLSearchParams(body);
        const clientId = form.get('client_id') ?? '';
        const secret = form.get('client_secret') ?? '';
        seen.push(clientId, secret);
        if (form.get('grant_type') !== 'client_credentials') {
          send(res, 400, { error: 'unsupported_grant_type' });
        } else if (clientId !== store.options.clientId) {
          send(
            res,
            400,
            `Oauth error application_cannot_be_found: Could not find Shopify API application with api_key ${clientId}`,
            'text/plain',
          );
        } else if (store.options.installed === false) {
          send(
            res,
            400,
            'Oauth error app_not_installed: The application is not installed on this shop.',
            'text/plain',
          );
        } else if (store.options.sameOrg === false) {
          send(
            res,
            400,
            'Oauth error shop_not_permitted: Client credentials cannot be performed on this shop.',
            'text/plain',
          );
        } else if (secret !== store.options.secret) {
          send(res, 400, { error: 'invalid_client' });
        } else {
          const token = `standin-${randomBytes(12).toString('hex')}`;
          store.tokens.add(token);
          issued.push(token);
          send(res, 200, { access_token: token, scope: store.scopes.join(','), expires_in: 86399 });
        }
        return;
      }
      if (path !== `/admin/api/${VERSION}/graphql.json`) {
        send(res, 404, '<h1>There’s nothing here</h1>', 'text/html');
        return;
      }
      const token = String(req.headers['x-shopify-access-token'] ?? '');
      seen.push(token);
      const known =
        store.tokens.has(token) ||
        (store.options.token !== undefined && !store.tokenOff && token === store.options.token);
      if (!known) {
        send(res, 401, {
          errors: '[API] Invalid API key or access token (unrecognized login or wrong password)',
        });
        return;
      }
      if (throttled.count > 0) {
        throttled = { ...throttled, count: throttled.count - 1 };
        send(res, 200, {
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
          extensions: {
            cost: {
              requestedQueryCost: 100,
              actualQueryCost: null,
              throttleStatus: {
                maximumAvailable: 2000,
                currentlyAvailable: 100 - Math.round(throttled.waitMs / 10),
                restoreRate: 100,
              },
            },
          },
        });
        return;
      }
      let parsed: { operationName?: unknown; variables?: unknown };
      try {
        parsed = JSON.parse(body) as typeof parsed;
      } catch {
        send(res, 400, { errors: 'Bad Request' });
        return;
      }
      const operation = String(parsed.operationName ?? '');
      calls.push(operation);
      const lacking = (NEEDS[operation] ?? []).filter((scope) => !has(store.scopes, scope));
      // OpenFulfilments takes either of its two: reading orders and the fulfilment orders.
      const missing =
        operation === 'OpenFulfilments' ? lacking.filter((s) => s === 'read_orders') : lacking;
      if (missing.length > 0) {
        send(res, 200, {
          data: null,
          errors: [
            {
              message: `Access denied. Required access: \`${missing[0]}\` access scope.`,
              extensions: { code: 'ACCESS_DENIED' },
            },
          ],
        });
        return;
      }
      send(res, 200, {
        data: run(store, operation, (parsed.variables ?? {}) as Record<string, unknown>),
      });
    })().catch(() => send(res, 500, { errors: 'Internal error' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const need = (domain: string): StoreState => {
    const state = states.get(domain);
    if (state === undefined) throw new Error(`No stand-in store ${domain}`);
    return state;
  };
  return {
    origin: `http://127.0.0.1:${port}`,
    calls,
    seen,
    issued,
    throttle: (count, waitMs) => {
      throttled = { count, waitMs };
    },
    grant: (domain, scopes) => {
      need(domain).scopes = [...scopes];
    },
    revokeTokens: (domain) => {
      const state = need(domain);
      state.tokens.clear();
      state.tokenOff = true;
    },
    state: (domain) => {
      const state = need(domain);
      return { products: state.products, orders: state.orders, stock: state.stock };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
