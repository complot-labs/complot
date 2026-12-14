/**
 * A Shopify store's admin through the app's own small connector over
 * Shopify's Admin GraphQL API: Shopify serves no tool server for a store's
 * admin. The person makes an app for their own store in Shopify's Dev
 * Dashboard and gives its client ID and secret, traded at the store's token
 * address for a token that lasts 24 hours (the client credentials grant), or
 * the access token of an app made in the store's admin before 2026.
 *
 * Eleven tools, each one small read or one change. A change goes through the
 * hub's ask like any app's acting tool. A read asks only for the fields its
 * step needs and one page at most, never everything: Shopify's API terms ask
 * for no more than the minimum data and no automated bulk collection. A tool
 * the app may not use (its scopes in Shopify) is not offered.
 *
 * Shopify's own pages, read 2026-12-14:
 * - shopify.dev/docs/apps/build/authentication-authorization/access-tokens:
 *   the token address and the grant's fields, 24 hours;
 * - shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant:
 *   its errors (shop_not_permitted, application_cannot_be_found, app_not_installed);
 * - shopify.dev/docs/api/usage/versioning: 2026-10 is the latest stable version;
 * - shopify.dev/docs/api/usage/response-codes: a GraphQL failure is a 200 with
 *   THROTTLED or ACCESS_DENIED; 401, 402 frozen, 404, 423 locked;
 * - shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits: throttleStatus.
 */
