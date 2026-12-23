import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';
import type { PocketSubscription } from '../../shared/pocket';

/**
 * Notifications on the phone, by the open standard its browser speaks: a message encrypted for
 * that one page (RFC 8291, RFC 8188) and signed with a key made here (RFC 8292). The service that
 * carries it (Apple's, Google's) sees who it is for and how long it is, never what it says.
 */

const RECORD = 4096;
/** What still fits a record, with its key, its tag and its end mark. */
export const PLAIN_MAX = 3900;

export interface Signer {
  /** PKCS #8, base64url. */
  readonly secret: string;
  /** The uncompressed point, base64url: what the page subscribes with. */
  readonly public: string;
}

export function newSigner(): Signer {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    secret: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    public: Buffer.concat([
      Buffer.from([4]),
      Buffer.from(jwk.x ?? '', 'base64url'),
      Buffer.from(jwk.y ?? '', 'base64url'),
    ]).toString('base64url'),
  };
}

/** The services that carry them. A phone may name no other: the app calls no address it is given. */
const CARRIERS = [
  /(?:^|\.)push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^jmt17\.google\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];

/** The subscription a page gave, or null when it is not one. */
export function subscriptionOf(given: PocketSubscription): PocketSubscription | null {
  let url: URL;
  try {
    url = new URL(given.endpoint);
  } catch {
    return null;
  }
  const { protocol, port, username, password, hostname } = url;
  if (protocol !== 'https:' || port !== '' || username !== '' || password !== '') return null;
  if (!CARRIERS.some((carrier) => carrier.test(hostname))) return null;
  const point = Buffer.from(given.p256dh, 'base64url');
  const auth = Buffer.from(given.auth, 'base64url');
  if (point.length !== 65 || point[0] !== 4 || auth.length !== 16) return null;
  return {
    endpoint: url.href,
    p256dh: point.toString('base64url'),
    auth: auth.toString('base64url'),
  };
}

const derive = (key: Buffer, salt: Buffer, info: Buffer, length: number): Buffer =>
  Buffer.from(hkdfSync('sha256', key, salt, info, length));

/** The body for one subscription. `given` only in tests: the salt and the key of the examples. */
export function encrypt(
  plain: Buffer,
  to: Pick<PocketSubscription, 'p256dh' | 'auth'>,
  given?: { readonly salt: Buffer; readonly secret: Buffer },
): Buffer {
  if (plain.length > PLAIN_MAX) throw new Error('The notification is too long');
  const its = Buffer.from(to.p256dh, 'base64url');
  const pair = createECDH('prime256v1');
  if (given === undefined) pair.generateKeys();
  else pair.setPrivateKey(given.secret);
  const ours = pair.getPublicKey();
  const salt = given?.salt ?? randomBytes(16);
  const shared = pair.computeSecret(its);
  const key = derive(
    shared,
    Buffer.from(to.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), its, ours]),
    32,
  );
  const contentKey = derive(key, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = derive(key, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', contentKey, nonce);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([ours.length]),
    ours,
    // One record, the last: its end mark is 2.
    cipher.update(Buffer.concat([plain, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** The signed word that it is this app that sends: for one service, until `expires` (seconds). */
export function signed(signer: Signer, audience: string, expires: number, contact: string): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const words = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: expires, sub: contact })}`;
  const key = createPrivateKey({
    key: Buffer.from(signer.secret, 'base64url'),
    format: 'der',
    type: 'pkcs8',
  });
  const signature = sign('sha256', Buffer.from(words), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${words}.${signature.toString('base64url')}, k=${signer.public}`;
}

/** Whom the service may write to about it: whoever makes the app, never the person. */
const CONTACT = 'https://github.com/complot-labs';
/** A signed word is used again for this long: the services ask not to be given a new one each time. */
const SIGNED_MS = 11 * 60 * 60_000;

export interface PushMessage {
  readonly plain: string;
  readonly urgent: boolean;
  /** A later one of the same takes the place of one not delivered yet. */
  readonly topic: string;
  readonly ttlSeconds: number;
}

/** `gone`: the page no longer takes any; `failed`: this one did not go. */
export type Sent = 'sent' | 'gone' | 'failed';

/** What a service answered, for the log: its name and a number (0: it was not reached). */
export type Answered = (service: string, status: number) => void;

export class Pusher {
  readonly #signer: Signer;
  readonly #answered: Answered;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #words = new Map<string, { readonly word: string; readonly until: number }>();

  constructor(
    signer: Signer,
    fetcher: typeof fetch = fetch,
    now: () => number = Date.now,
    answered: Answered = () => undefined,
  ) {
    this.#signer = signer;
    this.#answered = answered;
    this.#fetch = fetcher;
    this.#now = now;
  }

  async send(to: PocketSubscription, message: PushMessage): Promise<Sent> {
    for (let attempt = 1; ; attempt++) {
      let status = 0;
      let after = 0;
      try {
        const response = await this.#fetch(to.endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
          headers: {
            authorization: this.#word(new URL(to.endpoint).origin),
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
            ttl: String(message.ttlSeconds),
            urgency: message.urgent ? 'high' : 'normal',
            topic: message.topic,
          },
          body: new Uint8Array(encrypt(Buffer.from(message.plain, 'utf8'), to)),
        });
        status = response.status;
        after = Number(response.headers.get('retry-after') ?? 0);
        await response.body?.cancel();
      } catch {
        // The computer has no network for a moment: tried again below.
      }
      this.#answered(new URL(to.endpoint).hostname, status);
      if (status >= 200 && status < 300) return 'sent';
      if (status === 404 || status === 410) return 'gone';
      const mayPass = status === 0 || status === 429 || status >= 500;
      if (!mayPass || attempt >= 3) return 'failed';
      const pause = Math.min(Number.isFinite(after) && after > 0 ? after : attempt * 4, 60);
      await new Promise((done) => setTimeout(done, pause * 1000).unref());
    }
  }

  #word(audience: string): string {
    const now = this.#now();
    const known = this.#words.get(audience);
    if (known !== undefined && known.until > now) return known.word;
    const until = now + SIGNED_MS;
    const word = signed(this.#signer, audience, Math.floor(until / 1000) + 3600, CONTACT);
    this.#words.set(audience, { word, until });
    return word;
  }
}
