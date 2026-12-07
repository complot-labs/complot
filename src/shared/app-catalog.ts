/**
 * The services the Apps page lists. Most publish their own tool server behind
 * their own sign-in, and let an app like this one register itself: every such
 * address is the one the service's own documentation gives, checked against
 * its published sign-in metadata on 2026-12-06. Nothing here is guessed: a
 * service whose server could not be checked that way is not listed that way.
 *
 * A service whose tool server lets no app register itself may be listed with
 * a second way in (`site`): the person signs in themselves, in one agent's
 * own browser, and that agent uses the service there as the person would.
 */

export type AppKind = 'mail' | 'productivity' | 'design' | 'developer' | 'business';

export const APP_KINDS: readonly AppKind[] = [
  'mail',
  'productivity',
  'design',
  'developer',
  'business',
];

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
   * from the page's cookies.
   */
  readonly signedIn: { readonly host: string; readonly path: string };
  /** The unread-mail feed a signed-in browser can read, for a watch; `null` for none. */
  readonly feed: string | null;
  /**
   * Whether the service documents that feed for a browser's own sign-in.
   * `false`: it answers a signed-in browser, but its documentation describes
   * it only for another use, and the interface says so.
   */
  readonly feedDocumented: boolean;
}

export const APP_CATALOG: readonly CatalogApp[] = [
  {
    // Gmail's own tool server takes only clients registered beforehand: no app can
    // register itself there. Its own page, signed in to in an agent's browser, is the way in.
    id: 'gmail',
    name: 'Gmail',
    kind: 'mail',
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
    kind: 'mail',
    url: 'https://api.fastmail.com/mcp',
    watchable: true,
  },
  {
    id: 'linear',
    name: 'Linear',
    kind: 'productivity',
    url: 'https://mcp.linear.app/mcp',
    watchable: false,
  },
  {
    id: 'notion',
    name: 'Notion',
    kind: 'productivity',
    url: 'https://mcp.notion.com/mcp',
    watchable: false,
  },
  {
    id: 'todoist',
    name: 'Todoist',
    kind: 'productivity',
    url: 'https://ai.todoist.net/mcp',
    watchable: false,
  },
  {
    id: 'clickup',
    name: 'ClickUp',
    kind: 'productivity',
    url: 'https://mcp.clickup.com/mcp',
    watchable: false,
  },
  {
    id: 'airtable',
    name: 'Airtable',
    kind: 'productivity',
    url: 'https://mcp.airtable.com/mcp',
    watchable: false,
  },
  { id: 'miro', name: 'Miro', kind: 'design', url: 'https://mcp.miro.com', watchable: false },
  {
    id: 'sentry',
    name: 'Sentry',
    kind: 'developer',
    url: 'https://mcp.sentry.dev/mcp',
    watchable: false,
  },
  {
    id: 'supabase',
    name: 'Supabase',
    kind: 'developer',
    url: 'https://mcp.supabase.com/mcp',
    watchable: false,
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    kind: 'developer',
    url: 'https://huggingface.co/mcp',
    watchable: false,
  },
  {
    id: 'stripe',
    name: 'Stripe',
    kind: 'business',
    url: 'https://mcp.stripe.com',
    watchable: false,
  },
  {
    id: 'intercom',
    name: 'Intercom',
    kind: 'business',
    url: 'https://mcp.intercom.com/mcp',
    watchable: false,
  },
];

export function catalogApp(id: string): CatalogApp | null {
  return APP_CATALOG.find((app) => app.id === id) ?? null;
}

/** Whether a page's address shows the signed-in state a service describes (`SiteService.signedIn`). */
export function signedInAt(signedIn: SiteService['signedIn'], url: string): boolean {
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
