import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PocketSubscription } from '../../shared/pocket';
import { encrypt, newSigner, Pusher, signed, subscriptionOf } from './push';

const b64 = (text: string): Buffer => Buffer.from(text, 'base64url');

/** RFC 8291, section 5 and appendix A. */
const RFC = {
  plain: 'When I grow up, I want to be a watermelon',
  serverSecret: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  to: {
    p256dh:
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  },
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** RFC 8292, section 2.4. */
const VAPID = {
  token:
    'eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA',
  key: 'BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs',
};

/** Checks a signed word as a service does, from what it says and its key alone. */
function holds(token: string, key: string): boolean {
  const [head = '', claims = '', signature = ''] = token.split('.');
  const point = b64(key);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33).toString('base64url'),
  };
  return verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
    b64(signature),
  );
}

/** A page of its own, that reads what it is sent as a browser does. */
function page(): { to: PocketSubscription; read(body: Buffer): string } {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const auth = randomBytes(16);
  const its = pair.getPublicKey();
  const derive = (key: Buffer, salt: Buffer, info: Buffer, length: number): Buffer =>
    Buffer.from(hkdfSync('sha256', key, salt, info, length));
  return {
    to: {
      endpoint: 'https://web.push.apple.com/abc',
      p256dh: its.toString('base64url'),
      auth: auth.toString('base64url'),
    },
    read(body) {
      const salt = body.subarray(0, 16);
      const from = body.subarray(21, 21 + 65);
      const sealed = body.subarray(86);
      const key = derive(
        pair.computeSecret(from),
        auth,
        Buffer.concat([Buffer.from('WebPush: info\0'), its, from]),
        32,
      );
      const open = createDecipheriv(
        'aes-128-gcm',
        derive(key, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
        derive(key, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
      );
      open.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
      return plain.subarray(0, plain.lastIndexOf(2)).toString('utf8');
    },
  };
}

describe('a notification on its way', () => {
  it('is encrypted as the example of RFC 8291', () => {
    const body = encrypt(Buffer.from(RFC.plain), RFC.to, {
      salt: b64(RFC.salt),
      secret: b64(RFC.serverSecret),
    });
    expect(body.toString('base64url')).toBe(RFC.body);
    // Erratum 5230 of that document: 144 bytes, not the 145 its text says.
    expect(body).toHaveLength(144);
  });

  it('is read by the page it was made for, and never made twice alike', () => {
    const { to, read } = page();
    const plain = Buffer.from('{"title":"Claude Code · tienda","body":"Pide permiso"}');
    const [one, two] = [encrypt(plain, to), encrypt(plain, to)];
    expect(read(one)).toBe(plain.toString());
    expect(read(two)).toBe(plain.toString());
    expect(one.equals(two)).toBe(false);
    expect(() => encrypt(Buffer.alloc(4096), to)).toThrow('too long');
  });

  it('is signed as RFC 8292 says: its own example holds, and so do ours', () => {
    expect(holds(VAPID.token, VAPID.key)).toBe(true);
    const signer = newSigner();
    const word = signed(signer, 'https://web.push.apple.com', 1_800_000_000, 'https://a.example');
    const [, token = '', key = ''] = /^vapid t=(\S+), k=(\S+)$/.exec(word) ?? [];
    expect(key).toBe(signer.public);
    expect(b64(key)).toHaveLength(65);
    expect(holds(token, key)).toBe(true);
    expect(holds(token, VAPID.key)).toBe(false);
    expect(JSON.parse(b64(token.split('.')[1] ?? '').toString())).toEqual({
      aud: 'https://web.push.apple.com',
      exp: 1_800_000_000,
      sub: 'https://a.example',
    });
  });

  it('goes only to the services that carry notifications', () => {
    const { to } = page();
    for (const endpoint of [
      'https://web.push.apple.com/QGuQ',
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-by3p.notify.windows.com/w/?token=abc',
    ]) {
      expect(subscriptionOf({ ...to, endpoint })?.endpoint).toBe(endpoint);
    }
    for (const endpoint of [
      'http://web.push.apple.com/abc',
      'https://127.0.0.1/abc',
      'https://192.168.1.1/admin',
      'https://web.push.apple.com.evil.example/abc',
      'https://evil.example/?web.push.apple.com',
      'https://a:b@web.push.apple.com/abc',
      'https://web.push.apple.com:8443/abc',
      'https://evilpush.apple.com/abc',
      'file:///C:/a',
      'nothing',
    ]) {
      expect(subscriptionOf({ ...to, endpoint })).toBeNull();
    }
    expect(subscriptionOf({ ...to, p256dh: 'AAAA' })).toBeNull();
    expect(subscriptionOf({ ...to, auth: 'AAAA' })).toBeNull();
  });

  it('is sent with what the services ask, once more when they are busy, and never to one that is gone', async () => {
    const { to, read } = page();
    const seen: { url: string; headers: Headers; body: Buffer }[] = [];
    const answers = [429, 201, 410, 403];
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push({
        url,
        headers: new Headers(init.headers),
        body: Buffer.from(init.body as Uint8Array),
      });
      return new Response(null, {
        status: answers.shift() ?? 500,
        headers: { 'retry-after': '0.01' },
      });
    }) as typeof fetch;
    const pusher = new Pusher(newSigner(), fetcher);
    const message = { plain: '{"a":1}', urgent: true, topic: 'x'.repeat(32), ttlSeconds: 60 };
    expect(await pusher.send(to, message)).toBe('sent');
    expect(seen).toHaveLength(2);
    const [first] = seen;
    expect(first?.url).toBe(to.endpoint);
    expect(read(first?.body ?? Buffer.alloc(0))).toBe('{"a":1}');
    expect(Object.fromEntries(first?.headers ?? [])).toMatchObject({
      ttl: '60',
      urgency: 'high',
      topic: 'x'.repeat(32),
      'content-encoding': 'aes128gcm',
    });
    // One signed word serves the same service again.
    expect(seen[1]?.headers.get('authorization')).toBe(first?.headers.get('authorization'));
    expect(await pusher.send(to, message)).toBe('gone');
    expect(await pusher.send(to, message)).toBe('failed');
    expect(seen).toHaveLength(4);
  });
});