import { randomUUID } from 'node:crypto';
import type { AppStoreFailure, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { RemoteTool } from '../tools/remote';
import type { Fetch } from './oauth';
import type { CallResult } from './remote-client';

/** The Admin API version the connector speaks: Shopify's latest stable one on 2026-12-14. */
export const SHOPIFY_VERSION = '2026-10';

/** What the person gave: their app's client ID and secret, or an older app's access token. */
export type StoreCredential =
  | { readonly clientId: string; readonly secret: string }
  | { readonly token: string };

export class StoreError extends Error {
  override readonly name = 'StoreError';
  readonly reason: AppStoreFailure;
  /** The status the store answered, for `status`. */
  readonly status: number | null;

  constructor(reason: AppStoreFailure, message: string, status: number | null = null) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
}

export interface ShopifyOptions {
  readonly fetch?: Fetch;
  readonly now?: () => number;
  /** Where a store's own address is reached: `https://<domain>`; tests point it at a stand-in. */
  readonly origin?: (domain: string) => string;
  /** How long one request may take. */
  readonly timeoutMs?: number;
  /** The wait before trying again after Shopify asked to slow down. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REQUEST_MS = 20_000;
/** A token is asked for again this long before Shopify says it ends. */
const EARLY_MS = 5 * 60_000;
/** The longest wait a throttled call waits by itself before it says so instead. */
const SELF_WAIT_MS = 3_000;
const PAGE_MAX = 25;

/**
 * A store's own address, `<name>.myshopify.com`, from what the person pasted:
 * that address, the store's name alone, or its admin page
 * (`admin.shopify.com/store/<name>`). `null` for anything else.
 */
export function storeDomain(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (text === '') return null;
  const admin =
    /^(?:https?:\/\/)?admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]{0,62})(?:[/?#].*)?$/.exec(
      text,
    );
  if (admin !== null) return `${admin[1]}.myshopify.com`;
  const host = text.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  if (NAME.test(host)) return `${host}.myshopify.com`;
  const named = /^([a-z0-9][a-z0-9-]{0,62})\.myshopify\.com$/.exec(host);
  return named === null ? null : host;
}

/** The store's own address of an app connected as a store (`CatalogApp.store`), else `null`. */
export function storeOf(app: ConnectedApp): string | null {
  const transport = app.transport;
  if (transport.kind !== 'key' || transport.service === null) return null;
  if (catalogApp(transport.service)?.store === undefined) return null;
  try {
    return new URL(transport.url).host;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ tools

type Input = Record<string, unknown>;

interface ToolSpec {
  readonly name: string;
  readonly description: string;
  /** Every entry is needed; an entry is met by any one of its scopes. */
  readonly scopes: readonly (readonly string[])[];
  readonly acts: boolean;
  readonly schema: Record<string, unknown>;
  run(api: Api, input: Input, signal: AbortSignal): Promise<unknown>;
}

type Api = (
  name: string,
  query: string,
  variables: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>;

const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const page = {
  first: { type: 'integer', minimum: 1, maximum: PAGE_MAX, description: 'How many, at most 25' },
  query: {
    type: 'string',
    description: 'A filter in Shopify’s search syntax, for example "status:active"',
  },
};
const ID = { type: 'string', description: 'The ID Shopify gave it (gid://shopify/…)' };

const money = (value: unknown): string | null => {
  const shop = (value as { shopMoney?: { amount?: unknown; currencyCode?: unknown } } | null)
    ?.shopMoney;
  const bag = shop ?? (value as { amount?: unknown; currencyCode?: unknown } | null);
  if (bag === null || bag === undefined || bag.amount === undefined) return null;
  return `${String(bag.amount)} ${String(bag.currencyCode ?? '')}`.trim();
};
const nodes = (value: unknown): Record<string, unknown>[] => {
  const list = (value as { nodes?: unknown } | null)?.nodes;
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
};
const firstOf = (input: Input): number => {
  const first = Number(input.first ?? 10);
  return Number.isInteger(first) ? Math.min(Math.max(first, 1), PAGE_MAX) : 10;
};
const text = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${field} is needed`);
  return value.trim();
};
const optional = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
/** An ID as Shopify writes it, from its number or its whole `gid://` form. */
const gid = (value: unknown, type: string, field: string): string => {
  const given = text(value, field);
  if (/^\d+$/.test(given)) return `gid://shopify/${type}/${given}`;
  if (given.startsWith(`gid://shopify/${type}/`)) return given;
  throw new Error(`${field} is not the ID of a ${type}`);
};

/** A mutation's own refusals, said back to the model as they came. */
function refused(payload: unknown): void {
  const errors = (payload as { userErrors?: unknown } | null)?.userErrors;
  if (!Array.isArray(errors) || errors.length === 0) return;
  const stale = errors.some(
    (error) => (error as { code?: unknown }).code === 'CHANGE_FROM_QUANTITY_STALE',
  );
  if (stale) {
    throw new Error(
      'The stock changed since it was read. Read it again with list_inventory, then set it.',
    );
  }
  throw new Error(
    `Shopify did not do it: ${errors
      .map((error) => String((error as { message?: unknown }).message ?? ''))
      .filter((message) => message !== '')
      .join('. ')}`,
  );
}

const VARIANT_OF = `query VariantOf($id: ID!) {
  productVariant(id: $id) { id product { id } inventoryItem { id } }
}`;

async function variantOf(api: Api, id: string, signal: AbortSignal) {
  const data = await api('VariantOf', VARIANT_OF, { id }, signal);
  const variant = data.productVariant as {
    product?: { id?: string };
    inventoryItem?: { id?: string };
  } | null;
  if (variant === null || variant === undefined) throw new Error('No variant has this ID');
  return { product: variant.product?.id ?? '', item: variant.inventoryItem?.id ?? '' };
}

const TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_orders',
    description:
      'The store’s most recent orders, newest first: number, date, payment and fulfilment status, total. Shopify keeps the last 60 days unless the app may read all orders.',
    scopes: [['read_orders']],
    acts: false,
    schema: object(page),
    async run(api, input, signal) {
      const data = await api(
        'ListOrders',
        `query ListOrders($first: Int!, $query: String) {
  orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
    nodes { id name createdAt displayFinancialStatus displayFulfillmentStatus
      totalPriceSet { shopMoney { amount currencyCode } } }
  }
}`,
        { first: firstOf(input), query: optional(input.query) ?? null },
        signal,
      );
      return {
        orders: nodes(data.orders).map((order) => ({
          id: order.id,
          name: order.name,
          createdAt: order.createdAt,
          payment: order.displayFinancialStatus,
          fulfilment: order.displayFulfillmentStatus,
          total: money(order.totalPriceSet),
        })),
      };
    },
  },
  {
    name: 'get_order',
    description: 'One order: its items, total, statuses and note.',
    scopes: [['read_orders']],
    acts: false,
    schema: object({ id: ID }, ['id']),
    async run(api, input, signal) {
      const data = await api(
        'GetOrder',
        `query GetOrder($id: ID!) {
  order(id: $id) { id name createdAt note displayFinancialStatus displayFulfillmentStatus
    totalPriceSet { shopMoney { amount currencyCode } }
    lineItems(first: 50) { nodes { name quantity sku } } }
}`,
        { id: gid(input.id, 'Order', 'id') },
        signal,
      );
      const order = data.order as Record<string, unknown> | null;
      if (order === null || order === undefined) throw new Error('No order has this ID');
      return {
        order: {
          id: order.id,
          name: order.name,
          createdAt: order.createdAt,
          note: order.note ?? null,
          payment: order.displayFinancialStatus,
          fulfilment: order.displayFulfillmentStatus,
          total: money(order.totalPriceSet),
          items: nodes(order.lineItems).map((item) => ({
            name: item.name,
            quantity: item.quantity,
            sku: item.sku ?? null,
          })),
        },
      };
    },
  },
  {
    name: 'list_products',
    description: 'Products with their variants, SKUs and prices.',
    scopes: [['read_products']],
    acts: false,
    schema: object(page),
    async run(api, input, signal) {
      const data = await api(
        'ListProducts',
        `query ListProducts($first: Int!, $query: String) {
  products(first: $first, query: $query) {
    nodes { id title status vendor
      variants(first: 20) { nodes { id title sku price compareAtPrice } } }
  }
}`,
        { first: firstOf(input), query: optional(input.query) ?? null },
        signal,
      );
      return {
        products: nodes(data.products).map((product) => ({
          id: product.id,
          title: product.title,
          status: product.status,
          vendor: product.vendor,
          variants: nodes(product.variants),
        })),
      };
    },
  },
  {
    name: 'get_product',
    description: 'One product: its title, description, status, tags and variants.',
    scopes: [['read_products']],
    acts: false,
    schema: object({ id: ID }, ['id']),
    async run(api, input, signal) {
      const data = await api(
        'GetProduct',
        `query GetProduct($id: ID!) {
  product(id: $id) { id title status vendor productType tags descriptionHtml
    variants(first: 50) { nodes { id title sku price compareAtPrice } } }
}`,
        { id: gid(input.id, 'Product', 'id') },
        signal,
      );
      const product = data.product as Record<string, unknown> | null;
      if (product === null || product === undefined) throw new Error('No product has this ID');
      return { product: { ...product, variants: nodes(product.variants) } };
    },
  },
  {
    name: 'list_customers',
    description:
      'Customers: name, email, how many orders and how much spent. Shopify shows names and emails only to an app allowed customer data.',
    scopes: [['read_customers']],
    acts: false,
    schema: object(page),
    async run(api, input, signal) {
      const data = await api(
        'ListCustomers',
        `query ListCustomers($first: Int!, $query: String) {
  customers(first: $first, query: $query) {
    nodes { id displayName defaultEmailAddress { emailAddress } numberOfOrders
      amountSpent { amount currencyCode } createdAt }
  }
}`,
        { first: firstOf(input), query: optional(input.query) ?? null },
        signal,
      );
      return {
        customers: nodes(data.customers).map((customer) => ({
          id: customer.id,
          name: customer.displayName,
          email:
            (customer.defaultEmailAddress as { emailAddress?: unknown } | null)?.emailAddress ??
            null,
          orders: customer.numberOfOrders,
          spent: money(customer.amountSpent),
          createdAt: customer.createdAt,
        })),
      };
    },
  },
  {
    name: 'list_locations',
    description: 'The places the store keeps stock: their IDs and names.',
    scopes: [['read_locations']],
    acts: false,
    schema: object({ first: page.first }),
    async run(api, input, signal) {
      const data = await api(
        'ListLocations',
        `query ListLocations($first: Int!) {
  locations(first: $first) { nodes { id name isActive } }
}`,
        { first: firstOf(input) },
        signal,
      );
      return { locations: nodes(data.locations) };
    },
  },
  {
    name: 'list_inventory',
    description:
      'The stock of one variant at each location: available and on hand. Read it before set_stock.',
    scopes: [['read_inventory'], ['read_products'], ['read_locations']],
    acts: false,
    schema: object({ variant_id: ID }, ['variant_id']),
    async run(api, input, signal) {
      const data = await api(
        'ListInventory',
        `query ListInventory($id: ID!) {
  productVariant(id: $id) { id displayName sku
    inventoryItem { id inventoryLevels(first: 20) { nodes {
      location { id name } quantities(names: ["available", "on_hand"]) { name quantity } } } } }
}`,
        { id: gid(input.variant_id, 'ProductVariant', 'variant_id') },
        signal,
      );
      const variant = data.productVariant as Record<string, unknown> | null;
      if (variant === null || variant === undefined) throw new Error('No variant has this ID');
      const item = variant.inventoryItem as Record<string, unknown> | null;
      return {
        variant: variant.displayName,
        sku: variant.sku ?? null,
        levels: nodes(item?.inventoryLevels).map((level) => {
          const counts = new Map(
            (Array.isArray(level.quantities) ? level.quantities : []).map(
              (q: { name?: unknown; quantity?: unknown }) => [q.name, q.quantity],
            ),
          );
          const location = level.location as { id?: unknown; name?: unknown } | null;
          return {
            locationId: location?.id ?? null,
            location: location?.name ?? null,
            available: counts.get('available') ?? null,
            onHand: counts.get('on_hand') ?? null,
          };
        }),
      };
    },
  },
  {
    name: 'update_product',
    description:
      'Changes a product’s title, description (HTML), status (ACTIVE, DRAFT or ARCHIVED), vendor, type or tags. Tags given replace all its tags. Only what is given changes.',
    scopes: [['write_products']],
    acts: true,
    schema: object(
      {
        id: ID,
        title: { type: 'string' },
        description: { type: 'string', description: 'HTML' },
        status: { type: 'string', enum: ['ACTIVE', 'DRAFT', 'ARCHIVED'] },
        vendor: { type: 'string' },
        product_type: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      ['id'],
    ),
    async run(api, input, signal) {
      const product: Record<string, unknown> = { id: gid(input.id, 'Product', 'id') };
      if (typeof input.title === 'string') product.title = input.title;
      if (typeof input.description === 'string') product.descriptionHtml = input.description;
      if (typeof input.status === 'string') product.status = input.status;
      if (typeof input.vendor === 'string') product.vendor = input.vendor;
      if (typeof input.product_type === 'string') product.productType = input.product_type;
      if (Array.isArray(input.tags)) product.tags = input.tags.map(String);
      if (Object.keys(product).length === 1) throw new Error('Nothing to change was given');
      const data = await api(
        'UpdateProduct',
        `mutation UpdateProduct($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { id title status } userErrors { field message } }
}`,
        { product },
        signal,
      );
      refused(data.productUpdate);
      return { product: (data.productUpdate as { product?: unknown } | null)?.product ?? null };
    },
  },
  {
    name: 'set_price',
    description:
      'Sets one variant’s price, and its compare-at price when given (null clears it). Prices are in the store’s currency, as text like "19.90".',
    scopes: [['write_products']],
    acts: true,
    schema: object(
      {
        variant_id: ID,
        price: { type: 'string' },
        compare_at_price: { type: ['string', 'null'] },
      },
      ['variant_id', 'price'],
    ),
    async run(api, input, signal) {
      const id = gid(input.variant_id, 'ProductVariant', 'variant_id');
      const price = text(input.price, 'price');
      if (!/^\d+(\.\d{1,2})?$/.test(price)) throw new Error('price is not an amount like 19.90');
      const { product } = await variantOf(api, id, signal);
      const variant: Record<string, unknown> = { id, price };
      if (input.compare_at_price !== undefined) variant.compareAtPrice = input.compare_at_price;
      const data = await api(
        'SetPrice',
        `mutation SetPrice($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id price compareAtPrice } userErrors { field message } }
}`,
        { productId: product, variants: [variant] },
        signal,
      );
      refused(data.productVariantsBulkUpdate);
      const changed = (data.productVariantsBulkUpdate as { productVariants?: unknown[] } | null)
        ?.productVariants;
      return { variant: Array.isArray(changed) ? (changed[0] ?? null) : null };
    },
  },
  {
    name: 'set_stock',
    description:
      'Sets how many of one variant are available at one location. `current` is the available count list_inventory read: if it changed since, nothing is set.',
    scopes: [['write_inventory'], ['read_products']],
    acts: true,
    schema: object(
      {
        variant_id: ID,
        location_id: ID,
        quantity: { type: 'integer', minimum: 0 },
        current: { type: 'integer', description: 'The available count read before' },
      },
      ['variant_id', 'location_id', 'quantity', 'current'],
    ),
    async run(api, input, signal) {
      const id = gid(input.variant_id, 'ProductVariant', 'variant_id');
      const location = gid(input.location_id, 'Location', 'location_id');
      const quantity = Number(input.quantity);
      const current = Number(input.current);
      if (!Number.isInteger(quantity) || quantity < 0) throw new Error('quantity is not a count');
      if (!Number.isInteger(current)) throw new Error('current is not a count');
      const { item } = await variantOf(api, id, signal);
      const data = await api(
        'SetStock',
        `mutation SetStock($input: InventorySetQuantitiesInput!, $key: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $key) {
    inventoryAdjustmentGroup { changes { name delta quantityAfterChange } }
    userErrors { code field message } }
}`,
        {
          input: {
            name: 'available',
            reason: 'correction',
            quantities: [
              {
                inventoryItemId: item,
                locationId: location,
                quantity,
                changeFromQuantity: current,
              },
            ],
          },
          key: randomUUID(),
        },
        signal,
      );
      refused(data.inventorySetQuantities);
      return { available: quantity, was: current };
    },
  },
  {
    name: 'fulfil_order',
    description:
      'Marks what is left of an order as fulfilled, with its tracking when given. The customer is emailed only when notify_customer is true.',
    scopes: [['read_orders'], ['write_merchant_managed_fulfillment_orders']],
    acts: true,
    schema: object(
      {
        order_id: ID,
        notify_customer: { type: 'boolean' },
        tracking_number: { type: 'string' },
        tracking_url: { type: 'string' },
        tracking_company: { type: 'string' },
      },
      ['order_id'],
    ),
    async run(api, input, signal) {
      const order = gid(input.order_id, 'Order', 'order_id');
      const found = await api(
        'OpenFulfilments',
        `query OpenFulfilments($id: ID!) {
  order(id: $id) { id name fulfillmentOrders(first: 10) { nodes { id status } } }
}`,
        { id: order },
        signal,
      );
      const held = found.order as Record<string, unknown> | null;
      if (held === null || held === undefined) throw new Error('No order has this ID');
      const open = nodes(held.fulfillmentOrders).filter(
        (fo) => fo.status === 'OPEN' || fo.status === 'IN_PROGRESS',
      );
      if (open.length === 0) throw new Error('Nothing of this order is left to fulfil');
      const tracking = {
        number: optional(input.tracking_number),
        url: optional(input.tracking_url),
        company: optional(input.tracking_company),
      };
      const fulfillment: Record<string, unknown> = {
        lineItemsByFulfillmentOrder: open.map((fo) => ({ fulfillmentOrderId: fo.id })),
        notifyCustomer: input.notify_customer === true,
      };
      if (Object.values(tracking).some((value) => value !== undefined)) {
        fulfillment.trackingInfo = tracking;
      }
      const data = await api(
        'FulfilOrder',
        `mutation FulfilOrder($fulfillment: FulfillmentInput!) {
  fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id status } userErrors { field message } }
}`,
        { fulfillment },
        signal,
      );
      refused(data.fulfillmentCreate);
      return {
        order: held.name,
        fulfillment: (data.fulfillmentCreate as { fulfillment?: unknown } | null)?.fulfillment,
      };
    },
  },
];

/** The connector's tool names, for tests and the interface. */
export const SHOPIFY_TOOLS: readonly string[] = TOOLS.map((tool) => tool.name);

/** Whether the scopes Shopify granted meet one the tool needs (a write scope includes its read). */
function grants(granted: ReadonlySet<string>, scope: string): boolean {
  return (
    granted.has(scope) ||
    (scope.startsWith('read_') && granted.has(`write_${scope.slice('read_'.length)}`))
  );
}

const usable = (tool: ToolSpec, granted: ReadonlySet<string>): boolean =>
  tool.scopes.every((anyOf) => anyOf.some((scope) => grants(granted, scope)));

const remoteOf = (tool: ToolSpec): RemoteTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.schema,
  annotations: tool.acts
    ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    : { readOnlyHint: true, openWorldHint: false },
});

// ----------------------------------------------------------------- client

const sleepFor = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/**
 * One store, as the host reaches it: its tools (only those its app may use)
 * and their calls. The secret or token comes from `credential` on every
 * token request and goes only to the store's own address.
 */
export class ShopifyClient {
  readonly #domain: string;
  readonly #credential: () => Promise<StoreCredential>;
  readonly #fetch: Fetch;
  readonly #now: () => number;
  readonly #origin: string;
  readonly #timeoutMs: number;
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  #token: { readonly value: string; readonly until: number } | null = null;
  #granted: ReadonlySet<string> | null = null;

  constructor(
    domain: string,
    credential: () => Promise<StoreCredential>,
    options: ShopifyOptions = {},
  ) {
    this.#domain = domain;
    this.#credential = credential;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
    this.#origin = (options.origin ?? ((d: string) => `https://${d}`))(domain);
    this.#timeoutMs = options.timeoutMs ?? REQUEST_MS;
    this.#sleep = options.sleep ?? sleepFor;
  }

  /** Forgets the token and what the app may use (a new secret, a new token). */
  reset(): void {
    this.#token = null;
    this.#granted = null;
  }

  /**
   * Asks the store what the app may use, with the credential given: the
   * check before anything is kept. A store that lets the app use none of
   * the tools is a failure (`noScope`).
   */
  async check(signal: AbortSignal): Promise<readonly RemoteTool[]> {
    this.reset();
    const tools = await this.tools(signal, true);
    if (tools.length === 0) {
      throw new StoreError('noScope', 'The app may use none of what the agents would');
    }
    return tools;
  }

  async tools(signal: AbortSignal, fresh = false): Promise<readonly RemoteTool[]> {
    const granted = await this.#scopes(signal, fresh);
    return TOOLS.filter((tool) => usable(tool, granted)).map(remoteOf);
  }

  async call(name: string, input: unknown, signal: AbortSignal): Promise<CallResult> {
    const tool = TOOLS.find((each) => each.name === name);
    if (tool === undefined) throw new Error(`Shopify has no tool ${name}`);
    const granted = await this.#scopes(signal, false);
    if (!usable(tool, granted)) {
      throw new Error(
        `The app in Shopify may not do this: it needs ${tool.scopes.map((s) => s[0]).join(' and ')} in its scopes. The person adds them in the Dev Dashboard and approves them in the store.`,
      );
    }
    const given = (input ?? {}) as Input;
    const result = await tool.run(
      (op, query, variables, s) => this.#graphql(op, query, variables, s),
      given,
      signal,
    );
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      isError: false,
      structured: result,
    };
  }

  // -------------------------------------------------------------- internals

  async #scopes(signal: AbortSignal, fresh: boolean): Promise<ReadonlySet<string>> {
    if (!fresh && this.#granted !== null) return this.#granted;
    const data = await this.#graphql(
      'Granted',
      `query Granted { currentAppInstallation { accessScopes { handle } } }`,
      {},
      signal,
    );
    const scopes = (data.currentAppInstallation as { accessScopes?: { handle?: unknown }[] } | null)
      ?.accessScopes;
    this.#granted = new Set(
      (Array.isArray(scopes) ? scopes : [])
        .map((scope) => scope.handle)
        .filter((handle): handle is string => typeof handle === 'string'),
    );
    return this.#granted;
  }

  /** A token to send now: the older app's own, or one traded for the client ID and secret. */
  async #bearer(signal: AbortSignal, again: boolean): Promise<string> {
    const credential = await this.#credential();
    if ('token' in credential) return credential.token;
    if (!again && this.#token !== null && this.#now() < this.#token.until) return this.#token.value;
    const response = await this.#send(
      `${this.#origin}/admin/oauth/access_token`,
      {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credential.clientId,
        client_secret: credential.secret,
      }).toString(),
      signal,
    );
    const body = await response.text().catch(() => '');
    if (!response.ok) throw grantFailure(response.status, body);
    let token: unknown;
    let seconds: unknown;
    try {
      const parsed = JSON.parse(body) as { access_token?: unknown; expires_in?: unknown };
      token = parsed.access_token;
      seconds = parsed.expires_in;
    } catch {}
    if (typeof token !== 'string' || token === '') {
      throw new StoreError('status', 'Shopify’s answer held no token', response.status);
    }
    const lasts = typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : 86_399_000;
    this.#token = { value: token, until: this.#now() + Math.max(lasts - EARLY_MS, 0) };
    return token;
  }

  async #graphql(
    operation: string,
    query: string,
    variables: Record<string, unknown>,
    signal: AbortSignal,
    attempt = 0,
  ): Promise<Record<string, unknown>> {
    const token = await this.#bearer(signal, attempt === 1);
    const response = await this.#send(
      `${this.#origin}/admin/api/${SHOPIFY_VERSION}/graphql.json`,
      {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-shopify-access-token': token,
      },
      JSON.stringify({ query, variables, operationName: operation }),
      signal,
    );
    if (response.status === 401) {
      // A traded token that ended early is traded once more; an older app's token is not.
      const credential = await this.#credential();
      if (attempt === 0 && !('token' in credential)) {
        this.#token = null;
        return this.#graphql(operation, query, variables, signal, 1);
      }
      throw new StoreError('refused', 'Shopify refused the access token', 401);
    }
    if (!response.ok) throw statusFailure(response.status);
    let body: {
      data?: Record<string, unknown> | null;
      errors?: { message?: unknown; extensions?: { code?: unknown } }[];
      extensions?: { cost?: Cost };
    };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      throw new StoreError('status', 'Shopify answered something that is not JSON', 200);
    }
    const errors = Array.isArray(body.errors) ? body.errors : [];
    const code = (name: string) => errors.some((error) => error.extensions?.code === name);
    if (code('THROTTLED')) {
      const wait = waitOf(body.extensions?.cost);
      if (attempt < 2 && wait <= SELF_WAIT_MS) {
        await this.#sleep(wait, signal);
        return this.#graphql(operation, query, variables, signal, 2);
      }
      throw new StoreError(
        'busy',
        `Shopify asked to slow down. Try again in ${Math.ceil(wait / 1000)} seconds.`,
      );
    }
    if (code('ACCESS_DENIED')) {
      throw new StoreError(
        'noScope',
        `Shopify did not let the app read or change this: ${messages(errors)}`,
      );
    }
    if (errors.length > 0 && (body.data === null || body.data === undefined)) {
      throw new Error(`Shopify answered: ${messages(errors)}`);
    }
    return body.data ?? {};
  }

  async #send(
    url: string,
    headers: Record<string, string>,
    body: string,
    signal: AbortSignal,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    try {
      return await this.#fetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.any([signal, timeout]),
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (timeout.aborted) throw new StoreError('timeout', 'The store took too long to answer');
      const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
      if (cause === 'ENOTFOUND') {
        throw new StoreError('noStore', `No store answers at ${this.#domain}`);
      }
      throw new StoreError('unreachable', 'The store did not answer');
    }
  }
}

