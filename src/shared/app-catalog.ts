/**
 * The services the Apps page lists, and the one way each connects that is
 * true for it. Every address is the one the service's own documentation
 * gives, checked against its published sign-in metadata and its own pages on
 * 2026-12-21 (D:/Complot/research/reports/tools22/apps.md holds the page each
 * claim comes from). Nothing here is guessed: a service whose server could
 * not be checked that way is not listed that way.
 *
 * The ways in:
 * - a mailbox, through the app's own small mail connector over the service's
 *   own IMAP and SMTP servers (`mail`), signed in with an app password the
 *   person makes on the service's own page and types here;
 * - a calendar, through the app's own small reader of the address the
 *   service gives each person for their calendar (`feed`): it only reads;
 * - its own tool server with its own sign-in, where any app may register
 *   itself;
 * - its own tool server that asks nobody to sign in (`open`);
 * - its own tool server with its own sign-in, through an app the person
 *   registers once in their own account with the service (`ownApp`), for a
 *   service that lets in only apps registered with it. Offered only where the
 *   service's own pages say such an app works for its owner without the
 *   service's review, and that it may return to this computer's own address;
 * - its own tool server with a key the person makes on the service's own page
 *   and pastes (`key`); a service that has both offers the key as a second way;
 * - in the agent's browser (`site`), for a service whose own server lets no
 *   app like this one in: the person signs in themselves, in one agent's own
 *   browser, and that agent uses the service there as the person would. Only
 *   a service whose terms do not forbid automated use is listed this way,
 *   with two exceptions the owner chose: WhatsApp and Discord forbid
 *   automating a personal account, so on their pages the agent reads freely
 *   but every send is asked of the person, each time, whatever the room's
 *   level and whatever was answered before (`asksEverySend`,
 *   src/host/browser/policy.ts), and nothing sends there unattended;
 * - a store, through the app's own small connector over the service's own
 *   API (`store`), for a service with no tool server for its admin: the
 *   person makes an app for their own store on the service's developer page
 *   and gives the store's address and what that page gives them.
 */

import type { Language } from './i18n';

/** The groups the catalogue is shown in. */
export type AppKind =
  | 'messages'
  | 'work'
  | 'notes'
  | 'marketing'
  | 'money'
  | 'data'
  | 'software'
  | 'hubs';

/** In the order most people need them: what a day is made of first. */
export const APP_KINDS: readonly AppKind[] = [
  'messages',
  'work',
  'notes',
  'marketing',
  'money',
  'data',
  'software',
  'hubs',
];

/**
 * How a listed service connects: the app's own mail connector, its own
 * calendar reader, the service's own sign-in, the person's own app, a pasted
 * key, the agent's browser, the app's own connector to a store, or nothing at
 * all (its server answers anyone).
 */
export type AppWay = 'mail' | 'feed' | 'signIn' | 'ownApp' | 'key' | 'browser' | 'store' | 'open';

/**
 * The port of the address a service sends the person back to after signing
 * in through their own app. It is fixed, because the person types the whole
 * address into their app's settings once, before the first sign-in.
 */
export const OWN_APP_PORT = 38917;

/** The address the person's own app returns to: this computer, on `port`. */
export function ownAppRedirect(port: number = OWN_APP_PORT): string {
  return `http://localhost:${port}/callback`;
}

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
  /** Set for a service whose own server lets in only an app the person registers with it. */
  readonly ownApp?: OwnAppWay;
  /** Set for a store reached through the app's own connector over the service's API. */
  readonly store?: StoreWay;
  /** Set for a mailbox reached through the app's own mail connector with an app password. */
  readonly mail?: MailWay;
  /** Set for a calendar read at the address the service gives the person for it. */
  readonly feed?: FeedWay;
  /** Its server answers anyone: connecting it asks for nothing. */
  readonly open?: true;
}

/**
 * A calendar read through the app's own reader, at the address the service
 * gives a person for their own calendar in iCal format. It is read-only by the
 * service's own word, and whoever has it can read the calendar, so it is kept
 * as a key is: sealed, never shown again, sent to that service alone. Pages,
 * read 2026-12-21:
 * - support.google.com/calendar/answer/37648, "Get your calendar (view only)":
 *   the "Secret address in iCal format" in the calendar's settings; a work or
 *   school account may not show it;
 * - support.microsoft.com, "Share your calendar in Outlook.com", "Publish your
 *   calendar": the ICS link under Shared calendars.
 */
