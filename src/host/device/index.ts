import { readdir, readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  type AndroidBuildInfo,
  type BuildSigns,
  buildWords,
  missingNativeLine,
  readBuildSigns,
} from '../../shared/android-build';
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
import { AndroidService, type AndroidServiceOptions } from './android/service';
import { CHROME_TAG, chromeConfig, chromeScript, chromeUpdate } from './chrome';
import { DeviceLooks, type DeviceLooksOptions } from './look';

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
  {
    name: 'android-memory',
    up: `
      CREATE TABLE device_android (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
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

/** A small text file of a project; null when it is missing or too large. */
async function readSmall(cwd: string, name: string): Promise<string | null> {
  try {
    const text = await readFile(join(cwd, name), 'utf8');
    return text.length > FILE_LIMIT ? null : text;
  } catch {
    return null;
  }
}

async function readJson(cwd: string, name: string): Promise<unknown> {
  const text = await readSmall(cwd, name);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Reads a folder's project files and decides. Null for a folder that is not an Expo app. */
export async function detectProject(cwd: string): Promise<ExpoProject | null> {
  const manifest = await readJson(cwd, 'package.json');
  if (manifest === null) return null;
  let names: string[] = [];
  try {
    names = (await readdir(cwd)).slice(0, 2000);
  } catch {
    return null;
  }
  return readExpoProject({ root: cwd, manifest, appJson: await readJson(cwd, 'app.json'), names });
}

const CONFIG_SCRIPTS = ['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'];

/** The signs of a project that runs in its own build, from its files and its server's lines. */
export async function projectBuildSigns(
  cwd: string,
  serverLines: readonly string[],
): Promise<BuildSigns> {
  let configText: string | null = null;
  for (const name of CONFIG_SCRIPTS) {
    configText = await readSmall(cwd, name);
    if (configText !== null) break;
  }
  return readBuildSigns({
    manifest: await readJson(cwd, 'package.json'),
    appJson: await readJson(cwd, 'app.json'),
    configText,
    serverLines,
  });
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

    // The Android source: the SDK, its emulators and phones. Small values are kept in a table.
    const memoryGet = ctx.db.prepare('SELECT value FROM device_android WHERE key = ?');
    const memorySet = ctx.db.prepare(
      `INSERT INTO device_android (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    );
    const android = new AndroidService({
      log: ctx.log,
      env: process.env,
      emit: ((event: 'androidFrame' | 'androidVideo', payload: never) =>
        ctx.emit(event, payload)) as AndroidServiceOptions['emit'],
      memory: {
        get: (key) => {
          const row = memoryGet.get(key) as { value?: unknown } | undefined;
          return typeof row?.value === 'string' ? row.value : null;
        },
        set: (key, value) => {
          memorySet.run(key, value);
        },
      },
    });
    // A thread that goes takes the emulators it started with it.
    const offSessions = ctx.service('sessions').subscribe((event) => {
      if (event.type === 'threadRemoved') void android.release({ threadId: event.threadId });
    });
    ctx.onShutdown(async () => {
      offSessions();
      await android.shutdown();
    });
    // A Code thread's agent looks at its Device tab and acts on it with the side panel's tools.
    const looks = new DeviceLooks({
      android,
      serverWorking: (id) => {
        const session = id === null ? undefined : terminal.list().find((item) => item.id === id);
        return (
          session !== undefined &&
          session.status === 'running' &&
          (session.command !== null || (session.kind === 'task' && session.lastCommand === null))
        );
      },
      emit: ((event: 'agentPointer' | 'agentRotate', payload: never) =>
        ctx.emit(event, payload)) as DeviceLooksOptions['emit'],
      log: ctx.log,
      shrinkOf: (tabId) => shown.get(tabId)?.spec.scale ?? 1,
    });
    const offLooks = browser.setPanelDevices?.(looks);
    ctx.onShutdown(() => offLooks?.());
    const serialOf = (params: unknown): string => {
      const serial = v.nonEmpty(v.record(params).serial, 'serial', 100);
      if (!/^[\w.:-]+$/.test(serial))
        throw new RpcError('invalid_params', 'serial is not a device');
      return serial;
    };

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

    /**
     * Per folder: the server's line that said a native module of the project is missing, the
     * certain sign that Expo Go cannot run it. Kept while the app runs: the line scrolls away.
     * Per terminal: the latest such line it printed, heard as it is printed (a long error after
     * it can push it out of the recent lines before the tab looks).
     */
    const refused = new Map<string, string>();
    const heard = new Map<string, string>();
    const offLines = terminal.onLine((id, text) => {
      if (!/linked|native|TurboModule/i.test(text)) return;
      const line = missingNativeLine([text]);
      if (line !== null) heard.set(id, line);
    });
    ctx.onShutdown(offLines);
    const signsOf = async (cwd: string, sessionId: string | null): Promise<BuildSigns> => {
      const session = sessionInfo(sessionId);
      const lines = session === null ? [] : [...terminal.recentLines(session.id)];
      const said = session === null ? undefined : heard.get(session.id);
      if (said !== undefined) lines.unshift(said);
      const signs = await projectBuildSigns(cwd, lines);
      if (signs.line !== null && !refused.has(cwd)) {
        refused.set(cwd, signs.line);
        ctx.log.info('device: Expo Go cannot run the project, a native module is missing');
      }
      return signs.reason === null && refused.has(cwd)
        ? { ...signs, reason: 'native-module', line: refused.get(cwd) ?? null }
        : signs;
    };
    const buildInfo = async (
      cwd: string,
      sessionId: string | null,
      buildId: string | null,
      serial: string | null,
    ): Promise<AndroidBuildInfo> => {
      const signs = await signsOf(cwd, sessionId);
      const needed = signs.reason !== null;
      let installed: boolean | null = null;
      if (needed && serial !== null && signs.package !== null) {
        installed = await android.installed(serial, signs.package).catch(() => null);
      }
      const java = needed ? ((await android.java())?.root ?? null) : null;
      // The build's terminal: building while its one command has not ended.
      const run =
        buildId === null ? undefined : terminal.list().find((item) => item.id === buildId);
      const building =
        run !== undefined &&
        run.status === 'running' &&
        (run.command !== null || run.lastCommand === null);
      const ended = run !== undefined && !building ? run.lastCommand : null;
      const failed = ended !== null && ended.exitCode !== 0;
      return {
        reason: signs.reason,
        package: signs.package,
        installed,
        java,
        build: signs.build,
        building,
        since: building ? (run.command?.startedAt ?? run.createdAt) : null,
        exitCode: ended?.exitCode ?? null,
        words: failed && run !== undefined ? buildWords(terminal.recentLines(run.id)) : [],
      };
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

      androidSdk: async () => {
        const sdk = await android.sdk();
        return sdk === null ? null : { root: sdk.root, emulator: sdk.emulator !== null };
      },
      androidStatus: () => android.status(),
      androidPickSdk: (params) => {
        const path = v.pathText(v.record(params).path, 'path');
        if (!isAbsolute(path))
          throw new RpcError('invalid_params', 'path must be an absolute path');
        return android.pickSdk(path);
      },
      androidStart: (params) => {
        const p = v.record(params);
        return android.start(
          v.nonEmpty(p.name, 'name', 200),
          v.nonEmpty(p.tabId, 'tabId', 200),
          v.nonEmpty(p.threadId, 'threadId', 200),
        );
      },
      androidRelease: (params) =>
        android.release({ tabId: v.nonEmpty(v.record(params).tabId, 'tabId', 200) }),
      androidStop: (params) => android.stop(serialOf(params)),
      androidWatch: async (params) => {
        const p = v.record(params);
        return {
          mode: await android.watch(serialOf(params), {
            width: v.int(p.width, 'width', 16, 8192),
            height: v.int(p.height, 'height', 16, 8192),
          }),
        };
      },
      androidUnwatch: (params) => android.unwatch(serialOf(params)),
      androidAck: (params) =>
        android.ack(
          serialOf(params),
          v.int(v.record(params).seq, 'seq', 0, Number.MAX_SAFE_INTEGER),
        ),
      androidTouch: (params) => {
        const p = v.record(params);
        if (p.phase !== 'down' && p.phase !== 'move' && p.phase !== 'up') {
          throw new RpcError('invalid_params', 'phase must be down, move or up');
        }
        return android.touch(
          serialOf(params),
          v.int(p.x, 'x', 0, 20_000),
          v.int(p.y, 'y', 0, 20_000),
          p.phase,
        );
      },
      androidKey: (params) => {
        const p = v.record(params);
        const key = v.optStr(p.key, 'key', 40);
        const text = v.optStr(p.text, 'text', 2000);
        if (key === undefined && text === undefined) {
          throw new RpcError('invalid_params', 'a key or a text is needed');
        }
        return android.key(serialOf(params), key, text);
      },
      androidRotate: (params) => android.rotate(serialOf(params)),
      androidExpoGo: (params) => android.hasExpoGo(serialOf(params)),
      androidOpenExpo: (params) =>
        android.openExpo(serialOf(params), v.int(v.record(params).port, 'port', 1, 65535)),
      androidBuild: (params) => {
        const p = v.record(params);
        const buildId = sessionOf({ sessionId: p.buildId });
        return buildInfo(
          cwdOf(params),
          sessionOf(params),
          buildId,
          p.serial === null || p.serial === undefined ? null : serialOf(params),
        );
      },
      androidPickJava: (params) => {
        const path = v.pathText(v.record(params).path, 'path');
        if (!isAbsolute(path))
          throw new RpcError('invalid_params', 'path must be an absolute path');
        return android.pickJava(path);
      },
      androidOpenBuild: async (params) => {
        const cwd = cwdOf(params);
        const signs = await signsOf(cwd, null);
        if (signs.package === null) {
          throw new RpcError('device.no_build', 'The project names no Android package');
        }
        await android.openBuild(serialOf(params), {
          package: signs.package,
          // Only a development build answers the link that loads a project from a server.
          scheme: signs.devClient ? signs.scheme : null,
          port: v.int(v.record(params).port, 'port', 1, 65535),
        });
      },
    };
  },
});
