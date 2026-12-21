import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { warmBundle } from './warm';

let server: Server | null = null;

/** A dev server of our own on a free port: `answer` handles every request. */
async function serve(
  answer: (request: IncomingMessage, send: (status: number, body: string) => void) => void,
): Promise<number> {
  const made = createServer((request, response) => {
    answer(request, (status, body) => {
      response.writeHead(status);
      response.end(body);
    });
  });
  server = made;
  await new Promise<void>((done) => made.listen(0, '127.0.0.1', done));
  return (made.address() as AddressInfo).port;
}

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((done) => (server === null ? done() : server.close(() => done())));
  server = null;
});

describe('warmBundle', () => {
  it('asks for the Android manifest, then reads the whole bundle it names from the same server', async () => {
    const asked: string[] = [];
    const port = await serve((request, send) => {
      asked.push(`${request.url} ${request.headers['expo-platform'] ?? ''}`);
      if (request.url === '/') {
        expect(request.headers.accept).toBe('application/json');
        // The manifest may name another host (the computer's network address): only its path counts.
        send(
          200,
          JSON.stringify({
            launchAsset: { url: 'http://192.168.1.20:9999/index.bundle?platform=android&dev=true' },
          }),
        );
      } else send(200, 'x'.repeat(200_000));
    });
    expect(await warmBundle(port)).toBe(true);
    expect(asked).toEqual(['/ android', '/index.bundle?platform=android&dev=true ']);
  });

  it('is false, and asks nothing more, when the server is not an Expo server', async () => {
    const asked: string[] = [];
    const port = await serve((request, send) => {
      asked.push(request.url ?? '');
      send(200, '<html>React Native packager is running</html>');
    });
    expect(await warmBundle(port)).toBe(false);
    expect(asked).toEqual(['/']);
  });

  it('is false when the bundle fails or nothing listens', async () => {
    const port = await serve((request, send) => {
      if (request.url === '/') send(200, JSON.stringify({ launchAsset: { url: '/index.bundle' } }));
      else send(500, 'SyntaxError');
    });
    expect(await warmBundle(port)).toBe(false);
    server?.closeAllConnections();
    await new Promise<void>((done) => server?.close(() => done()));
    server = null;
    expect(await warmBundle(port)).toBe(false);
  });

  it('gives up at its limit', async () => {
    const port = await serve(() => undefined);
    const at = Date.now();
    expect(await warmBundle(port, 300)).toBe(false);
    expect(Date.now() - at).toBeLessThan(5_000);
  });
});
