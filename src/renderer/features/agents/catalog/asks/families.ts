/**
 * Which family of requests each app belongs to, and the words it is asked
 * with. An app the catalogue does not list gets the plain ones.
 */
import type { AskStrings } from './strings';

const FAMILIES = {
  mail: ['gmail', 'fastmail', 'outlook'],
  calendar: ['google-calendar', 'outlook-calendar'],
  booking: ['calcom', 'calendly'],
  chat: ['slack', 'teams', 'whatsapp', 'discord'],
  support: ['intercom', 'zendesk', 'freshdesk', 'helpscout'],
  issues: ['linear', 'atlassian', 'github', 'gitlab'],
  tasks: ['trello', 'todoist', 'clickup', 'monday', 'ticktick', 'basecamp', 'smartsheet', 'asana'],
  docs: ['notion', 'evernote'],
  reading: ['readwise'],
  meetings: ['fathom', 'granola', 'fireflies', 'zoom'],
  design: ['figma', 'miro'],
  slides: ['gamma'],
  site: ['framer', 'webflow', 'wordpress', 'wix'],
  forms: ['tally', 'typeform', 'jotform'],
  ads: ['google-ads', 'meta-ads', 'windsor'],
  newsletter: ['mailchimp', 'klaviyo', 'brevo', 'beehiiv', 'kit', 'customerio', 'resend'],
  social: ['metricool', 'buffer'],
  posts: ['x'],
  sales: ['hubspot', 'attio', 'pipedrive', 'close', 'apollo'],
  seo: ['search-console', 'semrush', 'similarweb'],
  payments: ['stripe', 'paypal', 'mercadopago', 'razorpay', 'paddle', 'revenuecat'],
  books: ['mercury', 'quickbooks', 'xero'],
  shop: ['shopify', 'mercadolibre', 'tiendanube'],
  files: ['google-drive', 'dropbox'],
  tables: ['airtable', 'google-sheets'],
  database: ['supabase', 'neon', 'planetscale', 'prisma'],
  search: ['exa', 'tavily', 'firecrawl'],
  papers: ['consensus'],
  learn: ['context7', 'microsoft-learn'],
  deploys: ['vercel', 'netlify', 'cloudflare', 'render', 'railway', 'expo'],
  errors: ['sentry', 'grafana', 'datadog', 'incidentio'],
  product: ['posthog', 'mixpanel', 'amplitude', 'google-analytics'],
  tool: ['apify', 'postman', 'clerk', 'huggingface', 'zapier', 'make', 'composio'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type AskFamily = keyof typeof FAMILIES;

const FAMILY_OF: ReadonlyMap<string, AskFamily> = new Map(
  (Object.entries(FAMILIES) as [AskFamily, readonly string[]][]).flatMap(([family, services]) =>
    services.map((service): [string, AskFamily] => [service, family]),
  ),
);

/** A listed service's family, or null for one with none yet. */
export function familyOf(service: string | null): AskFamily | null {
  return service === null ? null : (FAMILY_OF.get(service) ?? null);
}

function said(words: AskStrings, key: string, app: string): string | null {
  const value = (words as Record<string, unknown>)[key];
  if (typeof value === 'function') return (value as (app: string) => string)(app);
  return typeof value === 'string' ? value : null;
}

export interface Asks {
  /** Three things to ask, each sent as it reads. */
  readonly asks: readonly string[];
  /** What an agent can keep an eye on with it; null for an app where nothing arrives. */
  readonly watch: string | null;
}

/** What to ask an agent with this app, in the interface's language. */
export function asksFor(service: string | null, app: string, words: AskStrings): Asks {
  const family = familyOf(service) ?? 'tool';
  return {
    asks: [1, 2, 3]
      .map((n) => said(words, `${family}${n}`, app))
      .filter((text): text is string => text !== null),
    watch: said(words, `${family}Watch`, app),
  };
}