export interface FeedWay {
  /** Where the person finds the address (opened in the system browser). */
  readonly page: string;
  readonly help: string;
  /** The only hosts an address may be at, and what its path begins with. */
  readonly hosts: readonly string[];
  readonly path: string;
  /**
   * The service's own words the steps quote, as its settings say them in each
   * language (from its help page in that language): the person reads there the
   * words they see here.
   */
  readonly terms: Readonly<Record<Language, readonly string[]>>;
}

/**
 * A mailbox reached through the app's own mail connector, over the service's
 * own IMAP and SMTP servers with an app password: a password the service
 * makes for one program, which the person creates on its own page and types
 * here. Google's pages, read 2026-12-21:
 * - support.google.com/accounts/answer/185833: app passwords need 2-Step
 *   Verification, and are made at myaccount.google.com/apppasswords; not
 *   offered for work or school accounts, with Advanced Protection, or when
 *   2-Step Verification uses security keys only;
 * - support.google.com/mail/answer/7126229: IMAP is always on in Gmail;
 * - developers.google.com/workspace/gmail/imap/imap-smtp: imap.gmail.com 993
 *   and smtp.gmail.com 465, both over TLS;
 * - developers.google.com/workspace/gmail/imap/imap-extensions: X-GM-RAW
 *   takes Gmail's own search words, X-GM-MSGID is a message's lasting id,
 *   labels change with X-GM-LABELS, and "All Mail" is the `\All` mailbox.
 */
export interface MailWay {
  /** Whose account the app password is made in, as the steps name it. */
  readonly maker: string;
  readonly imap: { readonly host: string; readonly port: number };
  readonly smtp: { readonly host: string; readonly port: number };
  /** Where the person turns on 2-Step Verification (opened in the system browser). */
  readonly twoStep: string;
  /** Where the person creates an app password (opened in the system browser). */
  readonly appPasswords: string;
  /** The service's own page about app passwords. */
  readonly help: string;
}

/**
 * A store reached through the app's own connector over the service's own API,
 * with an app the person makes for their own store. The service gives that
 * app a client ID and a secret (traded for a token that lasts a day), or, for
 * an app made the older way, an access token. The steps are the interface's
 * words; the page each claim comes from is in apps-truth.md.
 */
export interface StoreWay {
  /** Where the person makes the app (opened in the system browser). */
  readonly page: string;
  /** The service's own page with these steps. */
  readonly help: string;
  /** The scopes the connector's tools use, as the service writes them. */
  readonly scopes: readonly string[];
  /** The service's own names for the client ID, its secret, and the older token. */
  readonly idLabel: string;
  readonly secretLabel: string;
  readonly tokenLabel: string;
  /** The service's own words the steps quote (its pages, menus and fields). */
  readonly terms: readonly string[];
}

/**
 * A service's own server, reached through an app the person registers once in
 * their own account with the service. The steps are the interface's words; the
 * page each claim comes from is in apps-truth.md.
 */
export interface OwnAppWay {
  /** The service's own page where the app is registered (opened in the system browser). */
  readonly page: string;
  /** The server's address, when it is not the entry's `url` (an entry also used in a browser). */
  readonly url?: string;
  /** The service gives the app a secret that its sign-in needs. */
  readonly secret: boolean;
  /** The scopes to ask for, where the service's own page names fewer than its server lists. */
  readonly scope?: string;
  /** The service's own name for the app's ID, and for its secret: as its page writes them. */
  readonly idLabel: string;
  readonly secretLabel?: string;
  /**
   * The service's own words the steps quote (its menus, its fields, its use
   * case), in its own language: the steps' words put them in place.
   */
  readonly terms: readonly string[];
  /** `page` opens with the whole app filled in: it is made with one press and has one ID to copy. */
  readonly filled?: true;
}

/**
 * A wanted service that is not offered, for a search that names it: the
 * catalogue answers in one line why, and what works instead (`instead`:
 * listed entries' ids, maybe none). The reasons are in apps-truth.md.
 */
export interface SetAside {
  readonly id: string;
  readonly name: string;
  /** Whose terms or platform the reason names, when not the service itself. */
  readonly maker?: string;
  readonly instead: readonly string[];
}