interface Cost {
  readonly requestedQueryCost?: number;
  readonly throttleStatus?: { readonly currentlyAvailable?: number; readonly restoreRate?: number };
}

/** How long until the bucket holds what the query asked for (Shopify's rate limits page). */
function waitOf(cost: Cost | undefined): number {
  const asked = cost?.requestedQueryCost ?? 0;
  const left = cost?.throttleStatus?.currentlyAvailable ?? 0;
  const rate = cost?.throttleStatus?.restoreRate ?? 0;
  if (rate <= 0) return 2_000;
  return Math.max(1_000, Math.ceil(((asked - left) / rate) * 1000));
}

const messages = (errors: readonly { message?: unknown }[]): string =>
  errors
    .map((error) => String(error.message ?? ''))
    .filter((message) => message !== '')
    .join('. ');

/** The token address refused: the reasons Shopify's own page names, then the secret. */
function grantFailure(status: number, body: string): StoreError {
  if (status === 404) return new StoreError('noStore', 'No store answers at this address', 404);
  if (body.includes('application_cannot_be_found')) {
    return new StoreError('unknownClient', 'Shopify knows no app with this client ID', status);
  }
  if (body.includes('app_not_installed')) {
    return new StoreError('notInstalled', 'The app is not installed on this store', status);
  }
  if (body.includes('shop_not_permitted')) {
    return new StoreError('otherOrg', 'The app and the store are not in one organization', status);
  }
  if (status === 400 || status === 401 || status === 403) {
    return new StoreError('wrongSecret', 'Shopify refused the client secret', status);
  }
  return statusFailure(status);
}

function statusFailure(status: number): StoreError {
  if (status === 404) return new StoreError('noStore', 'No store answers at this address', 404);
  if (status === 402) {
    return new StoreError('status', 'The store is frozen until its balance is paid', 402);
  }
  if (status === 423) return new StoreError('status', 'The store is locked by Shopify', 423);
  if (status === 429) return new StoreError('busy', 'Shopify asked to slow down', 429);
  return new StoreError('status', `The store answered ${status}`, status);
}
