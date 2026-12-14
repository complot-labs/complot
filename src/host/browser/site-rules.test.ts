import { describe, expect, it } from 'vitest';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { browserMigrations, SiteRules, siteOf, twinOrigins } from './sites';

/**
 * What "Always allow <site>" covers. One site is one host (and port), with
 * or without a leading `www.`, over http or https. A subdomain is another
 * site: one host may serve many owners' pages, and a rule covers what the
 * person read on the card, nothing wider.
 */
describe('the same site', () => {
  it('is the host with or without www, whatever the scheme or the page', () => {
    expect(siteOf('https://shop.example')).toBe('shop.example');
    expect(siteOf('https://www.shop.example')).toBe('shop.example');
    expect(siteOf('http://WWW.Shop.Example')).toBe('shop.example');
    expect(siteOf('https://shop.example:8443')).toBe('shop.example:8443');
    expect(siteOf('https://pay.shop.example')).toBe('pay.shop.example');
    expect(siteOf('file:///C:/x')).toBeNull();
    expect(siteOf('not a url')).toBeNull();
  });

  it('reaches main with both addresses, since main compares origins exactly', () => {
    expect(twinOrigins('https://shop.example')).toEqual([
      'https://shop.example',
      'https://www.shop.example',
    ]);
    expect(twinOrigins('https://www.shop.example')).toEqual([
      'https://www.shop.example',
      'https://shop.example',
    ]);
  });

  it('covers every page of the site, and not its subdomains or another agent', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, [{ domain: 'browser', migrations: browserMigrations }], silent);
    const rules = new SiteRules(db);
    rules.set('agent:a1', 'https://shop.example', 'allow');
    expect(rules.rule('agent:a1', 'https://shop.example')).toBe('allow');
    expect(rules.rule('agent:a1', 'https://www.shop.example')).toBe('allow');
    expect(rules.rule('agent:a1', 'http://shop.example')).toBe('allow');
    expect(rules.rule('agent:a1', 'https://pay.shop.example')).toBeNull();
    expect(rules.rule('agent:a1', 'https://shop.example.evil.example')).toBeNull();
    expect(rules.rule('agent:a2', 'https://shop.example')).toBeNull();
    expect(rules.rule('person', 'https://shop.example')).toBeNull();
    // A "never" for the same site wins.
    rules.set('agent:a1', 'https://www.shop.example', 'deny');
    expect(rules.rule('agent:a1', 'https://shop.example')).toBe('deny');
  });
});
