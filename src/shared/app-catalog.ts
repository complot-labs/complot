/**
 * The services the Apps page lists, and the one way each connects that is
 * true for it. Every address is the one the service's own documentation
 * gives, checked against its published sign-in metadata on 2026-12-13
 * (D:/Complot/research/reports/agents2/apps-truth.md holds the page each
 * claim comes from). Nothing here is guessed: a service whose server could
 * not be checked that way is not listed that way.
 *
 * Three ways in:
 * - its own tool server with its own sign-in, where any app may register
 *   itself;
 * - its own tool server with a key the person makes on the service's own page
 *   and pastes (`key`); a service that has both offers the key as a second way;
 * - in the agent's browser (`site`), for a service whose own server lets no
 *   app like this one in: the person signs in themselves, in one agent's own
 *   browser, and that agent uses the service there as the person would. Only
 *   a service whose terms do not forbid automated use is listed this way.
 */

/** The groups the catalogue is shown in. */
export type AppKind =
  | 'marketing'
  | 'data'
  | 'money'
  | 'messages'
  | 'work'
  | 'software'
  | 'social'
  | 'hubs';

export const APP_KINDS: readonly AppKind[] = [
  'marketing',
  'data',
  'money',
  'messages',
  'work',
  'software',
  'social',
  'hubs',
];

/** How a listed service connects: its own sign-in, a pasted key, or the agent's browser. */
export type AppWay = 'signIn' | 'key' | 'browser';

export interface CatalogApp {
  /** Stable id: the transport's `service`, the interface's words and logo key. */
  readonly id: string;
  /** The service's own name. */
  readonly name: string;
  readonly kind: AppKind;
  /**
   * The tool server's address, from the service's own documentation; for a
   * service signed in to on an agent's computer (`site`), its own page.
   */
  readonly url: string;
  /** Watches make sense for it: it holds mail that arrives. */
  readonly watchable: boolean;
  /** Set for a service the person signs in to in an agent's own browser. */
  readonly site?: SiteService;
  /** Set for a service whose own server takes a key the person pastes. */
  readonly key?: KeyWay;
  /**
   * `false`: the server's own sign-in is not open to this app (only named or
   * registered clients), so the key is the only way. Absent: it is open.
   */
  readonly signIn?: false;
}

/**
 * A key a service's own tool server takes, as its documentation says it is
 * sent. The key itself is made by the person on the service's own page; the
 * app keeps it only in the OS-protected store.
 */
export interface KeyWay {
  /** The service's own page where the key is made. */
  readonly page: string;
  /** The header it travels in (lowercase). */
  readonly header: string;
  /** What comes before the key in that header (`Bearer `), or nothing. */
  readonly prefix: string;
  /** The server's address for a key, when it is not the sign-in one. */
  readonly url?: string;
}

/**
 * A service signed in to on an agent's computer: the person signs in at its
 * own page, in that agent's own browser storage; nothing of the sign-in
 * passes through the app. Every address is the service's own.
 */
export interface SiteService {
  /** Where the person signs in. */
  readonly signIn: string;
  /** Sites whose storage holds the sign-in: cleared for that agent on Sign out. */
  readonly origins: readonly string[];
  /** Cookie domains of the sign-in: cleared for that agent on Sign out. */
  readonly domains: readonly string[];
  /**
   * What a signed-in page shows that a signed-out one never does: its address
   * is on this host, under this path. Decided from the address only, never
   * from the page's cookies. `null`: not known for this service, so the
   * person says whether they signed in when they hand the page back.
   */
  readonly signedIn: { readonly host: string; readonly path: string } | null;
  /** The unread-mail feed a signed-in browser can read, for a watch; `null` for none. */
  readonly feed: string | null;
  /**
   * Whether the service documents that feed for a browser's own sign-in.
   * `false`: it answers a signed-in browser, but its documentation describes
   * it only for another use, and the interface says so.
   */
  readonly feedDocumented: boolean;
}

