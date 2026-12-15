import { describe, expect, it } from 'vitest';
import { accountKey, cleanLabel, isAddress, maskAddress } from './accounts';

describe('maskAddress', () => {
  it('keeps a third of the name, one to three characters, and the domain', () => {
    expect(maskAddress('ana@example.com')).toBe('a…@example.com');
    expect(maskAddress('julian@example.com')).toBe('ju…@example.com');
    expect(maskAddress('maria.fernanda@example.com')).toBe('mar…@example.com');
  });

  it('never shows the whole name', () => {
    expect(maskAddress('a@example.com')).toBe('…@example.com');
    expect(maskAddress('ab@example.com')).toBe('a…@example.com');
  });

  it('shows more of the beginning when two addresses of one domain would read the same', () => {
    const work = 'julian.work@example.com';
    const home = 'julian.home@example.com';
    expect(maskAddress(work, [work, home])).toBe('julian.w…@example.com');
    expect(maskAddress(home, [work, home])).toBe('julian.h…@example.com');
    // Another domain already tells them apart.
    expect(maskAddress(work, ['julian.home@example.org'])).toBe('jul…@example.com');
  });

  it('keeps two apart when one name starts the other, still hiding a character of each', () => {
    const short = 'ana@example.com';
    const long = 'anab@example.com';
    expect(maskAddress(short, [long])).toBe('an…@example.com');
    expect(maskAddress(long, [short])).toBe('ana…@example.com');
  });

  it('leaves what is not an address as it is', () => {
    expect(maskAddress('Example Org')).toBe('Example Org');
    expect(isAddress('Example Org')).toBe(false);
    expect(isAddress(' x@example.com ')).toBe(true);
  });
});

describe('accountKey', () => {
  it('is the same for the same tool and address, whatever the case', () => {
    expect(accountKey('codex', 'Ana@Example.com')).toBe(accountKey('codex', 'ana@example.com'));
  });

  it('differs by tool and by address, and never holds the address', () => {
    const key = accountKey('codex', 'ana@example.com');
    expect(key).toMatch(/^mail:[0-9a-f]{16}$/);
    expect(key).not.toContain('ana');
    expect(accountKey('cursor', 'ana@example.com')).not.toBe(key);
    expect(accountKey('codex', 'bea@example.com')).not.toBe(key);
  });

  it('is the home for an account the tool does not name by its address', () => {
    expect(accountKey('grok', null)).toBe('home');
    expect(accountKey('claude', 'Example Org')).toBe('home');
  });
});

describe('cleanLabel', () => {
  it('keeps one trimmed line of at most 32 characters', () => {
    expect(cleanLabel('  Main 2 \n')).toBe('Main 2');
    expect(cleanLabel('a'.repeat(40))).toHaveLength(32);
    expect(cleanLabel('Work\tlaptop')).toBe('Work laptop');
  });
});
