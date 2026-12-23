import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * The secrets of the way in. What is given out is random and long; what is kept is its hash, so
 * nothing read from the database opens the door.
 */

/** A phone's key and the ticket of one that waits: 256 bits. */
export const newKey = (): string => randomBytes(32).toString('base64url');
/** The code of a QR and of a Home Screen icon: 192 bits. */
export const newCode = (): string => randomBytes(24).toString('base64url');
export const newId = (): string => randomBytes(12).toString('hex');
/** The two digits both sides show. */
export const newNumber = (): string => String(randomInt(10, 100));

/** Fast on purpose: what is hashed has 192 bits or more, and cannot be guessed from its hash. */
export const hashOf = (secret: string): string =>
  createHash('sha256').update(secret, 'utf8').digest('base64url');

/** Whether two hashes are the same, in the same time whatever they are. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The shape every secret here has; anything else is not looked up at all. */
export const isSecret = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(value);