/** A tool server with its own open sign-in. */
const server = (id: string, name: string, kind: AppKind, url: string): CatalogApp => ({
  id,
  name,
  kind,
  url,
  watchable: false,
});

/** A key sent as `Authorization: Bearer <key>`, made on `page`. */
const bearer = (page: string): KeyWay => ({ page, header: 'authorization', prefix: 'Bearer ' });

/** A service used in the agent's browser, whose signed-in page the person confirms. */
const browser = (
  id: string,
  name: string,
  kind: AppKind,
  url: string,
  signIn: string,
  origins: readonly string[],
  domains: readonly string[],
): CatalogApp => ({
  id,
  name,
  kind,
  url,
  watchable: false,
  site: { signIn, origins, domains, signedIn: null, feed: null, feedDocumented: false },
});

const GOOGLE_SIGN_IN = 'https://accounts.google.com';
const MICROSOFT = ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com'] as const;
const MICROSOFT_SIGN_IN = ['https://login.microsoftonline.com', 'https://login.live.com'] as const;

export const APP_CATALOG: readonly CatalogApp[] = [
  // ------------------------------------------------- ads and marketing
  browser(
    'google-ads',
    'Google Ads',
    'marketing',
    'https://ads.google.com/aw/overview',
    'https://ads.google.com/aw/overview',
    ['https://ads.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  browser(
    'google-analytics',
    'Google Analytics',
    'marketing',
    'https://analytics.google.com/analytics/web/',
    'https://analytics.google.com/analytics/web/',
    ['https://analytics.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  browser(
    'search-console',
    'Search Console',
    'marketing',
    'https://search.google.com/search-console',
    'https://search.google.com/search-console',
    ['https://search.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  server('klaviyo', 'Klaviyo', 'marketing', 'https://mcp.klaviyo.com/mcp'),
  {
    ...server('semrush', 'Semrush', 'marketing', 'https://mcp.semrush.com/v2/mcp'),
    key: {
      page: 'https://developer.semrush.com/api/v3/introduction/semrush-mcp/',
      header: 'authorization',
      prefix: 'Apikey ',
    },
  },
  server('similarweb', 'Similarweb', 'marketing', 'https://mcp.similarweb.com'),
  {
    ...server('brevo', 'Brevo', 'marketing', 'https://mcp.brevo.com/v1/brevo/mcp'),
    key: bearer('https://developers.brevo.com/docs/mcp-protocol'),
  },
  server('customerio', 'Customer.io', 'marketing', 'https://mcp.customer.io/mcp'),
  server('kit', 'Kit', 'marketing', 'https://app.kit.com/mcp'),
  server('buffer', 'Buffer', 'marketing', 'https://mcp.buffer.com/mcp'),
  {
    ...server('apollo', 'Apollo', 'marketing', 'https://mcp.apollo.io/mcp'),
    key: { page: 'https://docs.apollo.io/docs/create-api-key', header: 'x-api-key', prefix: '' },
  },
  server('close', 'Close', 'marketing', 'https://mcp.close.com/mcp'),
  server('attio', 'Attio', 'marketing', 'https://mcp.attio.com/mcp'),
  server('pipedrive', 'Pipedrive', 'marketing', 'https://mcp.pipedrive.ai/mcp'),
  browser(
    'hubspot',
    'HubSpot',
    'marketing',
    'https://app.hubspot.com/',
    'https://app.hubspot.com/login',
    ['https://app.hubspot.com'],
    ['hubspot.com'],
  ),

  // ------------------------------------------------- data and backends
  server('supabase', 'Supabase', 'data', 'https://mcp.supabase.com/mcp'),
  {
    ...server('neon', 'Neon', 'data', 'https://mcp.neon.tech/mcp'),
    key: bearer('https://neon.com/docs/manage/api-keys'),
  },
  server('prisma', 'Prisma', 'data', 'https://mcp.prisma.io/mcp'),
  server('planetscale', 'PlanetScale', 'data', 'https://mcp.pscale.dev/mcp/planetscale'),
  server('airtable', 'Airtable', 'data', 'https://mcp.airtable.com/mcp'),
  {
    ...server('exa', 'Exa', 'data', 'https://mcp.exa.ai/mcp'),
    key: bearer('https://dashboard.exa.ai/api-keys'),
  },
  server('firecrawl', 'Firecrawl', 'data', 'https://mcp.firecrawl.dev/v2/mcp-oauth'),
  {
    ...server('apify', 'Apify', 'data', 'https://mcp.apify.com'),
    key: bearer('https://docs.apify.com/mcp'),
  },
  browser(
    'google-drive',
    'Google Drive',
    'data',
    'https://drive.google.com/',
    'https://drive.google.com/',
    ['https://drive.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  browser(
    'google-sheets',
    'Google Sheets',
    'data',
    'https://docs.google.com/spreadsheets/',
    'https://docs.google.com/spreadsheets/',
    ['https://docs.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),

  // ------------------------------------------------- selling and money
  {
    ...server('stripe', 'Stripe', 'money', 'https://mcp.stripe.com'),
    key: bearer('https://docs.stripe.com/mcp'),
  },
  server('paypal', 'PayPal', 'money', 'https://mcp.paypal.com/mcp'),
  server('mercadopago', 'Mercado Pago', 'money', 'https://mcp.mercadopago.com/mcp'),
  server('wix', 'Wix', 'money', 'https://mcp.wix.com/mcp'),
  server('razorpay', 'Razorpay', 'money', 'https://mcp.razorpay.com/mcp'),
  browser(
    'mercadolibre',
    'Mercado Libre',
    'money',
    'https://www.mercadolibre.com/',
    'https://www.mercadolibre.com/',
    ['https://www.mercadolibre.com'],
    [
      'mercadolibre.com',
      'mercadolibre.com.ar',
      'mercadolibre.com.mx',
      'mercadolibre.com.co',
      'mercadolibre.cl',
      'mercadolivre.com.br',
    ],
  ),
  browser(
    'tiendanube',
    'Tiendanube',
    'money',
    'https://www.tiendanube.com/login',
    'https://www.tiendanube.com/login',
    ['https://www.tiendanube.com'],
    ['tiendanube.com', 'mitiendanube.com'],
  ),
  browser(
    'quickbooks',
    'QuickBooks',
    'money',
    'https://qbo.intuit.com/app/login',
    'https://qbo.intuit.com/app/login',
    ['https://qbo.intuit.com', 'https://accounts.intuit.com'],
    ['intuit.com'],
  ),
  browser(
    'xero',
    'Xero',
    'money',
    'https://go.xero.com/Dashboard/',
    'https://login.xero.com/identity/user/login',
    ['https://go.xero.com', 'https://login.xero.com'],
    ['xero.com'],
  ),

  // ------------------------------------------------------------ messages
  {
    // Gmail's own tool server takes only clients registered beforehand: no app can
    // register itself there. Its own page, signed in to in an agent's browser, is the way in.
    id: 'gmail',
    name: 'Gmail',
    kind: 'messages',
    url: 'https://mail.google.com/mail/',
    watchable: true,
    site: {
      signIn:
        'https://accounts.google.com/ServiceLogin?service=mail&continue=https%3A%2F%2Fmail.google.com%2Fmail%2F',
      origins: ['https://mail.google.com', 'https://accounts.google.com'],
      domains: ['google.com'],
      signedIn: { host: 'mail.google.com', path: '/mail/u/' },
      // Documented for Workspace accounts read with OAuth
      // (developers.google.com/workspace/gmail/gmail_inbox_feed, read 2026-12-07);
      // not for a browser's own sign-in, nor for personal accounts.
      feed: 'https://mail.google.com/mail/feed/atom',
      feedDocumented: false,
    },
  },
  {
    id: 'fastmail',
    name: 'Fastmail',
    kind: 'messages',
    url: 'https://api.fastmail.com/mcp',
    watchable: true,
  },
  browser(
    'google-calendar',
    'Google Calendar',
    'messages',
    'https://calendar.google.com/calendar/',
    'https://calendar.google.com/calendar/',
    ['https://calendar.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  browser(
    'outlook',
    'Outlook',
    'messages',
    'https://outlook.live.com/mail/',
    'https://outlook.live.com/mail/',
    [
      'https://outlook.live.com',
      'https://outlook.office.com',
      'https://outlook.cloud.microsoft',
      ...MICROSOFT_SIGN_IN,
    ],
    [...MICROSOFT, 'cloud.microsoft'],
  ),
  browser(
    'teams',
    'Microsoft Teams',
    'messages',
    'https://teams.microsoft.com/v2/',
    'https://teams.microsoft.com/v2/',
    ['https://teams.microsoft.com', 'https://teams.live.com', ...MICROSOFT_SIGN_IN],
    [...MICROSOFT],
  ),
  browser(
    'slack',
    'Slack',
    'messages',
    'https://app.slack.com/',
    'https://app.slack.com/',
    ['https://app.slack.com', 'https://slack.com'],
    ['slack.com'],
  ),
  browser(
    'zoom',
    'Zoom',
    'messages',
    'https://zoom.us/signin',
    'https://zoom.us/signin',
    ['https://zoom.us'],
    ['zoom.us'],
  ),
  server('intercom', 'Intercom', 'messages', 'https://mcp.intercom.com/mcp'),
  {
    ...server('resend', 'Resend', 'messages', 'https://mcp.resend.com/mcp'),
    key: bearer('https://resend.com/api-keys'),
  },
  browser(
    'zendesk',
    'Zendesk',
    'messages',
    'https://www.zendesk.com/login/',
    'https://www.zendesk.com/login/',
    ['https://www.zendesk.com'],
    ['zendesk.com'],
  ),
  browser(
    'freshdesk',
    'Freshdesk',
    'messages',
    'https://www.freshworks.com/freshdesk/login/',
    'https://www.freshworks.com/freshdesk/login/',
    ['https://www.freshworks.com'],
    ['freshworks.com', 'freshdesk.com'],
  ),
  browser(
    'helpscout',
    'Help Scout',
    'messages',
    'https://secure.helpscout.net/',
    'https://secure.helpscout.net/members/login/',
    ['https://secure.helpscout.net'],
    ['helpscout.net'],
  ),

  // ---------------------------------------------------------------- work
  {
    ...server('linear', 'Linear', 'work', 'https://mcp.linear.app/mcp'),
    key: bearer('https://linear.app/docs/mcp'),
  },
  server('notion', 'Notion', 'work', 'https://mcp.notion.com/mcp'),
  server('atlassian', 'Atlassian', 'work', 'https://mcp.atlassian.com/v2/mcp'),
  server('monday', 'monday.com', 'work', 'https://mcp.monday.com/mcp'),
  server('clickup', 'ClickUp', 'work', 'https://mcp.clickup.com/mcp'),
  server('todoist', 'Todoist', 'work', 'https://ai.todoist.net/mcp'),
  server('miro', 'Miro', 'work', 'https://mcp.miro.com'),
  {
    ...server('smartsheet', 'Smartsheet', 'work', 'https://mcp.smartsheet.com'),
    key: bearer('https://help.smartsheet.com/articles/2482389-generate-API-key'),
    signIn: false,
  },
  server('calendly', 'Calendly', 'work', 'https://mcp.calendly.com'),
  server('webflow', 'Webflow', 'work', 'https://mcp.webflow.com/mcp'),
  server('jotform', 'Jotform', 'work', 'https://mcp.jotform.com'),
  server('typeform', 'Typeform', 'work', 'https://api.typeform.com/mcp'),
  server('fireflies', 'Fireflies', 'work', 'https://api.fireflies.ai/mcp'),
  server('granola', 'Granola', 'work', 'https://mcp.granola.ai/mcp'),
  browser(
    'figma',
    'Figma',
    'work',
    'https://www.figma.com/files/',
    'https://www.figma.com/login',
    ['https://www.figma.com'],
    ['figma.com'],
  ),

  // ---------------------------------------------------- building software
  {
    ...server('github', 'GitHub', 'software', 'https://api.githubcopilot.com/mcp/'),
    key: bearer('https://github.com/settings/personal-access-tokens/new'),
    signIn: false,
  },
  server('gitlab', 'GitLab', 'software', 'https://gitlab.com/api/v4/mcp'),
  server('netlify', 'Netlify', 'software', 'https://mcp.netlify.com/mcp'),
  {
    ...server('cloudflare', 'Cloudflare', 'software', 'https://mcp.cloudflare.com/mcp'),
    key: bearer('https://dash.cloudflare.com/profile/api-tokens'),
  },
  {
    ...server('render', 'Render', 'software', 'https://mcp.render.com/mcp'),
    key: bearer('https://dashboard.render.com/u/settings?add-api-key'),
    signIn: false,
  },
  server('sentry', 'Sentry', 'software', 'https://mcp.sentry.dev/mcp'),
  server('posthog', 'PostHog', 'software', 'https://mcp.posthog.com/mcp'),
  server('amplitude', 'Amplitude', 'software', 'https://mcp.amplitude.com/mcp'),
  server('mixpanel', 'Mixpanel', 'software', 'https://mcp.mixpanel.com/mcp'),
  server('postman', 'Postman', 'software', 'https://mcp.postman.com/mcp'),
  {
    ...server('huggingface', 'Hugging Face', 'software', 'https://huggingface.co/mcp'),
    key: bearer('https://huggingface.co/settings/tokens'),
  },
  server('grafana', 'Grafana', 'software', 'https://mcp.grafana.com/mcp'),
  server('datadog', 'Datadog', 'software', 'https://mcp.datadoghq.com/api/unstable/mcp-server/mcp'),
  server('clerk', 'Clerk', 'software', 'https://mcp.clerk.com/mcp'),
  server('context7', 'Context7', 'software', 'https://mcp.context7.com/mcp'),
  browser(
    'vercel',
    'Vercel',
    'software',
    'https://vercel.com/dashboard',
    'https://vercel.com/login',
    ['https://vercel.com'],
    ['vercel.com'],
  ),

  // --------------------------------------------------------------- social
  {
    ...server('x', 'X', 'social', 'https://api.x.com/mcp'),
    key: bearer('https://docs.x.com/tools/mcp'),
    signIn: false,
  },

  // ----------------------------------------------------------------- hubs
  server('zapier', 'Zapier', 'hubs', 'https://mcp.zapier.com/api/v1/connect'),
  server('make', 'Make', 'hubs', 'https://mcp.make.com/v2'),
  server('composio', 'Composio', 'hubs', 'https://connect.composio.dev/mcp'),
];

export function catalogApp(id: string): CatalogApp | null {
  return APP_CATALOG.find((app) => app.id === id) ?? null;
}

/** How a listed service connects first: the agent's browser, its own sign-in, or a key. */
export function wayOf(app: CatalogApp): AppWay {
  if (app.site !== undefined) return 'browser';
  return app.signIn === false && app.key !== undefined ? 'key' : 'signIn';
}

/** Whether a page's address shows the signed-in state a service describes (`SiteService.signedIn`). */
export function signedInAt(signedIn: SiteService['signedIn'], url: string): boolean {
  if (signedIn === null) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.host === signedIn.host &&
      parsed.pathname.startsWith(signedIn.path)
    );
  } catch {
    return false;
  }
}
