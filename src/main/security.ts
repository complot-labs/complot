import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { app, protocol, type Session, shell, type WebContents } from 'electron';
import type { Logger } from '../node/log';
import { MEDIA_SCHEME } from '../shared/media';
import { MEDIA_PRIVILEGES } from './media';
import type { StartFiles } from './start-files';

/**
 * The renderer is served from a privileged custom scheme instead of file://,
 * so it has a real origin that CSP and the permission handler can rely on.
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'complot';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const CSP_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  // A conversation's pictures and clips come from their own scheme (src/main/media.ts).
  `img-src 'self' data: blob: ${MEDIA_SCHEME}:`,
  "font-src 'self' data:",
  "connect-src 'self'",
  `media-src 'self' blob: ${MEDIA_SCHEME}:`,
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
];

/** The production policy. */
export const CSP = CSP_DIRECTIVES.join('; ');

/** Development only: the dev server injects inline scripts and styles and uses a websocket. */
function devCsp(devOrigin: string): string {
  const ws = devOrigin.replace(/^http/, 'ws');
  return CSP_DIRECTIVES.map((directive) => {
    if (directive.startsWith('script-src')) return "script-src 'self' 'unsafe-inline'";
    if (directive.startsWith('style-src')) return "style-src 'self' 'unsafe-inline'";
    if (directive.startsWith('connect-src')) return `connect-src 'self' ${ws}`;
    return directive;
  }).join('; ');
}

/**
 * Permissions the app may use. Everything not listed is denied.
 */
type PermissionRule = (request: {
  origin: string;
  mediaTypes: readonly string[];
  /** The app's own page (the renderer, or the dev server in development). */
  isApp: boolean;
}) => boolean;
const PERMISSIONS: Readonly<Record<string, PermissionRule>> = {
  // Terminals: copy (Ctrl+C with a selection, copy on select) and right-click paste.
  'clipboard-sanitized-write': ({ isApp }) => isApp,
  'clipboard-read': ({ isApp }) => isApp,
  // Voice dictation: the microphone for the app's own pages only; never the camera.
  media: ({ isApp, mediaTypes }) => isApp && mediaTypes.every((t) => t === 'audio'),
};

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Must run before `ready`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
    MEDIA_PRIVILEGES,
  ]);
}

/** Serves the built renderer folder on `app://complot/`, with the CSP header. */
export function serveRenderer(
  rendererDir: string,
  log: Logger,
  options: {
    /** What the first picture needs, already read (`start-files.ts`). */
    readonly ahead?: StartFiles;
    /** The page asked for its document. */
    readonly onPage?: () => void;
  } = {},
): void {
  const root = resolve(rendererDir);
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== APP_HOST) return new Response(null, { status: 404 });
      if (url.pathname === '/index.html') options.onPage?.();
      const pathname = decodeURIComponent(url.pathname);
      const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!file.startsWith(root + sep)) return new Response(null, { status: 403 });
      const body = (await options.ahead?.take(file)) ?? (await readFile(file));
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': MIME[extname(file)] ?? 'application/octet-stream',
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
        },
      });
    } catch (error) {
      log.warn('renderer asset not served', { url: request.url, error });
      return new Response(null, { status: 404 });
    }
  });
}

/** Default-deny permissions and, in development, a CSP on dev-server responses. */
export function hardenSession(session: Session, devOrigin: string | undefined, log: Logger): void {
  const appOrigins = devOrigin === undefined ? [APP_ORIGIN] : [APP_ORIGIN, originOf(devOrigin)];
  const rule = (permission: string, origin: string, mediaTypes: readonly string[]): boolean =>
    PERMISSIONS[permission]?.({ origin, mediaTypes, isApp: appOrigins.includes(origin) }) ?? false;
  const decide = (permission: string, origin: string, mediaTypes: readonly string[]): boolean => {
    const allowed = rule(permission, origin, mediaTypes);
    if (!allowed) log.info('permission denied', { permission, origin });
    return allowed;
  };
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    callback(decide(permission, originOf(details.requestingUrl), mediaTypes));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    rule(permission, originOf(requestingOrigin) || requestingOrigin, []),
  );
  session.setDevicePermissionHandler(() => false);

  if (devOrigin !== undefined) {
    const policy = devCsp(devOrigin);
    session.webRequest.onHeadersReceived({ urls: [`${devOrigin}/*`] }, (details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] },
      });
    });
  }
}

/** Web contents that keep their own navigation rules: the browser's pages (src/main/browser). */
const ownRules = new WeakSet<WebContents>();

/** Exempts a browser page from the app's navigation lock; it must enforce its own rules. */
export function keepOwnNavigationRules(contents: WebContents): void {
  ownRules.add(contents);
}

/**
 * Every web contents: no navigation away from the app, no new windows, no
 * webviews. http(s) links open in the system browser instead.
 */
export function hardenWebContents(allowedOrigins: readonly string[], log: Logger): void {
  const isApp = (url: string): boolean => allowedOrigins.includes(originOf(url));
  const openOutside = (url: string): void => {
    const scheme = url.split(':', 1)[0]?.toLowerCase();
    if (scheme === 'http' || scheme === 'https') {
      void shell.openExternal(url);
    } else {
      log.warn('blocked a non-web link', { scheme });
    }
  };

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('will-frame-navigate', (event) => {
      if (isApp(event.url) || ownRules.has(contents)) return;
      event.preventDefault();
      if (event.isMainFrame) openOutside(event.url);
    });
    contents.on('will-redirect', (event) => {
      if (!isApp(event.url) && !ownRules.has(contents)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: 'deny' };
    });
  });
}

/**
 * `scheme://host[:port]` of a URL. `URL.origin` cannot be used: it is "null"
 * for custom schemes, while Chromium treats our registered scheme as standard.
 */
export function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host === '' ? '' : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}
