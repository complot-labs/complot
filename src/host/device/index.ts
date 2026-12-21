import { readdir, readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  type DeviceSpec,
  frameOf,
  parseSpec,
  phoneById,
  type ServerStatus,
  userAgentOf,
} from '../../shared/device';
import {
  type ExpoProject,
  expoLink,
  hostUriOf,
  isLoopback,
  isRunningStatus,
  linkInLines,
  manifestOf,
  portsInUrls,
  projectRootOf,
  readExpoProject,
  sameFolder,
  serverWords,
} from '../../shared/expo';
import { RpcError } from '../../shared/rpc/errors';
import * as v from '../files/validate';
import { defineDomain } from '../kernel/domain';
import type { Migration } from '../kernel/migrations';
import { CHROME_TAG, chromeConfig, chromeScript, chromeUpdate } from './chrome';

/**
 * The device domain: whether a thread's folder is an Expo app, whether its
 * dev server answers, the link its phone app opens, and telling a page of the
 * Device tab's own browser which phone it is on. It starts nothing: the
 * renderer starts the server in a terminal the person sees.
 */

export const deviceMigrations: readonly Migration[] = [
  {
    name: 'seen-projects',
    up: `
      CREATE TABLE device_seen (
        project TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];

const FILE_LIMIT = 1024 * 1024;
const STATUS_MS = 900;
/** Expo's CLI builds its manifest on each ask: 13 to 29 s measured on a real project. */
const MANIFEST_MS = 60_000;
/** How long a look for the link waits on a manifest being asked; a later look picks it up. */
const LINK_WAIT_MS = 1500;
const CDP_MS = 8000;
/**
 * A server that answered and then does not, while nothing says it ended: still running for
 * this long. Metro building a first bundle can hold its loop well past a status look.
 */
const BUSY_MS = 20_000;

/** Reads a folder's project files and decides. Null for a folder that is not an Expo app. */
export async function detectProject(cwd: string): Promise<ExpoProject | null> {
  const json = async (name: string): Promise<unknown> => {
    try {
      const text = await readFile(join(cwd, name), 'utf8');
      return text.length > FILE_LIMIT ? null : (JSON.parse(text) as unknown);
    } catch {
      return null;
    }
  };
  const manifest = await json('package.json');
  if (manifest === null) return null;
  let names: string[] = [];
  try {
    names = (await readdir(cwd)).slice(0, 2000);
  } catch {
    return null;
  }
  return readExpoProject({ root: cwd, manifest, appJson: await json('app.json'), names });
}

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** One GET to this computer's own server, bounded in time and size; null when nothing answers. */
export function getLocal(
  port: number,
  path: string,
  headers: Record<string, string>,
  timeoutMs: number,
  limit = 2 * 1024 * 1024,
): Promise<Answer | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (answer: Answer | null): void => {
      if (done) return;
      done = true;
      resolve(answer);
    };
    const req = request(
      { host: 'localhost', port, path, method: 'GET', headers, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            req.destroy();
            finish(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          finish({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        res.on('error', () => finish(null));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

const header = (answer: Answer, name: string): string | null => {
  const value = answer.headers[name];
  return typeof value === 'string' ? value : Array.isArray(value) ? (value[0] ?? null) : null;
};

/**
 * Whether the dev server on a port is this project's: it says it is running
 * and names this folder. A server that names no folder (an older CLI) counts
 * only on a port the project itself gave or its terminal printed.
 */
/**
 * This computer's address on the local network, the one a phone on the same network reaches:
 * a home or office range first (virtual adapters often sit elsewhere); null without a network.
 */
export function lanAddress(): string | null {
  const found: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return (
    found.find((address) => address.startsWith('192.168.')) ??
    found.find((address) => address.startsWith('10.')) ??
    found[0] ??
    null
  );
}

/**
 * The link the server gives a phone. Expo's CLI writes into its manifest the host it was asked
 * on (asked as localhost it answers 127.0.0.1), so it is asked as the computer's network address.
 */
async function manifestLink(port: number): Promise<string | null> {
  const lan = lanAddress();
  if (lan === null) return null;
  const answer = await getLocal(
    port,
    '/',
    {
      'expo-platform': 'ios',
      accept: 'application/expo+json,application/json',
      host: `${lan}:${port}`,
    },
    MANIFEST_MS,
  );
  if (answer === null) return null;
  const hostUri = hostUriOf(manifestOf(answer.body, header(answer, 'content-type')));
  return hostUri === null || isLoopback(hostUri) ? null : expoLink(hostUri);
}

export async function serves(root: string, port: number, trusted: boolean): Promise<boolean> {
  const answer = await getLocal(port, '/status', {}, STATUS_MS, 64 * 1024);
  if (answer === null || answer.status !== 200 || !isRunningStatus(answer.body)) return false;
  const folder = header(answer, 'x-react-native-project-root');
  return folder === null ? trusted : sameFolder(projectRootOf(folder), root);
}

export default defineDomain('device', {
  migrations: deviceMigrations,
  setup(ctx) {
    const terminal = ctx.service('terminal');
    const browser = ctx.service('browser');
    /** Per page: the script that draws the system's pieces, and the spec last shown. */
    const shown = new Map<string, { script: string | null; spec: DeviceSpec }>();
    let engineMajor: number | null = null;
    let stopped = false;

    const offBrowser = browser.subscribe((event) => {
      // A page that slept comes back as a new page: it is told everything again.
      if (event.tab === null || event.tab.asleep) shown.delete(event.tabId);
    });
    ctx.onShutdown(() => {
      stopped = true;
      offBrowser();
    });

    const cwdOf = (params: unknown): string => {
      const cwd = v.nonEmpty(v.record(params).cwd, 'cwd', 1000);
      if (!isAbsolute(cwd)) throw new RpcError('invalid_params', 'cwd must be an absolute path');
      return cwd;
    };
    const sessionOf = (params: unknown): string | null => {
      const value = v.record(params).sessionId;
      return typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;
    };
    const missing = new Set<string>();
    /** Per terminal: the link it printed (it scrolls out of the recent lines; it stays true). */
    const printedLinks = new Map<string, string>();
    /** Per folder and port: the manifest's link, asked once (each ask costs the server seconds). */
    const manifestLinks = new Map<string, Promise<string | null>>();
    /** Per folder: the port that last answered, when, and the terminal it was started in. */
    const answered = new Map<string, { port: number; at: number; sessionId: string | null }>();
    const sessionInfo = (id: string | null) => {
      if (id === null) return null;
      const info = terminal.list().find((item) => item.id === id) ?? null;
      if (info === null && !missing.has(id)) {
        // The terminal the tab started is gone (closed, or an earlier run of the app): said once.
        missing.add(id);
        ctx.log.info('device: the terminal of the dev server is gone', { sessionId: id });
      }
      return info;
    };

    const status = async (cwd: string, sessionId: string | null): Promise<ServerStatus> => {
      const project = await detectProject(cwd);
      const session = sessionInfo(sessionId);
      const printed = session === null ? [] : portsInUrls(session.urls);
      if (project !== null) {
        const declared = project.ports.slice(0, Math.max(0, project.ports.length - 4));
        const ports = [...printed, ...project.ports.filter((port) => !printed.includes(port))];
        for (const port of ports) {
          if (stopped) break;
          const trusted = printed.includes(port) || declared.includes(port);
          if (await serves(project.root, port, trusted)) {
            answered.set(project.root, { port, at: Date.now(), sessionId });
            return { state: 'running', port, url: `http://localhost:${port}/`, words: [] };
          }
        }
      }
      // A command runs now, or a task's command has not started or ended yet (the shell is still
      // getting ready). A command that ended has stopped the server, whatever the shell does next.
      const working =
        session !== null &&
        session.status === 'running' &&
        (session.command !== null || (session.kind === 'task' && session.lastCommand === null));
      // It answered before and did not now: busy, not dead. One started elsewhere is held for a
      // short while.
      const known = project === null ? undefined : answered.get(project.root);
      if (project !== null && known !== undefined) {
        // Started here: held while that terminal's command runs, dropped the moment it ends or
        // its terminal closes.
        const held =
          known.sessionId !== null
            ? known.sessionId === sessionId && working
            : Date.now() - known.at < BUSY_MS;
        if (held) {
          return {
            state: 'running',
            port: known.port,
            url: `http://localhost:${known.port}/`,
            words: [],
          };
        }
        answered.delete(project.root);
      }
      if (session === null) return { state: 'stopped', port: null, url: null, words: [] };
      const words = serverWords(terminal.recentLines(session.id));
      return { state: working ? 'starting' : 'stopped', port: null, url: null, words };
    };

    /** One debugger command, bounded: a page that does not answer is an error, never a wait. */
    const send = async (tabId: string, method: string, params: Record<string, unknown> | null) => {
      if (browser.cdp === undefined) throw new RpcError('internal', 'The browser is not available');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          browser.cdp(tabId, method, params),
          new Promise<never>((_, fail) => {
            timer = setTimeout(
              () => fail(new RpcError('internal', `The page did not answer ${method}`)),
              CDP_MS,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };

    const majorOf = async (tabId: string): Promise<number> => {
      if (engineMajor !== null) return engineMajor;
      const fromProcess = Number.parseInt(process.versions.chrome?.split('.')[0] ?? '', 10);
      if (Number.isFinite(fromProcess) && fromProcess > 0) engineMajor = fromProcess;
      else {
        const answer = (await send(tabId, 'Runtime.evaluate', {
          expression: 'navigator.userAgent',
          returnByValue: true,
        })) as { result?: { value?: unknown } } | undefined;
        const agent = String(answer?.result?.value ?? '');
        engineMajor = Number.parseInt(/Chrome\/(\d+)/.exec(agent)?.[1] ?? '140', 10);
      }
      return engineMajor;
    };

    const show = async (tabId: string, spec: DeviceSpec): Promise<{ insets: boolean }> => {
      const tab = browser.tab(tabId);
      if (tab === null || tab.profile !== 'device') {
        throw new RpcError('invalid_params', 'Only a page of the device is told what it runs on');
      }
      const model = phoneById(spec.model);
      const frame = frameOf(model, spec.orientation);
      const before = shown.get(tabId);
      const landscape = spec.orientation === 'landscape';
      // A page that never loaded anything has no renderer yet, and the emulation commands are
      // answered by the renderer: it gets an empty document first.
      if (before === undefined && !/^https?:/i.test(tab.url ?? '')) {
        await send(tabId, 'Page.navigate', { url: 'about:blank' });
      }
      await send(tabId, 'Emulation.setDeviceMetricsOverride', {
        width: frame.width,
        height: frame.height,
        deviceScaleFactor: model.dpr,
        mobile: true,
        scale: spec.scale,
        screenWidth: frame.width,
        screenHeight: frame.height,
        screenOrientation: landscape
          ? { type: 'landscapePrimary', angle: 90 }
          : { type: 'portraitPrimary', angle: 0 },
      });
      // Only the scale changed (the panel was resized): everything else stands.
      const same =
        before !== undefined &&
        before.spec.model === spec.model &&
        before.spec.orientation === spec.orientation &&
        before.spec.appearance === spec.appearance;
      if (same) {
        shown.set(tabId, { script: before.script, spec });
        return { insets: true };
      }
      await send(tabId, 'Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await send(tabId, 'Emulation.setEmitTouchEventsForMouse', {
        enabled: true,
        configuration: 'mobile',
      });
      const major = await majorOf(tabId);
      const ios = model.platform === 'ios';
      await send(tabId, 'Emulation.setUserAgentOverride', {
        userAgent: userAgentOf(model.platform, major),
        platform: ios ? 'iPhone' : 'Linux armv8l',
        ...(ios
          ? {}
          : {
              userAgentMetadata: {
                brands: [
                  { brand: 'Chromium', version: String(major) },
                  { brand: 'Not.A/Brand', version: '99' },
                ],
                platform: 'Android',
                platformVersion: '16.0.0',
                architecture: '',
                model: model.name,
                mobile: true,
              },
            }),
      });
      await send(tabId, 'Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: spec.appearance }],
      });
      const i = frame.insets;
      const round = Math.round;
      let insets = true;
      try {
        await send(tabId, 'Emulation.setSafeAreaInsetsOverride', {
          insets: {
            top: round(i.top),
            topMax: round(i.top),
            left: round(i.left),
            leftMax: round(i.left),
            bottom: round(i.bottom),
            bottomMax: round(i.bottom),
            right: round(i.right),
            rightMax: round(i.right),
          },
        });
      } catch (error) {
        insets = false;
        ctx.log.warn('device: the engine cannot tell a page its safe areas', {
          error: String(error),
        });
      }
      const config = chromeConfig(model, landscape, spec.appearance);
      if (before?.script != null) {
        await send(tabId, 'Page.removeScriptToEvaluateOnNewDocument', {
          identifier: before.script,
        }).catch(() => undefined);
      }
      // The page agent hears of new documents only once its domain is on. A dialog of the app
      // still shows as it would in the browser; the debugger is only told of it.
      await send(tabId, 'Page.enable', null);
      const added = (await send(tabId, 'Page.addScriptToEvaluateOnNewDocument', {
        source: chromeScript(config),
      })) as { identifier?: unknown } | undefined;
      const script = typeof added?.identifier === 'string' ? added.identifier : null;
      if (before === undefined && /^https?:/i.test(tab.url ?? '')) {
        // An app already on screen (the page woke, or the host started again under it) starts
        // again on the device, as it would on the phone.
        await send(tabId, 'Page.reload', {}).catch(() => undefined);
      } else {
        // The page on screen takes the new pieces at once, without a reload.
        await send(tabId, 'Runtime.evaluate', {
          expression: `if (document.querySelector(${JSON.stringify(CHROME_TAG)})) { ${chromeUpdate(config)} } else { ${chromeScript(config)} }`,
        }).catch(() => undefined);
      }
      shown.set(tabId, { script, spec });
      return { insets };
    };

    const seenGet = ctx.db.prepare('SELECT state FROM device_seen WHERE project = ?');
    const seenSet = ctx.db.prepare(
      `INSERT INTO device_seen (project, state, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (project) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
    );

    return {
      detect: (params) => detectProject(cwdOf(params)),
      status: (params) => status(cwdOf(params), sessionOf(params)),
      link: async (params) => {
        const cwd = cwdOf(params);
        const port = v.int(v.record(params).port, 'port', 1, 65535);
        const sessionId = sessionOf(params);
        // What the server printed in the terminal it was started in: its own announcement.
        const session = sessionInfo(sessionId);
        if (session !== null) {
          const printed = linkInLines(terminal.recentLines(session.id));
          if (printed !== null) printedLinks.set(session.id, printed);
          const known = printedLinks.get(session.id);
          if (known !== undefined) return known;
        }
        // A server started elsewhere: its manifest, asked once in the background.
        const project = await detectProject(cwd);
        if (project === null || !(await serves(project.root, port, true))) return null;
        const key = `${project.root}|${port}`;
        let asking = manifestLinks.get(key);
        if (asking === undefined) {
          asking = manifestLink(port).then((link) => {
            // Nothing came: asked again on a later look.
            if (link === null) manifestLinks.delete(key);
            return link;
          });
          manifestLinks.set(key, asking);
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const later = new Promise<null>((done) => {
          timer = setTimeout(() => done(null), LINK_WAIT_MS);
        });
        try {
          return await Promise.race([asking, later]);
        } finally {
          clearTimeout(timer);
        }
      },
      show: async (params) => {
        const p = v.record(params);
        const tabId = v.nonEmpty(p.tabId, 'tabId', 64);
        const spec = parseSpec(p.spec);
        if (spec === null) throw new RpcError('invalid_params', 'spec is not a device');
        return show(tabId, spec);
      },
      seen: (params) => {
        const project = v.nonEmpty(v.record(params).project, 'project', 1000);
        const row = seenGet.get(project) as { state?: unknown } | undefined;
        return row?.state === 'opened' || row?.state === 'closed' ? row.state : null;
      },
      markSeen: (params) => {
        const p = v.record(params);
        const project = v.nonEmpty(p.project, 'project', 1000);
        if (p.state !== 'opened' && p.state !== 'closed') {
          throw new RpcError('invalid_params', 'state must be opened or closed');
        }
        seenSet.run(project, p.state, Date.now());
      },
    };
  },
});
