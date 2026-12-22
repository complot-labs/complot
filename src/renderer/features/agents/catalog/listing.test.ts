import { describe, expect, it } from 'vitest';
import type { AppSignState, AppTransport, ConnectedApp } from '../../../../shared/agents';
import {
  APP_CATALOG,
  APP_KINDS,
  catalogApp,
  needsOwnApp,
  OWN_APP_PORT,
  ownAppRedirect,
  SET_ASIDE,
  STARTERS,
  wayOf,
} from '../../../../shared/app-catalog';
import { asksFor, familyOf } from './asks/families';
import { askStrings } from './asks/strings';
import { firstOf, startersOf } from './columns';
import { KEYWORDS } from './entries/keywords';
import { entryStrings } from './entries/strings';
import {
  asideLine,
  connectedAs,
  entryLine,
  entryState,
  failedTest,
  feedFailureWords,
  feedWords,
  fold,
  groupLabel,
  keyFailureWords,
  keyHint,
  mailAddressOf,
  mailFailureWords,
  ownAppWords,
  searchCatalog,
  setAsideFor,
  storeAddressOf,
  storeFailureWords,
  storeWords,
  tileText,
  wayLine,
} from './listing';

const en = entryStrings.en;
const es = entryStrings.es;

const app = (id: string, transport: AppTransport, state: AppSignState | null): ConnectedApp => ({
  id,
  name: id,
  transport,
  grants: [],
  lastTest: null,
  createdAt: 1,
  updatedAt: 1,
  ...(state === null ? {} : { signIn: { state, reason: null, detail: null, at: 1, hosts: [] } }),
});