export const SET_ASIDE: readonly SetAside[] = [
  { id: 'salesforce', name: 'Salesforce', instead: [] },
  { id: 'box', name: 'Box', instead: ['google-drive', 'dropbox'] },
  { id: 'instagram', name: 'Instagram', maker: 'Meta', instead: ['metricool', 'buffer'] },
  { id: 'facebook-pages', name: 'Facebook Pages', maker: 'Meta', instead: ['metricool', 'buffer'] },
  { id: 'tiktok-ads', name: 'TikTok Ads', maker: 'TikTok', instead: ['windsor'] },
  { id: 'linkedin-ads', name: 'LinkedIn Ads', maker: 'LinkedIn', instead: ['windsor'] },
  // metricool.com/mcp (read 2026-12-22): its server reads the YouTube channels linked to it.
  { id: 'youtube', name: 'YouTube', instead: ['metricool'] },
  { id: 'whatsapp-business', name: 'WhatsApp Business', maker: 'Meta', instead: ['whatsapp'] },
  { id: 'square', name: 'Square', instead: [] },
];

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

/**
 * A Google Workspace server through the person's own Google Cloud client:
 * developers.google.com/workspace/guides/configure-mcp-servers (its personal
 * mode "works only for your Google Account and doesn't require app
 * verification"), as a Desktop app client, which returns to a loopback address
 * (developers.google.com/identity/protocols/oauth2/native-app).
 */
const googleApp = (url: string): OwnAppWay => ({
  page: 'https://developers.google.com/workspace/guides/configure-mcp-servers',
  url,
  secret: true,
  idLabel: 'Client ID',
  secretLabel: 'Client secret',
  terms: ['Desktop app', 'Use this client for an AI-powered agent'],
});
const MICROSOFT = ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com'] as const;
const MICROSOFT_SIGN_IN = ['https://login.microsoftonline.com', 'https://login.live.com'] as const;

/** What Slack's own page for its tool server names for reading, searching and sending. */
const SLACK_SCOPES = [
  'search:read.public',
  'search:read.private',
  'search:read.im',
  'search:read.mpim',
  'search:read.files',
  'search:read.users',
  'channels:read',
  'channels:history',
  'groups:read',
  'groups:history',
  'im:read',
  'im:history',
  'mpim:read',
  'mpim:history',
  'files:read',
  'users:read',
  'reactions:read',
  'reactions:write',
  'chat:write',
  'canvases:read',
  'canvases:write',
] as const;

/**
 * Slack's page for a new app, with the whole app filled in (docs.slack.dev,
 * "Configuring apps with app manifests", the link that shares a manifest):
 * the return address of this computer, PKCE on, its tool server on, and the
 * scopes above.
 */
