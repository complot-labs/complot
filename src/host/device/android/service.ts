import { type ChildProcess, spawn } from 'node:child_process';
import type { Logger } from '../../../node/log';
import {
  ANDROID_KEYCODES,
  type AndroidDevice,
  type AndroidFrame,
  type AndroidScreenMode,
  type AndroidSdkInfo,
  type AndroidStarting,
  type AndroidStatus,
  type AndroidVideo,
  bridgeText,
  panelPoint,
  recordSize,
} from '../../../shared/android';
import { devClientLink } from '../../../shared/android-build';
import { RpcError } from '../../../shared/rpc/errors';
import {
  adb,
  adbBytes,
  childEnv,
  freeConsolePort,
  freePort,
  listDevices,
  listening,
  spawnEmulator,
} from './bridge';
import { EmulatorLink, type Stream } from './grpc';
import { findJava, JAVA_MIN, type JavaHome, javaAt } from './java';
import { bytesAt, numberAt, ProtoWriter, readProto } from './proto';
import {
  type AndroidSdk,
  avdHome,
  type EmulatorDevice,
  findSdk,
  listEmulatorDevices,
  sdkAt,
} from './sdk';
import { warmBundle } from './warm';

/** The bridge's server listens here; when the app started it, the app stops it on quit. */
const BRIDGE_PORT = 5037;
/** An emulator not seen by the bridge in this long did not start with this graphics. */
const LAUNCH_MS = 120_000;
/** A whole boot, cold, on a busy computer (239 s measured while a build ran). */
const BOOT_MS = 10 * 60_000;
/** Waiting for an emulator to end after the bridge told it to. */
const STOP_MS = 60_000;
/** The system's screen recorder stops itself after this long; the next one follows at once. */
const RECORD_LIMIT_S = 170;

/** The quiet after which the recorder's output is taken to end on a whole frame. */
const VIDEO_QUIET_MS = 4;

/** How often a phone's screen is asked whether it turned, while it is shown. */
const TURN_LOOK_MS = 2500;

/** A phone's press waits this long for its release before it is sent as a press held. */
const PHONE_TAP_MS = 150;

/** A phone's drag: one point at most this often (each is an input command on the phone). */
const PHONE_MOVE_MS = 50;

/** The emulator's graphics, tried in this order: the computer's own GPU, then drawing in software. */
const GPU_MODES = ['host', 'swiftshader_indirect'] as const;

export interface AndroidServiceOptions {
  readonly log: Logger;
  readonly env: NodeJS.ProcessEnv;
  readonly emit: {
    (event: 'androidFrame', payload: AndroidFrame): void;
    (event: 'androidVideo', payload: AndroidVideo): void;
  };
  /** Small remembered values: the folder picked as the SDK, the graphics that worked per device. */
  readonly memory: {
    get(key: string): string | null;
    set(key: string, value: string): void;
  };
}

interface Started {
  readonly serial: string;
  readonly name: string;
  readonly label: string;
  /** The Device tab that started it, and its thread. */
  readonly tabId: string;
  readonly threadId: string;
  readonly child: ChildProcess;
  readonly link: EmulatorLink;
  /** The rotation the app gave it, in degrees about the screen's axis. */
  rotation: number;
  /** How its latest picture is turned, in quarters (the emulator's own numbering). */
  quarter: number;
}

interface Starting extends AndroidStarting {
  phase: AndroidStarting['phase'];
  words: string[];
  readonly tabId: string;
  readonly threadId: string;
  child: ChildProcess | null;
}

interface Watch {
  readonly serial: string;
  readonly mode: AndroidScreenMode;
  seq: number;
  inFlight: boolean;
  /** Frames: the latest one waiting. Video: everything recorded since the last piece went. */
  pendingFrame: AndroidFrame | null;
  pendingVideo: Uint8Array[];
  pendingReset: boolean;
  /** The recorder's output is still arriving: the piece waits for it. */
  quiet: NodeJS.Timeout | null;
  /** The screen as it is shown now: the panel's size, turned when the device lies on its side. */
  screen: { width: number; height: number };
  stop(): void;
}

/** A colour code in a program's output. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** Up to the last few lines a program printed that read as an error. */
function errorLines(lines: readonly string[]): string[] {
  return lines
    .map((line) => line.replace(ANSI, '').trim())
    .filter((line) => /\b(error|fatal|failed|cannot|unable)\b/i.test(line))
    .slice(-4);
}

export class AndroidService {
  readonly #options: AndroidServiceOptions;
  #sdk: AndroidSdk | null | undefined;
  #java: JavaHome | null | undefined;
  #serverStartedHere = false;
  #serverReady: Promise<void> | null = null;
  readonly #started = new Map<string, Started>();
  readonly #starting = new Map<string, Starting>();
  readonly #watches = new Map<string, Watch>();
  /** Per running emulator not started here: its device name, asked once. */
  readonly #avdNames = new Map<string, string>();
  /** Per device: its screen in its natural (portrait) orientation. */
  readonly #screens = new Map<string, { width: number; height: number }>();
  /** Per device without the emulator's interface: a shell kept open for its input commands. */
  readonly #shells = new Map<string, ChildProcess>();
  /** Per phone: a drag's latest point not yet sent, and the timer that sends it. */
  readonly #order = new Map<string, Promise<void>>();
  readonly #moves = new Map<string, { point: string | null; timer: NodeJS.Timeout }>();
  /** A phone's press not sent yet: released at once, it goes as one tap. */
  readonly #downs = new Map<string, { point: string; timer: NodeJS.Timeout }>();
  /** Per device: the pictures sent to the page so far, said when its screen is watched or not. */
  readonly #sent = new Map<string, number>();
  /** Per device: when the project's bundle began to be built for it (`openExpo`). */
  readonly #bundling = new Map<string, number>();
  #stopped = false;

