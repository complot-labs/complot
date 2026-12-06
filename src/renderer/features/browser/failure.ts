import type { LoadError } from '../../../shared/browser';
import type { Translation } from '../../../shared/i18n';
import type { browserViewStrings } from './strings';

/** Why a page could not be opened, as the person can act on it. */
export const FAILURE_KINDS = [
  'refused',
  'notFound',
  'timedOut',
  'offline',
  'unsafePort',
  'certificate',
  'blocked',
  'other',
] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

export interface Failure {
  readonly kind: FailureKind;
  /** Loading the same address again can work. */
  readonly retry: boolean;
}

/** Chromium's network error codes (negative), by the name it gives them. */
const CODES: ReadonlyMap<number, FailureKind> = new Map([
  [-20, 'blocked'], // ERR_BLOCKED_BY_CLIENT: the app's own rules refused it
  [-102, 'refused'], // ERR_CONNECTION_REFUSED
  [-105, 'notFound'], // ERR_NAME_NOT_RESOLVED
  [-7, 'timedOut'], // ERR_TIMED_OUT
  [-118, 'timedOut'], // ERR_CONNECTION_TIMED_OUT
  [-106, 'offline'], // ERR_INTERNET_DISCONNECTED
  [-312, 'unsafePort'], // ERR_UNSAFE_PORT
]);

/** Chromium keeps the codes from -200 to -299 for what is wrong with a certificate. */
const isCertificate = (code: number): boolean => code <= -200 && code >= -299;

/** What a failed load says, from its code. A code not listed here keeps a general sentence. */
export function failureOf(error: LoadError): Failure {
  const kind = CODES.get(error.code) ?? (isCertificate(error.code) ? 'certificate' : 'other');
  // The browser refuses those ports every time: only another address can work.
  return { kind, retry: kind !== 'unsafePort' };
}

type Words = Translation<(typeof browserViewStrings)['en']>;

/** The reason, in words. */
export function failureWords(kind: FailureKind, s: Words): string {
  switch (kind) {
    case 'refused':
      return s.whyRefused;
    case 'notFound':
      return s.whyNotFound;
    case 'timedOut':
      return s.whyTimedOut;
    case 'offline':
      return s.whyOffline;
    case 'unsafePort':
      return s.whyUnsafePort;
    case 'certificate':
      return s.whyCertificate;
    case 'blocked':
      return s.blocked;
    case 'other':
      return s.whyOther;
  }
}