describe('the catalogue', () => {
  it('gives every listed service a line, a group and a way, in both languages', () => {
    expect(APP_CATALOG.length).toBeGreaterThanOrEqual(80);
    for (const entry of APP_CATALOG) {
      expect(entryLine(entry.id, en), entry.id).not.toBe('');
      expect(entryLine(entry.id, es), entry.id).not.toBe('');
      expect(APP_KINDS).toContain(entry.kind);
      // A service that takes a key names the narrowest one to make, and where.
      if (entry.key !== undefined) {
        expect(keyHint(entry.id, en), entry.id).not.toBe('');
        expect(keyHint(entry.id, es), entry.id).not.toBe('');
        expect(entry.key.page.startsWith('https://'), entry.id).toBe(true);
      }
      // The way that asks least is first: an app of the person's own only where there is
      // nothing else.
      if (wayOf(entry) === 'ownApp') expect(entry.site, entry.id).toBeUndefined();
      // Three things to ask with it, in both languages, and never the plain ones of an unlisted app.
      expect(familyOf(entry.id), entry.id).not.toBeNull();
      for (const w of [askStrings.en, askStrings.es]) {
        const { asks } = asksFor(entry.id, entry.name, w);
        expect(new Set(asks).size, entry.id).toBe(3);
        for (const ask of asks) expect(ask.length, ask).toBeLessThanOrEqual(90);
      }
      // Plain words to find it by what it does, in both languages.
      expect(KEYWORDS.en[entry.id], entry.id).toBeTruthy();
      expect(KEYWORDS.es[entry.id], entry.id).toBeTruthy();
      // The person's own app: three steps, its page, its fields, in both languages.
      if (entry.ownApp !== undefined) {
        expect(entry.ownApp.page.startsWith('https://'), entry.id).toBe(true);
        for (const w of [en, es]) {
          const own = ownAppWords(entry, w);
          expect(
            own.steps.every((step) => step !== ''),
            entry.id,
          ).toBe(true);
          expect(own.steps.length, entry.id).toBe(entry.ownApp.filled === true ? 2 : 3);
          expect(own.link, entry.id).not.toBe(entry.name);
        }
      }
    }
    for (const id of STARTERS) expect(catalogApp(id), id).not.toBeNull();
    const ids = APP_CATALOG.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(entryLine('nothing-listed', en)).toBe('');
  });

  it('groups by kind in its order, in the person’s language, leaving out none', () => {
    const groups = searchCatalog('', en, 'en');
    // No group is too small to be one: each holds three or more.
    for (const group of groups) expect(group.entries.length, group.kind).toBeGreaterThanOrEqual(3);
    expect(groups.map((g) => g.kind)).toEqual(APP_KINDS);
    expect(groups.reduce((n, g) => n + g.entries.length, 0)).toBe(APP_CATALOG.length);
    expect(groups[0]?.label).toBe('Mail, calendar and chat');
    expect(searchCatalog('', es, 'es')[0]?.label).toBe('Correo, calendario y chat');
    // What asks for an app of the person's own, and nothing less, goes last in its group.
    for (const group of groups) {
      const own = group.entries.map(needsOwnApp);
      expect(own, group.kind).toEqual([...own].sort((a, b) => Number(a) - Number(b)));
    }
    expect(groups.find((g) => g.kind === 'marketing')?.entries.at(-1)?.id).toBe('meta-ads');
    expect(groupLabel('money', es)).toBe('Pagos y tiendas');
  });

  it('fills whole rows at any number of columns', () => {
    for (const columns of [1, 2, 3, 4, 5, 6]) {
      expect(firstOf(columns) % columns, `${columns}`).toBe(0);
      expect(firstOf(columns)).toBeGreaterThanOrEqual(8);
      const shown = startersOf(columns, STARTERS.length);
      expect(shown % columns, `${columns}`).toBe(0);
      expect(shown).toBeLessThanOrEqual(STARTERS.length);
    }
    expect([firstOf(4), firstOf(3), startersOf(4, 10), startersOf(3, 10)]).toEqual([8, 9, 8, 6]);
    // With most of them connected, what is left still shows.
    expect(startersOf(4, 3)).toBe(3);
    expect(startersOf(4, 0)).toBe(0);
  });

  it('finds by name, by what a service does and by group, without case or accents', () => {
    const names = (query: string, w = en) =>
      searchCatalog(query, w, w === en ? 'en' : 'es').flatMap((g) => g.entries.map((e) => e.name));
    expect(names('stripe')).toEqual(['Stripe']);
    expect(names('SUPA')).toEqual(['Supabase']);
    // What it does, in its line or its plain words: invoices are Stripe's too.
    expect(names('invoices')).toEqual(
      expect.arrayContaining(['Stripe', 'PayPal', 'QuickBooks', 'Xero']),
    );
    expect(names('facturas', es)).toEqual(
      expect.arrayContaining(['Stripe', 'PayPal', 'QuickBooks', 'Xero']),
    );
    expect(names('crm')).toEqual(expect.arrayContaining(['HubSpot', 'Pipedrive', 'Close']));
    // A group's name finds the whole group, and a line that says the same word.
    expect(names('automation')).toEqual(
      expect.arrayContaining(['Apify', 'Zapier', 'Make', 'Composio']),
    );
    // Accents do not matter, either way.
    expect(names('automatizacion', es)).toEqual(
      expect.arrayContaining(['Apify', 'Zapier', 'Make', 'Composio']),
    );
    expect(fold('Búsqueda')).toBe('busqueda');
    // Every word must be found; a search that finds nothing finds no group.
    expect(names('google ads')).toEqual(['Google Ads', 'Windsor.ai']);
    expect(searchCatalog('zzzz', en, 'en')).toEqual([]);
  });

  it('answers a wanted service that is not offered with why and what works instead', () => {
    expect(setAsideFor('salesforce').map((a) => a.id)).toEqual(['salesforce']);
    // Shopify is offered now, through the app's own connector: no line sets it aside.
    expect(setAsideFor('shopify')).toEqual([]);
    // So is Mailchimp, by its own server.
    expect(setAsideFor('mailchimp')).toEqual([]);
    expect(setAsideFor('box').map((a) => a.id)).toEqual(['box']);
    expect(setAsideFor('')).toEqual([]);
    for (const aside of SET_ASIDE) {
      for (const w of [en, es]) {
        const line = asideLine(aside, w, w === en ? 'en' : 'es');
        // Its own reason, then what works instead or that nothing does: two sentences.
        expect(line, aside.id).not.toContain(w.asideNot(aside.name));
        expect(line.split('. ').length, aside.id).toBe(2);
        expect(line.endsWith('.'), aside.id).toBe(true);
      }
      for (const id of aside.instead) expect(catalogApp(id), id).not.toBeNull();
      // Not offered means not listed under the same name, in any way: a search never says that
      // a service is not offered above the service itself.
      expect(
        APP_CATALOG.some((entry) => entry.name === aside.name || entry.id === aside.id),
        aside.id,
      ).toBe(false);
    }
  });

  it('gives every neutral tile a text no other listed service has', () => {
    const texts = APP_CATALOG.map((entry) => tileText(entry.name, entry.id).toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) expect(text.length).toBeLessThanOrEqual(2);
    // Two words: their initials, skipping a first word other names share.
    expect(tileText('Search Console', 'search-console')).toBe('SC');
    expect(tileText('Google Ads', 'google-ads')).toBe('Ad');
    expect(tileText('Google Analytics', 'google-analytics')).toBe('An');
    // A word with two capitals keeps them; else its first two letters.
    expect(tileText('HubSpot', null)).toBe('HS');
    expect(tileText('Semrush', 'semrush')).toBe('Se');
    expect(tileText('Similarweb', 'similarweb')).toBe('Si');
    // An app that is not listed still gets a tile.
    expect(tileText('Price list', null)).toBe('PL');
  });

  it('words the steps of the person’s own app with the service’s own words', () => {
    const meta = catalogApp('meta-ads');
    if (meta === null) throw new Error('not listed');
    expect(ownAppWords(meta, en).steps).toEqual([
      'At Meta for Developers, create an app with the use case “Create & manage ads with ads MCP server”',
      'Add this address to its Valid OAuth Redirect URIs, and keep the app in development mode',
      'Paste its App ID below',
    ]);
    expect(ownAppWords(meta, en).link).toBe('Open developers.facebook.com');
    expect(
      asideLine(
        SET_ASIDE.find((a) => a.id === 'instagram') as (typeof SET_ASIDE)[number],
        es,
        'es',
      ),
    ).toBe(
      'Los términos de Meta prohíben el uso automatizado de Instagram. Lo que sirve en su lugar: Metricool o Buffer.',
    );
    // Slack's page opens with the whole app in it: create it, copy its ID.
    const slack = catalogApp('slack');
    if (slack === null) throw new Error('not listed');
    expect(ownAppWords(slack, en).steps).toEqual([
      'Open Slack’s page, where the app comes filled in: pick your workspace and choose “Create”',
      'Copy its Client ID from “Basic Information”, the page that opens, and paste it below',
    ]);
    const page = new URL(slack.ownApp?.page ?? '');
    const manifest = JSON.parse(page.searchParams.get('manifest_json') ?? '{}');
    expect(manifest.oauth_config).toMatchObject({
      redirect_urls: [ownAppRedirect()],
      pkce_enabled: true,
    });
    expect(manifest.settings.is_mcp_enabled).toBe(true);
    // The sign-in asks for what the app was made with, no more.
    expect(slack.ownApp?.scope?.split(' ')).toEqual(manifest.oauth_config.scopes.user);
  });

  it('words where a calendar’s private address is, with its service’s own words', () => {
    const google = catalogApp('google-calendar');
    const outlook = catalogApp('outlook-calendar');
    if (google === null || outlook === null) throw new Error('not listed');
    expect(feedWords(google, es, 'es')).toEqual([
      'Abrir la configuración de Google Calendar y elegir el calendario en «Configuración de mis calendarios»',
      'Copiar la «Dirección secreta en formato iCal», cerca del final de su página',
    ]);
    expect(feedWords(google, en, 'en')).toEqual([
      'Open Google Calendar’s settings and choose your calendar under “Settings for my calendars”',
      'Copy the “Secret address in iCal format” near the end of its page',
    ]);
    for (const entry of [google, outlook]) {
      for (const [language, w] of [
        ['en', en],
        ['es', es],
      ] as const) {
        expect(feedWords(entry, w, language)).toHaveLength(2);
        expect(feedWords(entry, w, language).join(' ')).not.toMatch(/“”|«»|undefined/);
        expect(feedFailureWords('refused', null, entry, w)).toContain(entry.name);
      }
    }
  });

  it('returns the person’s own app to one fixed address on this computer', () => {
    expect(ownAppRedirect()).toBe(`http://localhost:${OWN_APP_PORT}/callback`);
    const google = catalogApp('gmail');
    if (google === null) throw new Error('not listed');
    // Google's Desktop clients take this computer's address without the person adding it.
    expect(ownAppWords(google, en).addsAddress).toBe(false);
    expect(ownAppWords(catalogApp('hubspot') as NonNullable<typeof google>, en).addsAddress).toBe(
      true,
    );
    expect(ownAppWords(catalogApp('dropbox') as NonNullable<typeof google>, en).clientId).toBe(
      'App key',
    );
    expect(ownAppWords(catalogApp('meta-ads') as NonNullable<typeof google>, en).clientId).toBe(
      'App ID',
    );
  });

  it('says how each one connects, in one line', () => {
    const line = (id: string) =>
      wayLine(catalogApp(id) as NonNullable<ReturnType<typeof catalogApp>>, en);
    expect(line('notion')).toBe('Notion’s own server, with your sign-in');
    expect(line('semrush')).toBe('Semrush’s own server, with your sign-in or a key');
    expect(line('github')).toBe('GitHub’s own server, with a key');
    expect(line('zendesk')).toBe('In an agent’s browser, signed in as you');
    expect(line('hubspot')).toBe('In an agent’s browser, signed in as you');
    expect(line('slack')).toBe('In an agent’s browser, signed in as you');
    expect(line('dropbox')).toBe('Dropbox’s own server, through an app you register with Dropbox');
    expect(line('google-calendar')).toBe('Your calendar’s private address, read only');
    expect(line('microsoft-learn')).toBe(
      'Microsoft Learn’s own server, with nothing to sign in to',
    );
    expect(line('shopify')).toBe('Shopify’s own API, through an app you make for your store');
    expect(line('gmail')).toBe('Gmail’s own mail servers, with an app password');
    expect(line('whatsapp')).toBe('In an agent’s browser, signed in as you');
    expect(line('discord')).toBe('In an agent’s browser, signed in as you');
  });

  it('words a mailbox’s refusals in one line each, with one action, never with the password', () => {
    const gmail = catalogApp('gmail') as NonNullable<ReturnType<typeof catalogApp>>;
    const say = (failed: Parameters<typeof mailFailureWords>[0]) =>
      mailFailureWords(failed, gmail, en);
    expect(say('address')).toEqual({
      words: 'Enter your whole Gmail address',
      action: 'address',
    });
    expect(say('refused')).toEqual({
      words: 'Gmail did not take this address and app password',
      action: 'password',
    });
    expect(say('appPassword')).toEqual({
      words: 'Gmail wants an app password here, not your account’s password',
      action: 'password',
    });
    expect(say('imapOff').action).toBe('again');
    expect(say('webLogin').words).toBe('Gmail asks you to sign in on its website first');
    expect(say('busy').words).toBe('Gmail has too many connections open. Try again in a minute.');
    expect(say('unreachable')).toEqual({
      words: 'Gmail did not answer. Try again.',
      action: 'again',
    });
    for (const failed of [
      'refused',
      'appPassword',
      'imapOff',
      'webLogin',
      'busy',
      'address',
      'unreachable',
      'timeout',
      'storage',
    ] as const) {
      expect(mailFailureWords(failed, gmail, es).words).not.toBe('');
    }
    // A mailbox connected before shows its address; any other key does not.
    const mailbox = app(
      'gmail',
      {
        kind: 'key',
        url: 'imaps://imap.gmail.com:993',
        service: 'gmail',
        header: '',
        prefix: '',
        account: 'invented.person@example.com',
      },
      'connected',
    );
    expect(mailAddressOf(mailbox)).toBe('invented.person@example.com');
    expect(
      mailAddressOf(
        app(
          'gh',
          { kind: 'key', url: 'https://example.com', service: 'github', header: 'a', prefix: '' },
          'connected',
        ),
      ),
    ).toBeNull();
  });

  it('words a store’s steps in Shopify’s own words, and each refusal with one action', () => {
    const shopify = catalogApp('shopify') as NonNullable<ReturnType<typeof catalogApp>>;
    const words = storeWords(shopify, en);
    expect(words.steps).toEqual([
      'In Shopify’s Dev Dashboard, choose “Create app” and name the app',
      'In its Scopes, add the ones below, then choose “Release”',
      'Choose “Install app” and pick your store',
      'Paste its Client ID and Client secret from its Settings below',
    ]);
    expect(words.link).toBe('Open dev.shopify.com');
    expect(words.scopes.split(', ')).toContain('write_inventory');
    expect(words.customers).toBe(
      'For customers, also ask for customer data in its Access requests',
    );
    expect(storeWords(shopify, es).steps.every((step) => step !== '')).toBe(true);
    const say = (failed: Parameters<typeof storeFailureWords>[0]) =>
      storeFailureWords(failed, null, shopify, 'harbor-goods.myshopify.com', en);
    expect(say('noStore')).toEqual({
      words: 'No store answers at harbor-goods.myshopify.com',
      action: 'address',
    });
    expect(say('refused')).toEqual({
      words: 'The store refused this Admin API access token',
      action: 'token',
    });
    expect(say('unknownClient').action).toBe('clientId');
    expect(say('wrongSecret')).toEqual({
      words: 'Shopify refused this Client secret',
      action: 'secret',
    });
    expect(say('noScope').action).toBe('page');
    expect(say('busy')).toEqual({
      words: 'Shopify asked to slow down. Try again in a minute.',
      action: 'again',
    });
    // A store connected before: its own address, never a key's server.
    const held = app(
      'shop',
      {
        kind: 'key',
        url: 'https://harbor-goods.myshopify.com',
        service: 'shopify',
        header: 'x-shopify-access-token',
        prefix: '',
      },
      'connected',
    );
    expect(storeAddressOf(held)).toBe('harbor-goods.myshopify.com');
    expect(
      storeAddressOf(
        app(
          'gh',
          { kind: 'key', url: 'https://example.com', service: 'github', header: 'a', prefix: '' },
          'connected',
        ),
      ),
    ).toBeNull();
  });

  it('tells where a service stands from the apps connected', () => {
    const stripe = catalogApp('stripe');
    const gmail = catalogApp('gmail');
    if (stripe === null || gmail === null) throw new Error('not listed');
    const key: AppTransport = {
      kind: 'key',
      url: 'https://mcp.example/',
      service: 'stripe',
      header: 'authorization',
      prefix: 'Bearer ',
    };
    const site = (agentId: string): AppTransport => ({
      kind: 'site',
      url: 'https://mail.example/',
      signIn: 'https://mail.example/signin',
      service: 'gmail',
      agentId,
      origins: [],
      domains: [],
    });
    expect(entryState(stripe, [])).toBeNull();
    expect(entryState(stripe, [app('a', key, 'lapsed')])).toBe('lapsed');
    expect(entryState(stripe, [app('a', key, 'failed')])).toBeNull();
    const apps = [app('a', site('one'), 'failed'), app('b', site('two'), 'connected')];
    expect(connectedAs(gmail, apps)).toHaveLength(2);
    expect(entryState(gmail, apps)).toBe('connected');
    expect(connectedAs(stripe, apps)).toEqual([]);
  });

  it('words a key that did not work, and what to do, never with the key', () => {
    expect(keyFailureWords('refused', null, en)).toBe(
      'The service refused this key. Check it and its permissions.',
    );
    expect(keyFailureWords('status', '500', en)).toBe('The server answered 500. Nothing was kept.');
    expect(keyFailureWords('timeout', null, es)).toBe(
      'El servidor tardó demasiado en responder. Reintentar.',
    );
    for (const failed of ['unreachable', 'protocol', 'storage'] as const) {
      expect(keyFailureWords(failed, null, en)).toMatch(/\.$/);
    }
  });
});

describe('a held sign-in’s last Test', () => {
  const account: AppTransport = { kind: 'account', url: 'https://mail.example/mcp', service: null };
  const tested = (at: number, ok: boolean, signedAt: number): ConnectedApp => ({
    ...app('mail', account, 'connected'),
    signIn: { state: 'connected', reason: null, detail: null, at: signedAt, hosts: [] },
    lastTest: {
      ok,
      tools: ok ? ['list_mail'] : [],
      error: ok ? null : 'The app did not answer in time',
      reason: ok ? null : 'timeout',
      at,
      ms: 10_000,
    },
  });

  it('is said when it failed while the sign-in still holds', () => {
    expect(failedTest(tested(200, false, 100))?.reason).toBe('timeout');
  });

  it('is not said once it answered, or when it came before this sign-in', () => {
    expect(failedTest(tested(200, true, 100))).toBeNull();
    // The Test that found the last sign-in lapsed is not this sign-in's.
    expect(failedTest(tested(50, false, 100))).toBeNull();
    expect(failedTest(app('mail', account, 'connected'))).toBeNull();
  });
});
