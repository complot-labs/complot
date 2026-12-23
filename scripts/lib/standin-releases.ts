/**
 * A stand-in for the releases of a repository on the code host, on loopback:
 * the address of the newest release, the redirect to that release by its tag,
 * the redirect to the storage that holds the file, and the storage's signed
 * address with a query. A repository that is private, or that has no release,
 * answers 404 to everyone, as the real one does.
 *
 * Plain http for the development build and the tests. With `tls`, https with a
 * certificate made for the run, so the installable app can be sent here with
 * Chromium's own switches (`standInSwitches`) and still ask for the address it
 * was built with.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer as createHttp, type RequestListener, type Server } from 'node:http';
import { createServer as createHttps } from 'node:https';
import type { AddressInfo } from 'node:net';
import { feedFileText } from '../package/feed-file.ts';

/** The storage the real one redirects to. */
const STORAGE_HOST = 'release-assets.githubusercontent.com';

export interface StandInRelease {
  readonly version: string;
  readonly file: string;
  /** The installer: its bytes, or a file on this disk. */
  readonly installer: Buffer | string;
  /** The feed promises another checksum than the installer's. */
  readonly wrongSum?: boolean;
  /** The feed names an installer the release does not carry. */
  readonly withoutFile?: boolean;
}

export interface StandInReleases {
  readonly port: number;
  /** The repository's address on this stand-in (plain http only). */
  readonly repository: string;
  /** Every request, in order: the path and what it was answered. */
  readonly asked: { readonly path: string; readonly status: number }[];
  /** `null`: nothing published. */
  release: StandInRelease | null;
  /** Everything answers 404 while it is private. */
  isPrivate: boolean;
  /** The connection is closed without an answer. */
  offline: boolean;
  stop(): Promise<void>;
}

/** A certificate for this run alone, made in memory: nothing goes into the system's stores. */
function certificate(): { pfx: Buffer; passphrase: string } {
  const passphrase = 'stand-in';
  const script = [
    '$rsa = [System.Security.Cryptography.RSA]::Create(2048)',
    "$request = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest -ArgumentList 'CN=stand-in', $rsa, ([System.Security.Cryptography.HashAlgorithmName]::SHA256), ([System.Security.Cryptography.RSASignaturePadding]::Pkcs1)",
    '$certificate = $request.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddDays(2))',
    `[Convert]::ToBase64String($certificate.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, '${passphrase}'))`,
  ].join('; ');
  const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (made.status !== 0) throw new Error(`no certificate: ${made.stderr || made.error}`);
  return { pfx: Buffer.from(made.stdout.trim(), 'base64'), passphrase };
}

export async function startStandInReleases(
  options: { readonly slug?: string; readonly tls?: boolean } = {},
): Promise<StandInReleases> {
  const slug = options.slug ?? 'someone/app';
  const asked: { path: string; status: number }[] = [];
  let port = 0;

  const sizeOf = (release: StandInRelease): number =>
    typeof release.installer === 'string'
      ? statSync(release.installer).size
      : release.installer.length;
  const feedOf = (release: StandInRelease): string => {
    const bytes =
      typeof release.installer === 'string' ? readFileSync(release.installer) : release.installer;
    const hash = createHash('sha512').update(bytes);
    if (release.wrongSum === true) hash.update('another file');
    return feedFileText({
      version: release.version,
      file: release.file,
      sha512: hash.digest('base64'),
      size: bytes.length,
      date: new Date('2026-12-23T00:00:00.000Z'),
    });
  };

  const answer: RequestListener = (request, response) => {
    if (it.offline) {
      request.socket.destroy();
      return;
    }
    const url = new URL(request.url ?? '/', 'https://stand-in');
    const say = (status: number, headers: Record<string, string> = {}, body?: string): void => {
      asked.push({ path: url.pathname, status });
      response.writeHead(status, headers).end(body);
    };
    const { release } = it;
    if (it.isPrivate || release === null) return say(404, {}, 'Not Found');
    const holds = (file: string): boolean =>
      file === 'latest.yml' || (file === release.file && release.withoutFile !== true);

    const latest = `/${slug}/releases/latest/download/`;
    const tagged = `/${slug}/releases/download/v${release.version}/`;
    if (url.pathname.startsWith(latest)) {
      return say(302, { location: `${tagged}${url.pathname.slice(latest.length)}` });
    }
    if (url.pathname.startsWith(tagged)) {
      const file = decodeURIComponent(url.pathname.slice(tagged.length));
      if (!holds(file)) return say(404, {}, 'Not Found');
      const store = options.tls === true ? `https://${STORAGE_HOST}` : `http://localhost:${port}`;
      return say(302, { location: `${store}/storage/${encodeURIComponent(file)}?sig=stand-in` });
    }
    if (url.pathname.startsWith('/storage/') && url.searchParams.get('sig') === 'stand-in') {
      const file = decodeURIComponent(url.pathname.slice('/storage/'.length));
      if (file === 'latest.yml') {
        return say(200, { 'content-type': 'application/octet-stream' }, feedOf(release));
      }
      asked.push({ path: url.pathname, status: 200 });
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(sizeOf(release)),
      });
      if (typeof release.installer === 'string') {
        createReadStream(release.installer).pipe(response);
      } else {
        response.end(release.installer);
      }
      return;
    }
    return say(404, {}, 'Not Found');
  };

  const it = {
    asked,
    release: null as StandInRelease | null,
    isPrivate: false,
    offline: false,
  };
  const server: Server =
    options.tls === true ? createHttps(certificate(), answer) : createHttp(answer);
  // Both loopback addresses: `localhost` may be either.
  await new Promise<void>((done) => server.listen(0, options.tls ? '127.0.0.1' : undefined, done));
  port = (server.address() as AddressInfo).port;
  return Object.assign(it, {
    port,
    repository: `http://127.0.0.1:${port}/${slug}`,
    stop: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  });
}

/**
 * Chromium's own switches that send the code host and its storage to a stand-in started with
 * `tls`, and take its certificate: for the installable app, which reads no address from outside.
 */
export function standInSwitches(port: number): string[] {
  const to = (host: string): string => `MAP ${host}:443 127.0.0.1:${port}`;
  return [
    `--host-resolver-rules=${to('github.com')},${to(STORAGE_HOST)}`,
    '--ignore-certificate-errors',
  ];
}