const SLACK_APP = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(
  JSON.stringify({
    display_information: { name: 'Complot' },
    oauth_config: {
      redirect_urls: [ownAppRedirect()],
      scopes: { user: SLACK_SCOPES },
      pkce_enabled: true,
    },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
      is_mcp_enabled: true,
    },
  }),
)}`;

export const APP_CATALOG: readonly CatalogApp[] = [
  // ----------------------------------------------- mail, calendar and messages
  {
    // Gmail's own tool server takes only clients registered beforehand: no app can
    // register itself there. The person's own Google client is one; its own page,
    // signed in to in an agent's browser, is the other way in.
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
    ownApp: googleApp('https://gmailmcp.googleapis.com/mcp/v1'),
    // First of its three ways: the person's own app password, as a mail program uses it.
    mail: {
      maker: 'Google',
      imap: { host: 'imap.gmail.com', port: 993 },
      smtp: { host: 'smtp.gmail.com', port: 465 },
      twoStep: 'https://myaccount.google.com/signinoptions/two-step-verification',
      appPasswords: 'https://myaccount.google.com/apppasswords',
      help: 'https://support.google.com/accounts/answer/185833',
    },
  },
  {
    ...browser(
      'google-calendar',
      'Google Calendar',
      'messages',
      'https://calendar.google.com/calendar/',
      'https://calendar.google.com/calendar/',
      ['https://calendar.google.com', GOOGLE_SIGN_IN],
      ['google.com'],
    ),
    ownApp: googleApp('https://calendarmcp.googleapis.com/mcp/v1'),
    // First of its three ways, and the one anybody has: it only reads.
    feed: {
      page: 'https://calendar.google.com/calendar/r/settings',
      help: 'https://support.google.com/calendar/answer/37648',
      hosts: ['calendar.google.com', 'www.google.com'],
      path: '/calendar/ical/',
      terms: {
        en: ['Settings for my calendars', 'Secret address in iCal format'],
        es: ['Configuración de mis calendarios', 'Dirección secreta en formato iCal'],
      },
    },
  },
  {
    ...browser(
      'slack',
      'Slack',
      'messages',
      'https://app.slack.com/',
      'https://app.slack.com/',
      ['https://app.slack.com', 'https://slack.com'],
      ['slack.com'],
    ),
    // docs.slack.dev/ai/slack-mcp-server/: internal apps may use it, once MCP is on for them; docs.slack.dev/authentication/using-pkce:
    // with PKCE on, a localhost return address is a desktop one and the exchange carries no secret.
    ownApp: {
      page: SLACK_APP,
      filled: true,
      scope: SLACK_SCOPES.join(' '),
      url: 'https://mcp.slack.com/mcp',
      secret: false,
      idLabel: 'Client ID',
      terms: ['Create', 'Basic Information'],
    },
  },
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
  {
    id: 'outlook-calendar',
    name: 'Outlook Calendar',
    kind: 'messages',
    url: 'https://outlook.live.com/calendar/',
    watchable: false,
    feed: {
      page: 'https://outlook.live.com/calendar/0/options/calendar/SharedCalendars',
      help: 'https://support.microsoft.com/en-us/office/share-your-calendar-in-outlook-com-0fc1cb48-569d-4d1e-ac20-5a9b3f5e6ff2',
      hosts: ['outlook.live.com', 'outlook.office365.com', 'outlook.office.com'],
      path: '/owa/calendar/',
      terms: {
        en: ['Publish a calendar', 'Can view all details', 'Publish', 'ICS'],
        es: ['Publicar un calendario', 'Puede ver todos los detalles', 'Publicar', 'ICS'],
      },
    },
  },
  // web.whatsapp.com: the person links it with their phone there. Its address does not change
  // once linked, so the person says they did when they hand the page back.
  browser(
    'whatsapp',
    'WhatsApp',
    'messages',
    'https://web.whatsapp.com/',
    'https://web.whatsapp.com/',
    ['https://web.whatsapp.com'],
    ['whatsapp.com'],
  ),
  {
    // discord.com/login takes a signed-in person to the app under discord.com/channels/.
    id: 'discord',
    name: 'Discord',
    kind: 'messages',
    url: 'https://discord.com/channels/@me',
    watchable: false,
    site: {
      signIn: 'https://discord.com/login',
      origins: ['https://discord.com'],
      domains: ['discord.com'],
      signedIn: { host: 'discord.com', path: '/channels/' },
      feed: null,
      feedDocumented: false,
    },
  },
  browser(
    'teams',
    'Microsoft Teams',
    'messages',
    'https://teams.microsoft.com/v2/',
    'https://teams.microsoft.com/v2/',
    ['https://teams.microsoft.com', 'https://teams.live.com', ...MICROSOFT_SIGN_IN],
    [...MICROSOFT],
  ),
  {
    id: 'fastmail',
    name: 'Fastmail',
    kind: 'messages',
    url: 'https://api.fastmail.com/mcp',
    watchable: true,
  },
  server('intercom', 'Intercom', 'messages', 'https://mcp.intercom.com/mcp'),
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
    'zoom',
    'Zoom',
    'messages',
    'https://zoom.us/signin',
    'https://zoom.us/signin',
    ['https://zoom.us'],
    ['zoom.us'],
  ),
  {
    ...server('resend', 'Resend', 'messages', 'https://mcp.resend.com/mcp'),
    key: bearer('https://resend.com/api-keys'),
  },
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

  // ---------------------------------------------------------------------- work
  {
    ...server('linear', 'Linear', 'work', 'https://mcp.linear.app/mcp'),
    key: bearer('https://linear.app/docs/mcp'),
  },
  server('atlassian', 'Atlassian', 'work', 'https://mcp.atlassian.com/v2/mcp'),
  server('trello', 'Trello', 'work', 'https://mcp.trello.com/v1'),
  server('todoist', 'Todoist', 'work', 'https://ai.todoist.net/mcp'),
  server('clickup', 'ClickUp', 'work', 'https://mcp.clickup.com/mcp'),
  server('monday', 'monday.com', 'work', 'https://mcp.monday.com/mcp'),
  server('calcom', 'Cal.com', 'work', 'https://mcp.cal.com/mcp'),
  server('calendly', 'Calendly', 'work', 'https://mcp.calendly.com'),
  server('ticktick', 'TickTick', 'work', 'https://mcp.ticktick.com'),
  server('basecamp', 'Basecamp', 'work', 'https://mcp.basecamp.com/mcp'),
  {
    ...server('smartsheet', 'Smartsheet', 'work', 'https://mcp.smartsheet.com'),
    key: bearer('https://help.smartsheet.com/articles/2482389-generate-API-key'),
    signIn: false,
  },
  {
    // developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server: an MCP app made at
    // app.asana.com/0/my-apps (client ID and secret); localhost return addresses in its examples.
    ...server('asana', 'Asana', 'work', 'https://mcp.asana.com/v2/mcp'),
    ownApp: {
      page: 'https://app.asana.com/0/my-apps',
      secret: true,
      idLabel: 'Client ID',
      secretLabel: 'Client secret',
      terms: ['MCP app', 'Redirect URLs', 'Manage distribution'],
    },
  },

  // ----------------------------------------------- documents, design and sites
  server('notion', 'Notion', 'notes', 'https://mcp.notion.com/mcp'),
  browser(
    'figma',
    'Figma',
    'notes',
    'https://www.figma.com/files/',
    'https://www.figma.com/login',
    ['https://www.figma.com'],
    ['figma.com'],
  ),
  server('gamma', 'Gamma', 'notes', 'https://mcp.gamma.app/mcp'),
  server('miro', 'Miro', 'notes', 'https://mcp.miro.com'),
  server('evernote', 'Evernote', 'notes', 'https://mcp.evernote.com/mcp'),
  server('fathom', 'Fathom', 'notes', 'https://api.fathom.ai/mcp'),
  server('granola', 'Granola', 'notes', 'https://mcp.granola.ai/mcp'),
  server('fireflies', 'Fireflies', 'notes', 'https://api.fireflies.ai/mcp'),
  server('framer', 'Framer', 'notes', 'https://mcp.framer.com/mcp'),
  server('webflow', 'Webflow', 'notes', 'https://mcp.webflow.com/mcp'),
  server('wordpress', 'WordPress.com', 'notes', 'https://public-api.wordpress.com/wpcom/v2/mcp/v1'),
  server('tally', 'Tally', 'notes', 'https://api.tally.so/mcp'),
  server('typeform', 'Typeform', 'notes', 'https://api.typeform.com/mcp'),
  server('jotform', 'Jotform', 'notes', 'https://mcp.jotform.com'),
  server('readwise', 'Readwise', 'notes', 'https://mcp2.readwise.io/mcp'),

  // ------------------------------------------------------- marketing and sales
  browser(
    'google-ads',
    'Google Ads',
    'marketing',
    'https://ads.google.com/aw/overview',
    'https://ads.google.com/aw/overview',
    ['https://ads.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  server('windsor', 'Windsor.ai', 'marketing', 'https://mcp.windsor.ai/'),
  {
    ...browser(
      'hubspot',
      'HubSpot',
      'marketing',
      'https://app.hubspot.com/',
      'https://app.hubspot.com/login',
      ['https://app.hubspot.com'],
      ['hubspot.com'],
    ),
    // developers.hubspot.com/docs/apps/developer-platform/build-apps/create-a-custom-mcp-connector:
    // an MCP connector made in the person's own account gives a client ID and secret.
    ownApp: {
      page: 'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/create-a-custom-mcp-connector',
      url: 'https://mcp.hubspot.com/',
      secret: true,
      idLabel: 'Client ID',
      secretLabel: 'Client secret',
      terms: ['Development', 'MCP Connectors', 'Redirect URL'],
    },
  },
  server('mailchimp', 'Mailchimp', 'marketing', 'https://mcp.mailchimp.com/mcp'),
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
  server('metricool', 'Metricool', 'marketing', 'https://ai.metricool.com/mcp'),
  server('buffer', 'Buffer', 'marketing', 'https://mcp.buffer.com/mcp'),
  server('klaviyo', 'Klaviyo', 'marketing', 'https://mcp.klaviyo.com/mcp'),
  {
    ...server('brevo', 'Brevo', 'marketing', 'https://mcp.brevo.com/v1/brevo/mcp'),
    key: bearer('https://developers.brevo.com/docs/mcp-protocol'),
  },
  server('beehiiv', 'beehiiv', 'marketing', 'https://mcp.beehiiv.com/mcp'),
  server('kit', 'Kit', 'marketing', 'https://app.kit.com/mcp'),
  server('attio', 'Attio', 'marketing', 'https://mcp.attio.com/mcp'),
  server('pipedrive', 'Pipedrive', 'marketing', 'https://mcp.pipedrive.ai/mcp'),
  server('close', 'Close', 'marketing', 'https://mcp.close.com/mcp'),
  {
    ...server('apollo', 'Apollo', 'marketing', 'https://mcp.apollo.io/mcp'),
    key: { page: 'https://docs.apollo.io/docs/create-api-key', header: 'x-api-key', prefix: '' },
  },
  {
    ...server('semrush', 'Semrush', 'marketing', 'https://mcp.semrush.com/v2/mcp'),
    key: {
      page: 'https://developer.semrush.com/api/v3/introduction/semrush-mcp/',
      header: 'authorization',
      prefix: 'Apikey ',
    },
  },
  server('similarweb', 'Similarweb', 'marketing', 'https://mcp.similarweb.com'),
  server('customerio', 'Customer.io', 'marketing', 'https://mcp.customer.io/mcp'),
  {
    ...server('x', 'X', 'marketing', 'https://api.x.com/mcp'),
    key: bearer('https://docs.x.com/tools/mcp'),
    signIn: false,
  },
  {
    // developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-get-started:
    // your own Meta app with the ads MCP use case, its app ID as the client ID, no secret.
    // Its scopes: ads_mcp_management plus ads_read or ads_management.
    ...server('meta-ads', 'Meta Ads', 'marketing', 'https://mcp.facebook.com/ads'),
    ownApp: {
      page: 'https://developers.facebook.com/apps',
      secret: false,
      scope: 'ads_mcp_management ads_read ads_management',
      idLabel: 'App ID',
      terms: [
        'Meta for Developers',
        'Create & manage ads with ads MCP server',
        'Valid OAuth Redirect URIs',
      ],
    },
  },

  // --------------------------------------------------------- selling and money
  {
    ...server('stripe', 'Stripe', 'money', 'https://mcp.stripe.com'),
    key: bearer('https://docs.stripe.com/mcp'),
  },
  {
    // shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard and
    // .../authentication-authorization/access-tokens (read 2026-12-14): no tool server of
    // Shopify's serves a store's admin, so the app's own connector speaks its Admin GraphQL
    // API. An app made in the Dev Dashboard for the person's own store gives a client ID and
    // secret (client credentials grant, a token for 24 hours); an app made in the store's
    // admin before 2026 gives an Admin API access token.
    id: 'shopify',
    name: 'Shopify',
    kind: 'money',
    url: 'https://admin.shopify.com',
    watchable: false,
    store: {
      page: 'https://dev.shopify.com/dashboard/',
      help: 'https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard',
      scopes: [
        'read_orders',
        'read_products',
        'write_products',
        'read_customers',
        'read_inventory',
        'write_inventory',
        'read_locations',
        'write_merchant_managed_fulfillment_orders',
      ],
      idLabel: 'Client ID',
      secretLabel: 'Client secret',
      tokenLabel: 'Admin API access token',
      terms: [
        'Dev Dashboard',
        'Create app',
        'Scopes',
        'Release',
        'Install app',
        'Settings',
        'Access requests',
      ],
    },
  },
  server('paypal', 'PayPal', 'money', 'https://mcp.paypal.com/mcp'),
  server('mercadopago', 'Mercado Pago', 'money', 'https://mcp.mercadopago.com/mcp'),
  server('mercury', 'Mercury', 'money', 'https://mcp.mercury.com/mcp'),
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
  server('paddle', 'Paddle', 'money', 'https://mcp.paddle.com/mcp'),
  {
    // revenuecat.com/docs/tools/mcp/setup: its sign-in is open to a list of clients; an API v2
    // secret key is "supported by all MCP clients".
    ...server('revenuecat', 'RevenueCat', 'money', 'https://mcp.revenuecat.ai/mcp'),
    key: bearer('https://www.revenuecat.com/docs/projects/authentication'),
    signIn: false,
  },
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
  server('wix', 'Wix', 'money', 'https://mcp.wix.com/mcp'),
  server('razorpay', 'Razorpay', 'money', 'https://mcp.razorpay.com/mcp'),

  // --------------------------------------------------- files, data and the web
  {
    ...browser(
      'google-drive',
      'Google Drive',
      'data',
      'https://drive.google.com/',
      'https://drive.google.com/',
      ['https://drive.google.com', GOOGLE_SIGN_IN],
      ['google.com'],
    ),
    ownApp: googleApp('https://drivemcp.googleapis.com/mcp/v1'),
  },
  browser(
    'google-sheets',
    'Google Sheets',
    'data',
    'https://docs.google.com/spreadsheets/',
    'https://docs.google.com/spreadsheets/',
    ['https://docs.google.com', GOOGLE_SIGN_IN],
    ['google.com'],
  ),
  server('airtable', 'Airtable', 'data', 'https://mcp.airtable.com/mcp'),
  server('supabase', 'Supabase', 'data', 'https://mcp.supabase.com/mcp'),
  {
    // exa.ai/docs/get-started/exa-mcp: `?login` asks for the sign-in at once; a key goes without it.
    ...server('exa', 'Exa', 'data', 'https://mcp.exa.ai/mcp?login'),
    key: { ...bearer('https://dashboard.exa.ai/api-keys'), url: 'https://mcp.exa.ai/mcp' },
  },
  server('tavily', 'Tavily', 'data', 'https://mcp.tavily.com/mcp/'),
  server('firecrawl', 'Firecrawl', 'data', 'https://mcp.firecrawl.dev/v2/mcp-oauth'),
  {
    ...server('apify', 'Apify', 'data', 'https://mcp.apify.com'),
    key: bearer('https://docs.apify.com/mcp'),
  },
  server('consensus', 'Consensus', 'data', 'https://mcp.consensus.app/mcp'),
  {
    ...server('neon', 'Neon', 'data', 'https://mcp.neon.tech/mcp'),
    key: bearer('https://neon.com/docs/manage/api-keys'),
  },
  server('planetscale', 'PlanetScale', 'data', 'https://mcp.pscale.dev/mcp/planetscale'),
  server('prisma', 'Prisma', 'data', 'https://mcp.prisma.io/mcp'),
  {
    // help.dropbox.com/integrations/connect-dropbox-mcp-server: any other client uses its own
    // Dropbox app (app key and secret); a new app "will only be authorized for you".
    ...server('dropbox', 'Dropbox', 'data', 'https://mcp.dropbox.com/mcp'),
    ownApp: {
      page: 'https://www.dropbox.com/developers/apps',
      secret: true,
      idLabel: 'App key',
      secretLabel: 'App secret',
      terms: ['App Console', 'Scoped access', 'Full Dropbox', 'Redirect URIs'],
    },
  },

  // --------------------------------------------------------- building software
  {
    ...server('github', 'GitHub', 'software', 'https://api.githubcopilot.com/mcp/'),
    // docs.github.com, "Managing your personal access tokens": the page opens with the token
    // filled in by its address, so the person only presses Generate.
    key: bearer(
      'https://github.com/settings/personal-access-tokens/new?name=Complot&description=Complot+agents&expires_in=90&contents=read&issues=write&pull_requests=write&actions=read',
    ),
    signIn: false,
  },
  browser(
    'vercel',
    'Vercel',
    'software',
    'https://vercel.com/dashboard',
    'https://vercel.com/login',
    ['https://vercel.com'],
    ['vercel.com'],
  ),
  server('sentry', 'Sentry', 'software', 'https://mcp.sentry.dev/mcp'),
  {
    ...server('cloudflare', 'Cloudflare', 'software', 'https://mcp.cloudflare.com/mcp'),
    key: bearer('https://dash.cloudflare.com/profile/api-tokens'),
  },
  server('expo', 'Expo', 'software', 'https://mcp.expo.dev/mcp'),
  server('railway', 'Railway', 'software', 'https://mcp.railway.com'),
  server('netlify', 'Netlify', 'software', 'https://mcp.netlify.com/mcp'),
  server('gitlab', 'GitLab', 'software', 'https://gitlab.com/api/v4/mcp'),
  {
    ...server('render', 'Render', 'software', 'https://mcp.render.com/mcp'),
    key: bearer('https://dashboard.render.com/u/settings?add-api-key'),
    signIn: false,
  },
  server('posthog', 'PostHog', 'software', 'https://mcp.posthog.com/mcp'),
  server('mixpanel', 'Mixpanel', 'software', 'https://mcp.mixpanel.com/mcp'),
  server('amplitude', 'Amplitude', 'software', 'https://mcp.amplitude.com/mcp'),
  server('grafana', 'Grafana', 'software', 'https://mcp.grafana.com/mcp'),
  // docs.datadoghq.com/mcp_server/setup: the US1 site's address; other sites have their own.
  server('datadog', 'Datadog', 'software', 'https://mcp.datadoghq.com/v1/mcp'),
  server('incidentio', 'incident.io', 'software', 'https://mcp.incident.io/mcp'),
  server('postman', 'Postman', 'software', 'https://mcp.postman.com/mcp'),
  server('clerk', 'Clerk', 'software', 'https://mcp.clerk.com/mcp'),
  {
    ...server('huggingface', 'Hugging Face', 'software', 'https://huggingface.co/mcp?login'),
    key: { ...bearer('https://huggingface.co/settings/tokens'), url: 'https://huggingface.co/mcp' },
  },
  server('context7', 'Context7', 'software', 'https://mcp.context7.com/mcp/oauth'),
  {
    // learn.microsoft.com/en-us/training/support/mcp: public documentation, no sign-in.
    ...server(
      'microsoft-learn',
      'Microsoft Learn',
      'software',
      'https://learn.microsoft.com/api/mcp',
    ),
    open: true,
  },

  // ---------------------------------------------------------------------- hubs
  server('zapier', 'Zapier', 'hubs', 'https://mcp.zapier.com/api/v1/connect'),
  server('make', 'Make', 'hubs', 'https://mcp.make.com/v2'),
  server('composio', 'Composio', 'hubs', 'https://connect.composio.dev/mcp'),
];

/** Letters and digits only, in small letters: how two spellings of a name are compared. */
export function plainName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const KNOWN: ReadonlySet<string> = new Set(
  [...APP_CATALOG, ...SET_ASIDE].flatMap((one) => [plainName(one.name), plainName(one.id)]),
);

/**
 * Whether the words name a service the app lists or sets aside. The catalogue
 * has the answer for it (its own way in, or why there is none), so a search
 * of the public registry offers nobody else's connector under that name.
 */
export function namesKnownService(words: string): boolean {
  return KNOWN.has(plainName(words));
}

export function catalogApp(id: string): CatalogApp | null {
  return APP_CATALOG.find((app) => app.id === id) ?? null;
}

/**
 * How a listed service connects first: the way that asks least of the person.
 * An app of the person's own takes steps on the service's pages, so it is
 * first only where there is nothing else: the agent's browser, one press, goes
 * before it, and the page offers it under that one.
 */
export function wayOf(app: CatalogApp): AppWay {
  if (app.mail !== undefined) return 'mail';
  if (app.feed !== undefined) return 'feed';
  if (app.store !== undefined) return 'store';
  if (app.site !== undefined) return 'browser';
  if (app.ownApp !== undefined) return 'ownApp';
  if (app.open) return 'open';
  return app.signIn === false && app.key !== undefined ? 'key' : 'signIn';
}

/**
 * Whether connecting it means setting an app up on the service's own pages
 * first and nothing less: such an entry goes after the others of its group.
 */
export function needsOwnApp(app: CatalogApp): boolean {
  return wayOf(app) === 'ownApp';
}

/**
 * What most people connect first, shown before the kinds, as many as fill whole rows: mail,
 * calendar, code, notes, chat and files; then one more of what a day is made of.
 */
export const STARTERS: readonly string[] = [
  'gmail',
  'google-calendar',
  'github',
  'notion',
  'slack',
  'google-drive',
  'whatsapp',
  'linear',
  'figma',
  'trello',
];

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
