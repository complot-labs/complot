import { describe, expect, it } from 'vitest';
import type { AppSignState, AppTransport, ConnectedApp } from '../../../../shared/agents';
import { APP_CATALOG, APP_KINDS, catalogApp, wayOf } from '../../../../shared/app-catalog';
import { entryStrings } from './entries/strings';
import {
  connectedAs,
  entryLine,
  entryState,
  fold,
  groupLabel,
  keyFailureWords,
  keyHint,
  searchCatalog,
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
      // One way is true for each: a site to sign in to, or its own server.
      expect(wayOf(entry) === 'browser').toBe(entry.site !== undefined);
    }
    const ids = APP_CATALOG.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(entryLine('nothing-listed', en)).toBe('');
  });

  it('groups by kind in its order, in the person’s language, leaving out none', () => {
    const groups = searchCatalog('', en);
    expect(groups.map((g) => g.kind)).toEqual(APP_KINDS);
    expect(groups.reduce((n, g) => n + g.entries.length, 0)).toBe(APP_CATALOG.length);
    expect(groups[0]?.label).toBe('Marketing and sales');
    expect(searchCatalog('', es)[0]?.label).toBe('Marketing y ventas');
    expect(groupLabel('money', es)).toBe('Pagos y tiendas');
  });

  it('finds by name, by what a service does and by group, without case or accents', () => {
    const names = (query: string, w = en) =>
      searchCatalog(query, w).flatMap((g) => g.entries.map((e) => e.name));
    expect(names('stripe')).toEqual(['Stripe']);
    expect(names('SUPA')).toEqual(['Supabase']);
    // What it does: every entry whose line speaks of invoices.
    expect(names('invoices')).toEqual(expect.arrayContaining(['PayPal', 'QuickBooks', 'Xero']));
    // A group's name finds the whole group, and a line that says the same word.
    expect(names('automation')).toEqual(['Apify', 'Zapier', 'Make', 'Composio']);
    // Accents do not matter, either way.
    expect(names('automatizacion', es)).toEqual(['Apify', 'Zapier', 'Make', 'Composio']);
    expect(fold('Búsqueda')).toBe('busqueda');
    // Every word must be found; a search that finds nothing finds no group.
    expect(names('google ads')).toEqual(['Google Ads']);
    expect(searchCatalog('zzzz', en)).toEqual([]);
  });

  it('says how each one connects, in one line', () => {
    const line = (id: string) =>
      wayLine(catalogApp(id) as NonNullable<ReturnType<typeof catalogApp>>, en);
    expect(line('notion')).toBe('Its own server · your sign-in');
    expect(line('semrush')).toBe('Its own server · your sign-in or a key');
    expect(line('github')).toBe('Its own server · a key');
    expect(line('hubspot')).toBe('In an agent’s browser');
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
