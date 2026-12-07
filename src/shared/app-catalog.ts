/**
 * The services the Apps page lists: each publishes its own tool server behind
 * its own sign-in, and lets an app like this one register itself. Every
 * address is the one the service's own documentation gives, checked against
 * its published sign-in metadata on 2026-12-06. Nothing here is guessed: a
 * service whose server could not be checked that way is not listed.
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
  /** The tool server's address, from the service's own documentation. */
  readonly url: string;
  /** Watches make sense for it: it holds mail that arrives. */
  readonly watchable: boolean;
}

export const APP_CATALOG: readonly CatalogApp[] = [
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
