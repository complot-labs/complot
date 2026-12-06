import { describe, expect, it } from 'vitest';
import type { LoadError } from '../../../shared/browser';
import { LANGUAGES } from '../../../shared/i18n';
import { FAILURE_KINDS, failureOf, failureWords } from './failure';
import { browserViewStrings } from './strings';

const error = (code: number, description: string): LoadError => ({
  code,
  description,
  url: 'http://127.0.0.1:9/',
});

describe('why a page could not be opened', () => {
  it('names the common network failures from their code', () => {
    expect(failureOf(error(-102, 'ERR_CONNECTION_REFUSED')).kind).toBe('refused');
    expect(failureOf(error(-105, 'ERR_NAME_NOT_RESOLVED')).kind).toBe('notFound');
    expect(failureOf(error(-7, 'ERR_TIMED_OUT')).kind).toBe('timedOut');
    expect(failureOf(error(-118, 'ERR_CONNECTION_TIMED_OUT')).kind).toBe('timedOut');
    expect(failureOf(error(-106, 'ERR_INTERNET_DISCONNECTED')).kind).toBe('offline');
    expect(failureOf(error(-312, 'ERR_UNSAFE_PORT')).kind).toBe('unsafePort');
    expect(failureOf(error(-20, 'ERR_BLOCKED_BY_CLIENT')).kind).toBe('blocked');
  });

  it('reads every certificate failure as one', () => {
    expect(failureOf(error(-200, 'ERR_CERT_COMMON_NAME_INVALID')).kind).toBe('certificate');
    expect(failureOf(error(-201, 'ERR_CERT_DATE_INVALID')).kind).toBe('certificate');
    expect(failureOf(error(-202, 'ERR_CERT_AUTHORITY_INVALID')).kind).toBe('certificate');
    expect(failureOf(error(-299, 'ERR_CERT_SOMETHING_NEW')).kind).toBe('certificate');
  });

  it('keeps a general sentence for a code it does not know', () => {
    expect(failureOf(error(-324, 'ERR_EMPTY_RESPONSE')).kind).toBe('other');
    expect(failureOf(error(-999, 'ERR_NEVER_SEEN')).kind).toBe('other');
  });

  it('offers Try again only where trying again can help', () => {
    expect(failureOf(error(-102, 'ERR_CONNECTION_REFUSED')).retry).toBe(true);
    expect(failureOf(error(-999, 'ERR_NEVER_SEEN')).retry).toBe(true);
    // The browser refuses that port every time: only another address can work.
    expect(failureOf(error(-312, 'ERR_UNSAFE_PORT')).retry).toBe(false);
  });

  it('says it in words in both languages, never as the identifier', () => {
    for (const language of LANGUAGES) {
      const s = browserViewStrings[language];
      const lines = new Set<string>();
      for (const kind of FAILURE_KINDS) {
        const line = failureWords(kind, s);
        expect(line, `${language} ${kind}`).not.toBe('');
        expect(line).not.toMatch(/ERR_|_/);
        lines.add(line);
      }
      // Each failure is told apart from the others.
      expect(lines.size).toBe(FAILURE_KINDS.length);
    }
  });

  it('writes the address once: not again under the address field', () => {
    const s = browserViewStrings.en;
    expect(s.pageFailed).not.toContain('127.0.0.1');
    expect(s.loadFailed('127.0.0.1:9')).toBe('127.0.0.1:9 could not be opened');
  });
});
