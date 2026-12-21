import {
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ANDROID_KEYS,
  type AndroidDevice,
  type AndroidFrame,
  type AndroidKeyName,
  type AndroidStarting,
  type AndroidStatus,
  type AndroidVideo,
  avcCodec,
  joinAnnexB,
  screenPoint,
  splitAnnexB,
} from '../../../../shared/android';
import { bridge } from '../../../lib/bridge';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useWindowVisibility } from '../../../lib/visibility';
import { Button } from '../../../ui/Button';
import type { IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { toast } from '../../../ui/Toast';
import { LookReason } from '../browser/Looking';
import { Loading } from '../parts/Waiting';
import { useAndroidBuild } from './build';
import type { WebSourceProps } from './DeviceTab';
import { SourceMenu, useRoom, Waits } from './parts';
import { DevicePointer } from './pointer';
import { useExpoServer } from './server';
import { readDeviceState } from './sources';
import { deviceStrings } from './strings';

/** Where the SDK is looked for, as the person would look (names and paths, never translated). */
const SDK_PLACES = String.raw`ANDROID_HOME, ANDROID_SDK_ROOT, %LOCALAPPDATA%\Android\Sdk, \Android\Sdk`;
/** Where a Java home for the build is looked for. */
const JAVA_PLACES = String.raw`JAVA_HOME, Android Studio\jbr, \Android\jdk, %ProgramFiles%\Java`;

/** How often the devices are looked at; closely while one starts. */
const STATUS_MS = 3000;
const STARTING_MS = 1000;
/** How often Expo Go is looked for while Expo installs it, and for how long. */
const EXPO_GO_MS = 3000;
const EXPO_GO_LIMIT_MS = 5 * 60_000;
/**
 * How long Open the app may take: the host builds the project's bundle first (`warm.ts`, at most
 * ten minutes), then opens it in the device.
 */
const OPEN_MS = 11 * 60_000;
/** After Expo Go arrives, how long Expo's own opening is left to happen first. */
const AFTER_INSTALL_MS = 8000;
/** The asked picture's size moves in these steps, so a small resize does not restart the stream. */
const ASK_STEP = 16;
/** The body around the screen, and the screen's corners, as parts of the screen's short side. */
const BEZEL = 0.035;
const CORNER = 0.06;
/** Keys of the computer's keyboard the device takes by name; other printable keys are typed. */
const NAMED_KEYS = new Set([
  'Enter',
  'Backspace',
  'Delete',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);

function useAndroid(active: boolean): readonly [AndroidStatus | undefined, () => void] {
  const [status, setStatus] = useState<AndroidStatus>();
  const [nudge, setNudge] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nudge` asks again at once
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer = 0;
    let lastError = '';
    const poll = async (): Promise<void> => {
      let wait = STATUS_MS;
      try {
        const next = await host.call('device.androidStatus', undefined);
        if (!live) return;
        setStatus((previous) =>
          previous !== undefined && JSON.stringify(previous) === JSON.stringify(next)
            ? previous
            : next,
        );
        if (next.starting.some((item) => item.phase !== 'failed')) wait = STARTING_MS;
      } catch (error) {
        if (!live) return;
        const said = String(error);
        if (said !== lastError) reportError('error', error);
        lastError = said;
      }
      timer = window.setTimeout(() => void poll(), wait);
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [active, nudge]);
  return [status, useCallback(() => setNudge((n) => n + 1), [])] as const;
}

/** The time now, once a second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * The Android source: the devices of this computer's Android SDK, one shown live, pressed and
 * typed into; the project opened in it the way Expo's own tool does it.
 */
export function AndroidSource({ tabId, raw, context, project, remember }: WebSourceProps) {
  const s = useStrings(deviceStrings);
  const state = readDeviceState(raw);
  const shown = useWindowVisibility() !== 'hidden';
  const [status, refresh] = useAndroid(shown);
  const server = useExpoServer({ tabId, state, context, project, remember, failed: s.startFailed });
  const ready = status?.running.filter((device) => device.state === 'device') ?? [];
  const device = ready.find((item) => item.serial === state.serial);
  const own = useAndroidBuild({
    tabId,
    state,
    context,
    project,
    serial: device?.serial ?? null,
    active: shown,
    remember,
    words: { buildFailed: s.buildFailed, notJava: s.notJava, openFailed: s.openFailed },
  });
  const ownInfo = own.info;
  const needsBuild = ownInfo !== undefined && ownInfo.reason !== null;
  const building = ownInfo?.building === true;
  // Open the app, while the project's bundle is built before the device asks for it.
  const [preparing, setPreparing] = useState<{ serial: string; since: number } | null>(null);
  const now = useNow(building || preparing !== null);
  const [installing, setInstalling] = useState<{
    serial: string;
    port: number;
    since: number;
  } | null>(null);

  // The emulator this tab started is shown as soon as Android is up in it.
  const want = state.want;
  useEffect(() => {
    if (want === null || status === undefined) return;
    const up = status.running.find((item) => item.name === want && item.state === 'device');
    if (up !== undefined) remember({ serial: up.serial, want: null });
    // A look from before the press does not know the start yet: only a failed start lets go.
    else if (status.starting.some((item) => item.name === want && item.phase === 'failed')) {
      remember({ want: null });
    }
  }, [want, status, remember]);

  // While Expo installs Expo Go, the tab says so; it stops saying it once Expo Go is there.
  useEffect(() => {
    if (installing === null) return;
    let live = true;
    let timer = 0;
    const look = (): void => {
      if (Date.now() - installing.since > EXPO_GO_LIMIT_MS) {
        setInstalling(null);
        return;
      }
      host
        .call('device.androidExpoGo', { serial: installing.serial })
        .then((there) => {
          if (!live) return;
          if (!there) {
            timer = window.setTimeout(look, EXPO_GO_MS);
            return;
          }
          setInstalling(null);
          // Expo opens the project by the computer's network address, which a device may not
          // reach (a firewall, another network): once Expo is done, it is opened once more
          // through the bridge, which always reaches it.
          const { serial, port } = installing;
          window.setTimeout(() => {
            void host
              .call('device.androidOpenExpo', { serial, port }, { timeoutMs: OPEN_MS })
              .catch(() => undefined);
          }, AFTER_INSTALL_MS);
        })
        .catch(() => {
          if (live) timer = window.setTimeout(look, EXPO_GO_MS);
        });
    };
    timer = window.setTimeout(look, EXPO_GO_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [installing]);

  const pickSdk = async () => {
    try {
      const path = await bridge.files.pickFolder();
      if (path === null) return;
      const sdk = await host.call('device.androidPickSdk', { path });
      if (sdk === null) toast({ text: s.notSdk, tone: 'error' });
      else refresh();
    } catch (error) {
      reportError('error', error);
    }
  };
  const startDevice = (name: string) => {
    remember({ want: name });
    host
      .call('device.androidStart', { name, tabId, threadId: context.threadId })
      .then(refresh)
      .catch((error: unknown) => {
        remember({ want: null });
        reportError('error', error);
        toast({ text: s.startFailedDevice, tone: 'error' });
      });
  };
  const stopDevice = (serial: string) => {
    remember({ serial: null });
    host
      .call('device.androidStop', { serial })
      .then(refresh)
      .catch((error: unknown) => {
        reportError('error', error);
        toast({ text: s.stopFailed, tone: 'error' });
      });
  };
  const port = server.status?.state === 'running' ? server.status.port : null;
  const openApp = async (serial: string) => {
    if (port === null || preparing !== null) return;
    setPreparing({ serial, since: Date.now() });
    try {
      const result = await host.call(
        'device.androidOpenExpo',
        { serial, port },
        { timeoutMs: OPEN_MS },
      );
      if (result === 'opened') return;
      // Expo Go is not there: Expo's own tool installs it when told to open the project on the
      // device, in the terminal it runs in. It picks the device itself, so only with this one up.
      const sessionId = state.sessionId;
      if (sessionId === null || ready.length !== 1) {
        toast({ text: s.expoGoMissing });
        return;
      }
      await host.call('terminal.write', { id: sessionId, data: 'a' });
      setInstalling({ serial, port, since: Date.now() });
    } catch (error) {
      reportError('error', error);
      toast({ text: s.openFailed, tone: 'error' });
    } finally {
      setPreparing(null);
    }
  };

  const notes: string[] = [];
  if (server.waiting || server.status?.state === 'starting') notes.push(s.starting);
  if (installing !== null && installing.serial === device?.serial) notes.push(s.installingExpoGo);
  if (preparing !== null && preparing.serial === device?.serial) {
    notes.push(s.preparingApp(clock(now - preparing.since)));
  }
  let words: readonly string[] = [];
  if (ownInfo !== undefined && needsBuild) {
    notes.push(s.ownBuild);
    if (building) notes.push(s.buildingApp(clock(now - (ownInfo.since ?? now))));
    else if (ownInfo.installed !== true && ownInfo.java === null) notes.push(s.noJava(JAVA_PLACES));
    else if (ownInfo.words.length > 0) {
      notes.push(s.buildStopped);
      words = ownInfo.words;
    }
  }
  // Only the controls that apply: a project in its own build opens that build, or builds it.
  let ownControl: ReactNode = null;
  if (device !== undefined && ownInfo !== undefined && needsBuild && !building && !own.waiting) {
    if (ownInfo.installed === true) {
      ownControl = port !== null && (
        <IconButton
          label={s.openBuild}
          icon="play"
          tooltipSide="top"
          onClick={() => void own.open(device.serial, port)}
        />
      );
    } else if (ownInfo.java === null) {
      ownControl = (
        <IconButton
          label={s.pickJava}
          icon="folder-open"
          tooltipSide="top"
          onClick={() => void own.pickJava()}
        />
      );
    } else {
      ownControl = (
        <IconButton label={s.buildApp} icon="hammer" tooltipSide="top" onClick={own.build} />
      );
    }
  }

  let body: ReactNode;
  if (status === undefined) body = <Loading label={s.android} />;
  else if (status.sdk === null) {
    body = (
      <Waits
        line={s.noSdk(SDK_PLACES)}
        words={[]}
        action={s.pickSdk}
        icon="folder-open"
        onPress={() => void pickSdk()}
      />
    );
  } else if (device !== undefined) {
    body = (
      <Screen
        key={device.serial}
        device={device}
        active={shown}
        notes={notes}
        words={words}
        dockTabId={tabId}
        threadId={context.threadId}
      />
    );
  } else {
    body = (
      <DeviceList status={status} onShow={(serial) => remember({ serial })} onStart={startDevice} />
    );
  }

  return (
    <div className="dv-root">
      <div className="dock-bar">
        <span className="dock-bar-title" title={project.root}>
          {project.name}
        </span>
        <SourceMenu source="android" remember={remember} />
        {device !== undefined && (
          <>
            <IconButton
              label={s.devices}
              icon="list"
              tooltipSide="top"
              onClick={() => remember({ serial: null })}
            />
            {needsBuild
              ? ownControl
              : port !== null &&
                preparing === null && (
                  <IconButton
                    label={s.openApp}
                    icon="play"
                    tooltipSide="top"
                    onClick={() => void openApp(device.serial)}
                  />
                )}
            {port === null && !server.waiting && server.status?.state === 'stopped' && (
              <IconButton
                label={s.startServer}
                icon="server"
                tooltipSide="top"
                onClick={server.start}
              />
            )}
            {device.startedHere && (
              <IconButton
                label={s.stopDevice}
                icon="circle-stop"
                tooltipSide="top"
                onClick={() => stopDevice(device.serial)}
              />
            )}
          </>
        )}
      </div>
      <LookReason threadId={context.threadId} />
      {body}
    </div>
  );
}

/** What is running, what is starting and the emulator devices that are stopped. */
function DeviceList({
  status,
  onShow,
  onStart,
}: {
  readonly status: AndroidStatus;
  readonly onShow: (serial: string) => void;
  readonly onStart: (name: string) => void;
}) {
  const s = useStrings(deviceStrings);
  const starting = status.starting.some((item) => item.phase !== 'failed');
  const now = useNow(starting);
  if (status.running.length === 0 && status.starting.length === 0 && status.stopped.length === 0) {
    return <Waits line={s.noDevices} words={[]} action={null} icon="play" onPress={null} />;
  }
  return (
    <ul className="dv-list" aria-label={s.devices}>
      {status.running.map((device) => (
        <li key={device.serial} className="dv-row">
          <span className="dv-row-name">{device.label}</span>
          <span className="dv-row-meta">
            {device.state === 'unauthorized'
              ? s.allowDebugging
              : device.state === 'offline'
                ? s.offline
                : device.kind === 'emulator'
                  ? s.emulator
                  : s.phone}
          </span>
          {device.state === 'device' && (
            <Button variant="outline" icon="smartphone" onClick={() => onShow(device.serial)}>
              {s.show}
            </Button>
          )}
        </li>
      ))}
      {status.starting.map((item) => (
        <StartingRow key={item.name} item={item} now={now} onStart={onStart} />
      ))}
      {status.stopped.map((item) => (
        <li key={item.name} className="dv-row">
          <span className="dv-row-name">{item.label}</span>
          <span className="dv-row-meta">{item.snapshot ? s.quickStart : s.coldStart}</span>
          <Button variant="outline" icon="play" onClick={() => onStart(item.name)}>
            {s.start}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function StartingRow({
  item,
  now,
  onStart,
}: {
  readonly item: AndroidStarting;
  readonly now: number;
  readonly onStart: (name: string) => void;
}) {
  const s = useStrings(deviceStrings);
  if (item.phase === 'failed') {
    return (
      <li className="dv-row dv-row-failed">
        <span className="dv-row-name">{item.label}</span>
        <span className="dv-row-meta">{s.startFailedDevice}</span>
        <Button variant="outline" icon="play" onClick={() => onStart(item.name)}>
          {s.start}
        </Button>
        {item.words.length > 0 && <pre className="dv-words">{item.words.join('\n')}</pre>}
      </li>
    );
  }
  return (
    <li className="dv-row" aria-busy>
      <span className="dv-row-name">{item.label}</span>
      <span className="dv-row-meta">
        {item.phase === 'launching' ? s.launching : s.booting} {clock(now - item.since)}
      </span>
    </li>
  );
}

const SIDE_KEYS: readonly { readonly key: AndroidKeyName; readonly icon: IconName }[] = [
  { key: 'back', icon: 'arrow-left' },
  { key: 'home', icon: 'circle' },
  { key: 'recents', icon: 'square' },
  { key: 'power', icon: 'power' },
  { key: 'volumeUp', icon: 'volume' },
  { key: 'volumeDown', icon: 'volume-1' },
];

interface Shown {
  readonly width: number;
  readonly height: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
}

/** The screen's picture, as the page draws it, and the screen it shows. */
function useScreenStream(
  serial: string,
  active: boolean,
  ask: { readonly width: number; readonly height: number } | null,
  canvas: { readonly current: HTMLCanvasElement | null },
): Shown | null {
  const [shown, setShown] = useState<Shown | null>(null);
  /** Counts the fresh recordings asked for after a broken stream. */
  const [again, setAgain] = useState(0);
  const askWidth = ask?.width ?? 0;
  const askHeight = ask?.height ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: again asks for a fresh recording
  useEffect(() => {
    if (!active || askWidth === 0 || askHeight === 0) return;
    let live = true;
    let frames = 0;
    const note = (next: Shown) => {
      frames += 1;
      const element = canvas.current;
      if (element !== null) element.dataset.frames = String(frames);
      setShown((previous) =>
        previous !== null &&
        previous.width === next.width &&
        previous.height === next.height &&
        previous.screenWidth === next.screenWidth &&
        previous.screenHeight === next.screenHeight
          ? previous
          : next,
      );
    };
    const ack = (seq: number) =>
      void host.call('device.androidAck', { serial, seq }).catch(() => undefined);

    const offFrame = host.on('device.androidFrame', (frame: AndroidFrame) => {
      if (!live || frame.serial !== serial) return;
      const element = canvas.current;
      try {
        if (
          element !== null &&
          frame.width > 0 &&
          frame.pixels.length === frame.width * frame.height * 4
        ) {
          if (element.width !== frame.width) element.width = frame.width;
          if (element.height !== frame.height) element.height = frame.height;
          const pixels = new Uint8ClampedArray(
            frame.pixels.buffer as ArrayBuffer,
            frame.pixels.byteOffset,
            frame.pixels.byteLength,
          );
          element
            .getContext('2d')
            ?.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
          note(frame);
        }
      } finally {
        // Always answered: the next picture waits for this answer.
        ack(frame.seq);
      }
    });

    // A phone's screen recording, decoded here: a decoder per recording, frames drawn as they come.
    let decoder: VideoDecoder | null = null;
    let codec: string | null = null;
    let before: Uint8Array[] = [];
    let stamp = 0;
    let screen = { width: 0, height: 0 };
    const draw = (frame: VideoFrame) => {
      const element = canvas.current;
      if (live && element !== null) {
        if (element.width !== frame.displayWidth) element.width = frame.displayWidth;
        if (element.height !== frame.displayHeight) element.height = frame.displayHeight;
        element.getContext('2d')?.drawImage(frame, 0, 0);
        // The screen's long side lies the way the picture's does.
        const wide = frame.displayWidth > frame.displayHeight;
        const long = Math.max(screen.width, screen.height);
        const short = Math.min(screen.width, screen.height);
        note({
          width: frame.displayWidth,
          height: frame.displayHeight,
          screenWidth: wide ? long : short,
          screenHeight: wide ? short : long,
        });
      }
      frame.close();
    };
    // A broken stream (a frame cut short, a decoder that fails) starts a fresh recording, which
    // begins with its parameters and a whole picture.
    const fresh = () => {
      if (!live) return;
      live = false;
      setAgain((n) => n + 1);
    };
    let keyed = false;
    const offVideo = host.on('device.androidVideo', (piece: AndroidVideo) => {
      if (!live || piece.serial !== serial) return;
      try {
        screen = { width: piece.screenWidth, height: piece.screenHeight };
        if (piece.reset) {
          if (decoder !== null && decoder.state !== 'closed') decoder.close();
          decoder = null;
          codec = null;
          before = [];
        }
        for (const unit of splitAnnexB(piece.data)) {
          const type = (unit[0] ?? 0) & 0x1f;
          if (type === 7) {
            const next = avcCodec(unit);
            if (
              next !== null &&
              (decoder === null || decoder.state === 'closed' || next !== codec)
            ) {
              if (decoder !== null && decoder.state !== 'closed') decoder.close();
              codec = next;
              keyed = false;
              decoder = new VideoDecoder({
                output: draw,
                error: (error) => {
                  reportError('error', error);
                  fresh();
                },
              });
              decoder.configure({ codec, optimizeForLatency: true });
            }
          }
          if (type !== 1 && type !== 5) {
            before.push(unit);
            continue;
          }
          // A decoder starts at a whole picture; the pieces before one are of no use to it.
          if (type === 5) keyed = true;
          if (decoder === null || decoder.state !== 'configured' || !keyed) {
            before = [];
            continue;
          }
          decoder.decode(
            new EncodedVideoChunk({
              type: type === 5 ? 'key' : 'delta',
              timestamp: stamp,
              data: joinAnnexB([...before, unit]),
            }),
          );
          stamp += 16_667;
          before = [];
        }
      } catch (error) {
        reportError('error', error);
        fresh();
      } finally {
        // Always answered: the next piece waits for this answer.
        ack(piece.seq);
      }
    });

    host
      .call('device.androidWatch', { serial, width: askWidth, height: askHeight })
      .catch((error: unknown) => reportError('error', error));
    return () => {
      live = false;
      offFrame();
      offVideo();
      if (decoder !== null && decoder.state !== 'closed') decoder.close();
      void host.call('device.androidUnwatch', { serial }).catch(() => undefined);
    };
  }, [serial, active, askWidth, askHeight, canvas, again]);
  return shown;
}

/**
 * A device's screen, live, in a plain body at the screen's true proportions (the device draws its
 * own bars), with its keys beside it. Pressed with the pointer, typed into from the keyboard.
 */
function Screen({
  device,
  active,
  notes,
  words,
  dockTabId,
  threadId,
}: {
  readonly device: AndroidDevice;
  readonly active: boolean;
  readonly notes: readonly string[];
  /** A tool's own words, as it wrote them, under the notes. */
  readonly words: readonly string[];
  /** The tab and its thread: the thread's agent's pointer is drawn over the screen. */
  readonly dockTabId: string;
  readonly threadId: string;
}) {
  const s = useStrings(deviceStrings);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const room = useRoom(stage);
  // The picture is asked for at the size it is shown at, in the display's pixels.
  const [ask, setAsk] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (room === null) return;
    const timer = window.setTimeout(() => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      const step = (value: number) =>
        Math.max(ASK_STEP, Math.floor((value * scale) / ASK_STEP) * ASK_STEP);
      const next = { width: step(room.width), height: step(room.height) };
      setAsk((previous) =>
        previous !== null && previous.width === next.width && previous.height === next.height
          ? previous
          : next,
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [room]);
  const shown = useScreenStream(device.serial, active, ask, canvas);

  // The screen fits the room with its body around it.
  let fit: { width: number; height: number; bezel: number; corner: number } | null = null;
  if (room !== null && shown !== null) {
    const ratio = shown.width / shown.height;
    const grow = 1 + 2 * BEZEL;
    let height = room.height / grow;
    let width = height * ratio;
    if (width * grow > room.width) {
      width = room.width / grow;
      height = width / ratio;
    }
    const short = Math.min(width, height);
    fit = {
      width: Math.round(width),
      height: Math.round(height),
      bezel: Math.round(short * BEZEL),
      corner: Math.round(short * CORNER),
    };
  }

  const send = (method: 'device.androidTouch' | 'device.androidKey', params: object) =>
    void host
      .call(method, { serial: device.serial, ...params } as never)
      .catch((error: unknown) => reportError('error', error));
  const pointAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * element.width;
    const y = ((event.clientY - rect.top) / rect.height) * element.height;
    return screenPoint(
      x,
      y,
      { width: element.width, height: element.height },
      { width: shown?.screenWidth ?? element.width, height: shown?.screenHeight ?? element.height },
    );
  };
  const down = useRef(false);
  const latest = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    down.current = true;
    send('device.androidTouch', { ...pointAt(event), phase: 'down' });
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!down.current) return;
    latest.current = pointAt(event);
    if (frame.current !== 0) return;
    // One move per drawn frame of the page: a drag is continuous without flooding the device.
    frame.current = window.requestAnimationFrame(() => {
      frame.current = 0;
      const point = latest.current;
      latest.current = null;
      if (point !== null && down.current) send('device.androidTouch', { ...point, phase: 'move' });
    });
  };
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!down.current) return;
    down.current = false;
    window.cancelAnimationFrame(frame.current);
    frame.current = 0;
    latest.current = null;
    send('device.androidTouch', { ...pointAt(event), phase: 'up' });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (NAMED_KEYS.has(event.key)) {
      event.preventDefault();
      send('device.androidKey', { key: event.key });
    } else if ([...event.key].length === 1) {
      event.preventDefault();
      send('device.androidKey', { text: event.key });
    }
  };
  const onPaste = (event: ClipboardEvent<HTMLCanvasElement>) => {
    const text = event.clipboardData.getData('text/plain');
    if (text === '') return;
    event.preventDefault();
    send('device.androidKey', { text });
  };

  return (
    <div className="dv-device">
      <div ref={stage} className="dv-stage dv-android">
        <div
          className="dv-body"
          style={
            fit === null
              ? { visibility: 'hidden' }
              : { padding: fit.bezel, borderRadius: fit.corner + fit.bezel }
          }
        >
          <div className="dv-glass">
            <canvas
              ref={canvas}
              className="dv-live"
              tabIndex={0}
              aria-label={device.label}
              style={
                fit === null
                  ? undefined
                  : { width: fit.width, height: fit.height, borderRadius: fit.corner }
              }
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onContextMenu={(event) => event.preventDefault()}
            />
            {fit !== null && (
              <DevicePointer
                dockTabId={dockTabId}
                threadId={threadId}
                width={fit.width}
                height={fit.height}
              />
            )}
          </div>
        </div>
        {fit === null && <p className="dv-note dv-connecting">{s.loadingScreen}</p>}
      </div>
      <div className="dv-keys" role="toolbar" aria-label={device.label} aria-orientation="vertical">
        {SIDE_KEYS.map(({ key, icon }) => (
          <IconButton
            key={key}
            label={s[key]}
            icon={icon}
            tooltipSide="left"
            onClick={() => send('device.androidKey', { key: ANDROID_KEYS[key] })}
          />
        ))}
        {device.startedHere && (
          <IconButton
            label={s.rotate}
            icon="rotate-ccw"
            tooltipSide="left"
            onClick={() =>
              void host
                .call('device.androidRotate', { serial: device.serial })
                .catch((error: unknown) => reportError('error', error))
            }
          />
        )}
      </div>
      {notes.length > 0 && (
        <div className="dv-notes">
          {notes.map((note) => (
            <p key={note} className="dv-note">
              {note}
            </p>
          ))}
          {words.length > 0 && <pre className="dv-words">{words.join('\n')}</pre>}
        </div>
      )}
    </div>
  );
}