  constructor(options: AndroidServiceOptions) {
    this.#options = options;
  }

  async sdk(): Promise<AndroidSdk | null> {
    if (this.#sdk === undefined || this.#sdk === null) {
      this.#sdk = await findSdk({
        env: this.#options.env,
        picked: this.#options.memory.get('sdk.picked'),
      });
    }
    return this.#sdk;
  }

  /** A Java home for a project's Android build; looked for again while none is found. */
  async java(): Promise<JavaHome | null> {
    if (this.#java === undefined || this.#java === null) {
      this.#java = await findJava({
        env: this.#options.env,
        sdkRoot: (await this.sdk())?.root ?? null,
        picked: this.#options.memory.get('java.picked'),
      });
    }
    return this.#java;
  }

  async pickJava(path: string): Promise<boolean> {
    const java = await javaAt(path);
    if (java === null || (java.version !== null && java.version < JAVA_MIN)) return false;
    this.#options.memory.set('java.picked', path);
    this.#java = java;
    return true;
  }

  async pickSdk(path: string): Promise<AndroidSdkInfo | null> {
    const sdk = await sdkAt(path);
    if (sdk === null) return null;
    this.#options.memory.set('sdk.picked', path);
    this.#sdk = sdk;
    return { root: sdk.root, emulator: sdk.emulator !== null };
  }

  /**
   * The bridge's server, started without handing it this process's pipes: a server started by
   * an ordinary bridge command inherits them, and the command then never seems to end.
   */
  async #bridge(again = true): Promise<AndroidSdk> {
    const sdk = await this.sdk();
    if (sdk === null) throw new RpcError('device.no_sdk', 'No Android SDK was found');
    if (this.#serverReady === null) {
      this.#serverReady = (async () => {
        if (await listening(BRIDGE_PORT)) return;
        await new Promise<void>((resolve) => {
          const child = spawn(sdk.adb, ['start-server'], {
            env: childEnv(sdk),
            stdio: 'ignore',
            windowsHide: true,
          });
          child.once('exit', () => resolve());
          child.once('error', () => resolve());
        });
        this.#serverStartedHere = true;
      })();
    }
    await this.#serverReady;
    // The server may have been stopped by someone else since: started again, the same way.
    if (!(await listening(BRIDGE_PORT))) {
      this.#serverReady = null;
      if (again) return this.#bridge(false);
      throw new RpcError('device.no_bridge', "The Android debug bridge's server did not start");
    }
    return sdk;
  }

  async #adb(args: readonly string[], timeoutMs?: number) {
    return adb(await this.#bridge(), args, timeoutMs);
  }

  async status(): Promise<AndroidStatus> {
    const sdk = await this.sdk();
    if (sdk === null) return { sdk: null, running: [], starting: [], stopped: [] };
    await this.#bridge();
    const devices = await listDevices(sdk);
    // A serial gone from the bridge may come back as another device: what was asked of it goes.
    for (const serial of [...this.#avdNames.keys(), ...this.#screens.keys()]) {
      if (!devices.some((device) => device.serial === serial)) {
        this.#avdNames.delete(serial);
        this.#screens.delete(serial);
      }
    }
    const avds = sdk.emulator === null ? [] : await listEmulatorDevices(avdHome(this.#options.env));
    const running: AndroidDevice[] = [];
    const runningNames = new Set<string>();
    for (const device of devices) {
      if (device.state === 'other') continue;
      const started = this.#started.get(device.serial);
      let name: string | null = started?.name ?? null;
      if (device.emulator && name === null && device.state === 'device') {
        name = await this.#avdName(device.serial);
      }
      if (name !== null) runningNames.add(name);
      // Still starting: shown as starting until Android is up in it.
      if (started === undefined && name !== null && this.#starting.has(name)) continue;
      const avd = avds.find((item) => item.name === name);
      running.push({
        serial: device.serial,
        name,
        label: avd?.label ?? started?.label ?? device.model ?? device.serial,
        kind: device.emulator ? 'emulator' : 'phone',
        state: device.state,
        startedHere: started !== undefined,
      });
    }
    const starting = [...this.#starting.values()].map(
      ({ name, label, phase, since, fromSnapshot, words }) => ({
        name,
        label,
        phase,
        since,
        fromSnapshot,
        words,
      }),
    );
    const stopped = avds
      .filter((avd) => !runningNames.has(avd.name) && !this.#starting.has(avd.name))
      .map(({ name, label, snapshot }) => ({ name, label, snapshot }));
    return { sdk: { root: sdk.root, emulator: sdk.emulator !== null }, running, starting, stopped };
  }

  async #avdName(serial: string): Promise<string | null> {
    const known = this.#avdNames.get(serial);
    if (known !== undefined) return known;
    const result = await this.#adb(['-s', serial, 'emu', 'avd', 'name'], 5000);
    const name = result.stdout.split(/\r?\n/)[0]?.trim() ?? '';
    if (result.code !== 0 || !/^[\w.-]+$/.test(name)) return null;
    this.#avdNames.set(serial, name);
    return name;
  }

  /** Starts an emulator device; the progress is read from `status`. */
  async start(name: string, tabId: string, threadId: string): Promise<void> {
    const sdk = await this.#bridge();
    if (sdk.emulator === null) throw new RpcError('device.no_emulator', 'This SDK has no emulator');
    if (
      this.#starting.get(name)?.phase === 'launching' ||
      this.#starting.get(name)?.phase === 'booting'
    ) {
      return;
    }
    if ([...this.#started.values()].some((item) => item.name === name)) return;
    const avd = (await listEmulatorDevices(avdHome(this.#options.env))).find(
      (item) => item.name === name,
    );
    if (avd === undefined)
      throw new RpcError('device.unknown_device', 'No emulator device by this name');
    const state: Starting = {
      name,
      label: avd.label,
      phase: 'launching',
      since: Date.now(),
      fromSnapshot: avd.snapshot,
      words: [],
      tabId,
      threadId,
      child: null,
    };
    this.#starting.set(name, state);
    void this.#boot(sdk, avd, state).catch((error: unknown) => {
      state.phase = 'failed';
      state.words = [String(error instanceof Error ? error.message : error)];
      this.#options.log.warn('android: start failed', { name, error: String(error) });
    });
  }

  async #boot(sdk: AndroidSdk, avd: EmulatorDevice, state: Starting): Promise<void> {
    const remembered = this.#options.memory.get(`gpu.${avd.name}`);
    const modes = remembered === null ? [...GPU_MODES] : [remembered];
    for (const [index, gpu] of modes.entries()) {
      const taken = new Set([...this.#started.keys()].map((serial) => Number(serial.slice(9))));
      const consolePort = await freeConsolePort(taken);
      const grpcPort = await freePort();
      const serial = `emulator-${consolePort}`;
      const child = spawnEmulator(sdk, avd.name, { consolePort, grpcPort, gpu });
      state.child = child;
      state.phase = 'launching';
      const lines: string[] = [];
      const keep = (chunk: Buffer) => {
        lines.push(...chunk.toString('utf8').split(/\r?\n/));
        if (lines.length > 200) lines.splice(0, lines.length - 200);
      };
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      const started = Date.now();
      this.#options.log.info('android: emulator starting', {
        name: avd.name,
        gpu,
        pid: child.pid,
        snapshot: avd.snapshot,
      });
      const outcome = await this.#waitBoot(child, serial, state, started);
      if (outcome === 'ready') {
        this.#options.memory.set(`gpu.${avd.name}`, gpu);
        const entry: Started = {
          serial,
          name: avd.name,
          label: avd.label,
          tabId: state.tabId,
          threadId: state.threadId,
          child,
          link: new EmulatorLink(grpcPort),
          rotation: 0,
          quarter: 0,
        };
        this.#started.set(serial, entry);
        this.#starting.delete(avd.name);
        child.once('exit', () => {
          // Ended by itself or by the person elsewhere: nothing left to watch or stop.
          if (this.#started.get(serial) === entry) this.#forget(serial);
        });
        this.#options.log.info('android: emulator ready', {
          name: avd.name,
          gpu,
          ms: Date.now() - started,
        });
        return;
      }
      // Not up: this graphics did not work here. The next mode is tried; the last says why.
      if (child.exitCode === null && child.pid !== undefined) await this.#endOwn(child);
      this.#options.log.warn('android: emulator did not start', {
        name: avd.name,
        gpu,
        outcome,
        words: errorLines(lines),
      });
      if (this.#stopped) return;
      if (index === modes.length - 1 || outcome === 'timeout') {
        state.phase = 'failed';
        state.words =
          errorLines(lines).length > 0
            ? errorLines(lines)
            : [`The emulator did not start (${outcome}).`];
        state.child = null;
        return;
      }
    }
  }

  async #waitBoot(
    child: ChildProcess,
    serial: string,
    state: Starting,
    started: number,
  ): Promise<'ready' | 'exited' | 'unseen' | 'timeout'> {
    let seen = false;
    for (;;) {
      if (this.#stopped) return 'exited';
      if (child.exitCode !== null || child.signalCode !== null) return 'exited';
      const elapsed = Date.now() - started;
      if (!seen && elapsed > LAUNCH_MS) return 'unseen';
      if (elapsed > BOOT_MS) return 'timeout';
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!seen) {
        const devices = await listDevices(await this.#bridge());
        if (devices.some((device) => device.serial === serial && device.state === 'device')) {
          seen = true;
          state.phase = 'booting';
        }
        continue;
      }
      const done = await this.#adb(['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], 5000);
      if (done.stdout.trim() === '1') return 'ready';
    }
  }

  /** Ends a process the app started, with what it started (by its PID), when its own way failed. */
  async #endOwn(child: ChildProcess): Promise<void> {
    if (child.pid === undefined || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.once('exit', () => resolve());
      killer.once('error', () => resolve());
    });
  }

  #forget(serial: string): void {
    this.unwatch(serial);
    const started = this.#started.get(serial);
    started?.link.close();
    this.#started.delete(serial);
    this.#screens.delete(serial);
    this.#avdNames.delete(serial);
    this.#shells.get(serial)?.kill();
    this.#shells.delete(serial);
  }

  /** Stops an emulator the app started: the bridge tells it to end (it keeps its snapshot). */
  async stop(serial: string): Promise<void> {
    const started = this.#started.get(serial);
    if (started === undefined) {
      throw new RpcError(
        'device.not_started_here',
        'Only a device the app started is stopped by it',
      );
    }
    this.unwatch(serial);
    await this.#adb(['-s', serial, 'emu', 'kill'], 15_000);
    const ended = await new Promise<boolean>((resolve) => {
      if (started.child.exitCode !== null) return resolve(true);
      const timer = setTimeout(() => resolve(false), STOP_MS);
      started.child.once('exit', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    if (!ended) await this.#endOwn(started.child);
    this.#forget(serial);
  }

  /** The emulators a tab or a thread started, when it goes: those starting end at once. */
  async release(by: { readonly tabId?: string; readonly threadId?: string }): Promise<void> {
    const mine = (item: { readonly tabId: string; readonly threadId: string }) =>
      item.tabId === by.tabId || item.threadId === by.threadId;
    for (const state of [...this.#starting.values()]) {
      if (!mine(state)) continue;
      this.#starting.delete(state.name);
      state.phase = 'failed';
      if (state.child !== null) await this.#endOwn(state.child);
    }
    for (const started of [...this.#started.values()]) {
      if (!mine(started)) continue;
      this.#options.log.info('android: emulator released', {
        serial: started.serial,
        by: by.tabId !== undefined ? 'tab' : 'thread',
      });
      await this.stop(started.serial).catch(() => undefined);
    }
  }

  /** On quit: every emulator the app started is told to end, and the bridge's server if it was ours. */
  async shutdown(): Promise<void> {
    this.#stopped = true;
    for (const serial of [...this.#watches.keys()]) this.unwatch(serial);
    const sdk = this.#sdk ?? null;
    await Promise.all(
      [...this.#started.values()].map(async (started) => {
        // The emulator saves its snapshot and ends by itself; the quit does not wait for it.
        if (sdk !== null) await adb(sdk, ['-s', started.serial, 'emu', 'kill'], 4000);
        started.link.close();
      }),
    );
    for (const state of this.#starting.values()) {
      if (state.child !== null) await this.#endOwn(state.child);
    }
    for (const shell of this.#shells.values()) shell.kill();
    if (this.#serverStartedHere && sdk !== null) await adb(sdk, ['kill-server'], 3000);
  }

  /** The screen in its natural orientation, in device pixels. */
  async #screen(serial: string): Promise<{ width: number; height: number }> {
    const known = this.#screens.get(serial);
    if (known !== undefined) return known;
    const out = (await this.#adb(['-s', serial, 'shell', 'wm', 'size'], 8000)).stdout;
    const match =
      /Override size:\s*(\d+)x(\d+)/.exec(out) ?? /Physical size:\s*(\d+)x(\d+)/.exec(out);
    const a = Number(match?.[1] ?? 1080);
    const b = Number(match?.[2] ?? 1920);
    const screen = { width: Math.min(a, b), height: Math.max(a, b) };
    this.#screens.set(serial, screen);
    return screen;
  }

  async watch(serial: string, box: { width: number; height: number }): Promise<AndroidScreenMode> {
    this.unwatch(serial);
    const started = this.#linked(serial);
    const mode: AndroidScreenMode = started !== undefined ? 'frames' : 'video';
    const screen = await this.#screen(serial);
    const watch: Watch = {
      serial,
      mode,
      seq: 0,
      inFlight: false,
      pendingFrame: null,
      pendingVideo: [],
      pendingReset: false,
      quiet: null,
      screen,
      stop: () => undefined,
    };
    this.#watches.set(serial, watch);
    this.#options.log.info('android: screen watched', {
      serial,
      mode,
      sent: this.#sent.get(serial) ?? 0,
    });
    if (started !== undefined) this.#watchFrames(watch, started, box, screen);
    else this.#watchVideo(watch, box, screen);
    return mode;
  }

  #watchFrames(
    watch: Watch,
    started: Started,
    box: { width: number; height: number },
    screen: { width: number; height: number },
  ): void {
    let stream: Stream | null = null;
    let ended = false;
    const open = (): void => {
      const format = new ProtoWriter()
        .int(1, 1) // RGBA8888
        .int(3, Math.max(16, Math.round(box.width)))
        .int(4, Math.max(16, Math.round(box.height)))
        .finish();
      stream = started.link.stream('streamScreenshot', format, (message) => {
        const image = readProto(message);
        const format = readProto(bytesAt(image, 1) ?? new Uint8Array(0));
        const width = numberAt(format, 3);
        const height = numberAt(format, 4);
        const pixels = bytesAt(image, 4) ?? new Uint8Array(0);
        const wide = width > height;
        const quarter = numberAt(readProto(bytesAt(format, 2) ?? new Uint8Array(0)), 1);
        if (quarter !== started.quarter) {
          started.quarter = quarter;
          this.#options.log.info('android: screen turned', { serial: watch.serial, quarter });
        }
        this.#sendFrame(watch, {
          serial: watch.serial,
          seq: 0,
          width,
          height,
          screenWidth: wide ? screen.height : screen.width,
          screenHeight: wide ? screen.width : screen.height,
          pixels: width > 0 && pixels.length === width * height * 4 ? pixels : new Uint8Array(0),
        });
      });
      // The stream ends with the emulator, or on its own: opened again while still watched.
      void stream.done.then(() => {
        if (
          !ended &&
          this.#watches.get(watch.serial) === watch &&
          this.#started.has(watch.serial)
        ) {
          setTimeout(() => {
            if (!ended && this.#watches.get(watch.serial) === watch) open();
          }, 500);
        }
      });
    };
    open();
    watch.stop = () => {
      ended = true;
      stream?.cancel();
    };
  }

  #sendFrame(watch: Watch, frame: AndroidFrame): void {
    if (this.#watches.get(watch.serial) !== watch) return;
    if (watch.inFlight) {
      watch.pendingFrame = frame;
      return;
    }
    watch.seq += 1;
    watch.inFlight = true;
    this.#sent.set(watch.serial, (this.#sent.get(watch.serial) ?? 0) + 1);
    this.#options.emit('androidFrame', { ...frame, seq: watch.seq });
  }

  #watchVideo(
    watch: Watch,
    box: { width: number; height: number },
    screen: { width: number; height: number },
  ): void {
    let child: ChildProcess | null = null;
    let ended = false;
    let quarter = -1;
    let look: NodeJS.Timeout | null = null;
    const turned = (q: number) =>
      q % 2 === 1 ? { width: screen.height, height: screen.width } : screen;
    const record = async (): Promise<void> => {
      const sdk = await this.#bridge();
      if (quarter < 0) quarter = await this.#turn(watch.serial);
      if (ended) return;
      // The recorder keeps the size it starts with: it is started turned as the screen is.
      watch.screen = turned(quarter);
      watch.pendingVideo = [];
      const size = recordSize(watch.screen, box);
      child = spawn(
        sdk.adb,
        [
          '-s',
          watch.serial,
          'exec-out',
          'screenrecord',
          '--output-format=h264',
          `--size=${size.width}x${size.height}`,
          '--bit-rate=6000000',
          `--time-limit=${RECORD_LIMIT_S}`,
          '-',
        ],
        { env: childEnv(sdk), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      watch.pendingReset = true;
      child.stdout?.on('data', (chunk: Buffer) => this.#sendVideo(watch, chunk));
      child.once('exit', () => {
        if (!ended && this.#watches.get(watch.serial) === watch) {
          setTimeout(() => void record(), 300);
        }
      });
    };
    void record();
    // A phone turned in the hand (or an app that turns itself): the recorder starts again turned.
    const lookAgain = (): void => {
      look = setTimeout(async () => {
        const now = await this.#turn(watch.serial).catch(() => quarter);
        if (ended) return;
        if (quarter >= 0 && now !== quarter) {
          quarter = now;
          child?.kill();
        }
        lookAgain();
      }, TURN_LOOK_MS);
    };
    lookAgain();
    watch.stop = () => {
      ended = true;
      if (look !== null) clearTimeout(look);
      child?.kill();
    };
  }

  /** How a device's display is turned now, in quarters; 0 when it cannot say. */
  async #turn(serial: string): Promise<number> {
    const out = (
      await this.#adb(
        [
          '-s',
          serial,
          'shell',
          "dumpsys window displays | grep -m1 -oE 'mDisplayRotation=ROTATION_[0-9]+'",
        ],
        8000,
      ).catch(() => ({ stdout: '' }))
    ).stdout;
    const degrees = Number(/ROTATION_(\d+)/.exec(out)?.[1] ?? 0);
    return Math.round(degrees / 90) % 4;
  }

  /**
   * The recorder writes a frame at a time; the pipe may cut one in pieces, read back to back. A
   * piece goes after VIDEO_QUIET_MS without more, so it ends where a frame ends and the page can
   * decode its last frame at once (a still screen sends nothing after it).
   */
  #sendVideo(watch: Watch, chunk: Buffer): void {
    if (this.#watches.get(watch.serial) !== watch) return;
    watch.pendingVideo.push(new Uint8Array(chunk));
    if (watch.quiet !== null) clearTimeout(watch.quiet);
    watch.quiet = setTimeout(() => {
      watch.quiet = null;
      if (!watch.inFlight) this.#flushVideo(watch);
    }, VIDEO_QUIET_MS);
  }

  #flushVideo(watch: Watch): void {
    if (this.#watches.get(watch.serial) !== watch) return;
    if (watch.pendingVideo.length === 0 || watch.quiet !== null) return;
    const size = watch.pendingVideo.reduce((sum, part) => sum + part.length, 0);
    const data = new Uint8Array(size);
    let at = 0;
    for (const part of watch.pendingVideo) {
      data.set(part, at);
      at += part.length;
    }
    watch.pendingVideo = [];
    watch.seq += 1;
    watch.inFlight = true;
    const reset = watch.pendingReset;
    watch.pendingReset = false;
    this.#sent.set(watch.serial, (this.#sent.get(watch.serial) ?? 0) + 1);
    this.#options.emit('androidVideo', {
      serial: watch.serial,
      seq: watch.seq,
      reset,
      screenWidth: watch.screen.width,
      screenHeight: watch.screen.height,
      data,
    });
  }

  ack(serial: string, seq: number): void {
    const watch = this.#watches.get(serial);
    if (watch === undefined || seq !== watch.seq) return;
    watch.inFlight = false;
    if (watch.mode === 'frames') {
      const next = watch.pendingFrame;
      watch.pendingFrame = null;
      if (next !== null) this.#sendFrame(watch, next);
    } else {
      this.#flushVideo(watch);
    }
  }

  unwatch(serial: string): void {
    const watch = this.#watches.get(serial);
    if (watch === undefined) return;
    this.#watches.delete(serial);
    if (watch.quiet !== null) clearTimeout(watch.quiet);
    watch.stop();
    this.#options.log.info('android: screen unwatched', {
      serial,
      sent: this.#sent.get(serial) ?? 0,
    });
  }

  /** A shell kept open on a device for its input commands: each command no longer starts the bridge. */
  async #shell(serial: string): Promise<ChildProcess> {
    const open = this.#shells.get(serial);
    if (open !== undefined && open.exitCode === null) return open;
    const sdk = await this.#bridge();
    const shell = spawn(sdk.adb, ['-s', serial, 'shell'], {
      env: childEnv(sdk),
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    shell.once('exit', () => {
      if (this.#shells.get(serial) === shell) this.#shells.delete(serial);
    });
    this.#shells.set(serial, shell);
    return shell;
  }

  async #run(serial: string, command: string): Promise<void> {
    const shell = await this.#shell(serial);
    shell.stdin?.write(`${command}\n`);
  }

  /** Input to one device goes in the order it came: a lift never passes the move before it. */
  #inOrder(serial: string, task: () => Promise<void>): Promise<void> {
    const previous = this.#order.get(serial) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.#order.set(serial, next);
    void next
      .finally(() => {
        if (this.#order.get(serial) === next) this.#order.delete(serial);
      })
      .catch(() => undefined);
    return next;
  }

  touch(serial: string, x: number, y: number, phase: 'down' | 'move' | 'up'): Promise<void> {
    return this.#inOrder(serial, () => this.#touch(serial, x, y, phase));
  }

  key(serial: string, key: string | undefined, text: string | undefined): Promise<void> {
    return this.#inOrder(serial, () => this.#key(serial, key, text));
  }

  async #touch(serial: string, x: number, y: number, phase: 'down' | 'move' | 'up'): Promise<void> {
    const started = this.#linked(serial);
    if (started !== undefined) {
      // The page presses the screen as it shows it; the emulator takes the upright panel's point.
      const panel = await this.#screen(serial);
      const at = panelPoint(Math.round(x), Math.round(y), started.quarter, panel);
      const point = new ProtoWriter()
        .int(1, at.x)
        .int(2, at.y)
        .int(3, 0)
        .int(4, phase === 'up' ? 0 : 1);
      await started.link.call('sendTouch', new ProtoWriter().message(1, point).finish());
      return;
    }
    // A phone has no such interface: each step is an input command, which takes a moment to
    // start on the phone, so a drag sends its latest point at most every PHONE_MOVE_MS.
    const point = `${Math.round(x)} ${Math.round(y)}`;
    // Each input command is a program started on the phone, so a press and its release sent
    // apart can reach it far enough apart to read as a long press. A press therefore waits a
    // moment: released in time it goes as one tap (or one swipe, if the release is elsewhere);
    // held or moved, it goes as a press and follows the finger.
    const held = this.#downs.get(serial);
    if (held !== undefined) {
      clearTimeout(held.timer);
      this.#downs.delete(serial);
    }
    if (phase === 'down') {
      const entry = {
        point,
        timer: setTimeout(() => {
          if (this.#downs.get(serial) !== entry) return;
          this.#downs.delete(serial);
          void this.#run(serial, `input motionevent DOWN ${point}`);
        }, PHONE_TAP_MS),
      };
      this.#downs.set(serial, entry);
      return;
    }
    if (held !== undefined) {
      if (phase === 'up') {
        await this.#run(
          serial,
          held.point === point ? `input tap ${point}` : `input swipe ${held.point} ${point} 120`,
        );
        return;
      }
      await this.#run(serial, `input motionevent DOWN ${held.point}`);
    }
    const pending = this.#moves.get(serial);
    if (phase === 'move') {
      if (pending !== undefined) {
        pending.point = point;
        return;
      }
      const entry = {
        point: point as string | null,
        timer: setTimeout(() => this.#flushMove(serial), PHONE_MOVE_MS),
      };
      this.#moves.set(serial, entry);
      await this.#run(serial, `input motionevent MOVE ${point}`);
      entry.point = null;
      return;
    }
    if (pending !== undefined) {
      clearTimeout(pending.timer);
      this.#moves.delete(serial);
      if (pending.point !== null)
        await this.#run(serial, `input motionevent MOVE ${pending.point}`);
    }
    await this.#run(serial, `input motionevent UP ${point}`);
  }

  #flushMove(serial: string): void {
    const pending = this.#moves.get(serial);
    if (pending === undefined) return;
    this.#moves.delete(serial);
    if (pending.point === null) return;
    const point = pending.point;
    const entry = {
      point: null as string | null,
      timer: setTimeout(() => this.#flushMove(serial), PHONE_MOVE_MS),
    };
    this.#moves.set(serial, entry);
    void this.#run(serial, `input motionevent MOVE ${point}`);
  }

  async #key(serial: string, key: string | undefined, text: string | undefined): Promise<void> {
    const started = this.#linked(serial);
    if (started !== undefined) {
      // A character of the keyboard goes as its key (measured: a run of single-character texts
      // loses most of them). Anything else, a pasted text or a letter such as ñ that the
      // emulator's keyboard has no key for, goes through the emulator's clipboard and a paste.
      const typed = text ?? key;
      if (text !== undefined && !(text.length === 1 && text >= ' ' && text <= '~')) {
        await started.link.call('setClipboard', new ProtoWriter().string(1, text).finish());
        await started.link.call('sendKey', new ProtoWriter().int(2, 2).string(4, 'Paste').finish());
        return;
      }
      // keypress: down, then up
      await started.link.call(
        'sendKey',
        new ProtoWriter()
          .int(2, 2)
          .string(4, typed ?? '')
          .finish(),
      );
      return;
    }
    if (key !== undefined && ANDROID_KEYCODES[key] !== undefined) {
      await this.#run(serial, `input keyevent ${ANDROID_KEYCODES[key]}`);
      return;
    }
    const typed = text ?? (key !== undefined && [...key].length === 1 ? key : undefined);
    if (typed !== undefined && typed !== '')
      await this.#run(serial, `input text ${bridgeText(typed)}`);
  }

  /**
   * The emulator this app started, whose own interface shows and drives it; undefined for a phone.
   * COMPLOT_TEST_DEVICE_SCREEN=video treats an emulator as a phone (its screen recording, its
   * input commands): how the phone's way is tried where no phone is plugged in. A development
   * switch: the installable app does not hand it to the host.
   */
  #linked(serial: string): Started | undefined {
    if (this.#options.env.COMPLOT_TEST_DEVICE_SCREEN === 'video') return undefined;
    return this.#started.get(serial);
  }

  /** Turns an emulator a quarter: its motion sensors say the device turned, as a hand turns it. */
  async rotate(serial: string): Promise<void> {
    const started = this.#started.get(serial);
    if (started === undefined) {
      throw new RpcError('device.cannot_rotate', 'Only an emulator is turned from here');
    }
    started.rotation = started.rotation === 0 ? -90 : 0;
    const angles = new Uint8Array(12);
    new DataView(angles.buffer).setFloat32(8, started.rotation, true);
    const value = new ProtoWriter().bytes(1, angles);
    // PhysicalModelValue { target: ROTATION, value: [x, y, z] }
    await started.link.call(
      'setPhysicalModel',
      new ProtoWriter().int(1, 1).message(3, value).finish(),
    );
  }

  /**
   * Opens a dev server in Expo Go on a device the way Expo's tool does: the port reversed to the
   * device, then the link. False when Expo Go is not on it.
   */
  // ------------------------------------------------- what an agent looks at and acts on

  /**
   * The screen's own view tree, as the system dumps it for accessibility (XML); `null` when it
   * could not be read (the screen never settled, the device went).
   */
  async viewTree(serial: string): Promise<string | null> {
    const out = (
      await this.#adb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], 30_000)
    ).stdout;
    const start = out.indexOf('<?xml');
    const end = out.lastIndexOf('</hierarchy>');
    return start < 0 || end < start ? null : out.slice(start, end + '</hierarchy>'.length);
  }

  /** One still of the screen as it is now, raw (`screencap`), whether its picture is watched or not. */
  async still(serial: string): Promise<Buffer | null> {
    return adbBytes(await this.#bridge(), ['-s', serial, 'exec-out', 'screencap'], 20_000);
  }

  /** The device's name and kind, as the bridge lists it; `undefined` when it is not running. */
  async device(serial: string): Promise<AndroidDevice | undefined> {
    return (await this.status()).running.find((device) => device.serial === serial);
  }

  /**
   * The screen's size as it is shown now, in its pixels: turned when the display lies on its side
   * (the display's own rotation, which an app that keeps itself upright does not change).
   */
  async shownScreen(serial: string): Promise<{ width: number; height: number; side: boolean }> {
    const [upright, quarter] = await Promise.all([this.#screen(serial), this.#turn(serial)]);
    const side = quarter % 2 === 1;
    return side
      ? { width: upright.height, height: upright.width, side }
      : { width: upright.width, height: upright.height, side };
  }

  /** A press at a point of the screen as shown, in its pixels: in order with the person's input. */
  tap(serial: string, x: number, y: number): Promise<void> {
    return this.#inOrder(serial, async () => {
      await this.#adb(['-s', serial, 'shell', 'input', 'tap', String(x), String(y)], 10_000);
    });
  }

  /** A finger drawn from one point to another of the screen as shown. */
  swipe(
    serial: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
    ms: number,
  ): Promise<void> {
    return this.#inOrder(serial, async () => {
      await this.#adb(
        [
          '-s',
          serial,
          'shell',
          'input',
          'swipe',
          ...[from.x, from.y, to.x, to.y, ms].map((n) => String(Math.round(n))),
        ],
        10_000,
      );
    });
  }

  /** The project's bundle is being built for this device (`openExpo`), since when. */
  bundlingSince(serial: string): number | null {
    return this.#bundling.get(serial) ?? null;
  }

  async hasExpoGo(serial: string): Promise<boolean> {
    return this.installed(serial, 'host.exp.exponent');
  }

  /** Whether a package is installed on a device. */
  async installed(serial: string, pkg: string): Promise<boolean> {
    const found = await this.#adb(['-s', serial, 'shell', 'pm', 'path', pkg], 10_000);
    return found.stdout.includes('package:');
  }

  /** The screen of a package that takes an intent, as `package/.Activity`; undefined when none. */
  async #screenFor(
    serial: string,
    pkg: string,
    intent: readonly string[],
  ): Promise<string | undefined> {
    const resolved = await this.#adb(
      ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', ...intent, pkg],
      10_000,
    );
    return resolved.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith(`${pkg}/`))
      .at(-1);
  }

  /**
   * Opens a project's own build on a device, loading the project from its server the way the
   * tool does: the server's port carried to the device's loopback by the bridge. A development
   * build is opened with its link when one of its screens takes it; a plain debug build looks
   * for its server on the device's port 8081, so that port is carried to the server's too, and
   * its launcher screen is opened. The app is stopped first, so it loads from the server now
   * rather than showing what it held before (an emulator's snapshot keeps a running app).
   */
  async openBuild(
    serial: string,
    build: { readonly package: string; readonly scheme: string | null; readonly port: number },
  ): Promise<void> {
    const { package: pkg, scheme, port } = build;
    if (!(await this.installed(serial, pkg))) {
      throw new RpcError('device.no_build', 'The app is not installed on this device');
    }
    await this.#adb(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`], 10_000);
    if (port !== 8081)
      await this.#adb(['-s', serial, 'reverse', 'tcp:8081', `tcp:${port}`], 10_000);
    await this.#adb(['-s', serial, 'shell', 'am', 'force-stop', pkg], 10_000);
    // Quoted for the device's shell: the link holds `?`.
    const link = scheme === null ? null : `'${devClientLink(scheme, port)}'`;
    const viewing = link === null ? [] : ['-a', 'android.intent.action.VIEW', '-d', link];
    const linked = link === null ? undefined : await this.#screenFor(serial, pkg, viewing);
    if (linked !== undefined) {
      await this.#adb(['-s', serial, 'shell', 'am', 'start', ...viewing, '-n', linked], 15_000);
      return;
    }
    const launcher = await this.#screenFor(serial, pkg, [
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
    ]);
    if (launcher === undefined) {
      throw new RpcError('device.no_build', 'The app has no screen to open');
    }
    await this.#adb(['-s', serial, 'shell', 'am', 'start', '-n', launcher], 15_000);
  }

  /**
   * Opens the project in Expo Go the way Expo's own tool does: the server's port reversed to the
   * device, Expo Go launched, then the project's link (Expo Go started by the link alone does not
   * open it). Expo Go is stopped first: a link it already shows only brings back what it held,
   * which may come from a server that is gone (an emulator's snapshot keeps a running app). The
   * project's bundle is built before the link goes (`warm.ts`): Expo Go gives up on a long build.
   */
  async openExpo(serial: string, port: number): Promise<'opened' | 'missing'> {
    if (!(await this.hasExpoGo(serial))) return 'missing';
    const warmAt = Date.now();
    this.#bundling.set(serial, warmAt);
    const warmed = await warmBundle(port).finally(() => this.#bundling.delete(serial));
    this.#options.log.info('android: bundle ready', { port, warmed, ms: Date.now() - warmAt });
    await this.#adb(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`], 10_000);
    await this.#adb(['-s', serial, 'shell', 'am', 'force-stop', 'host.exp.exponent'], 10_000);
    const launcher = await this.#screenFor(serial, 'host.exp.exponent', [
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
    ]);
    if (launcher !== undefined) {
      await this.#adb(['-s', serial, 'shell', 'am', 'start', '-W', '-n', launcher], 20_000);
    }
    await this.#adb(
      [
        '-s',
        serial,
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        `exp://127.0.0.1:${port}`,
      ],
      15_000,
    );
    return 'opened';
  }
}
