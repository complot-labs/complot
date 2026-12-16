import './voice.css';
import { useEffect, useState } from 'react';
import type { VoiceShortcutStatus } from '../../../shared/bridge';
import {
  DICTATION_MODES,
  type DictationMode,
  GPU_MODES,
  type GpuMode,
  KEEP_LOADED,
  type KeepLoaded,
  MIC_READY,
  type MicReady,
  MOUSE_BUTTONS,
  type MouseButton,
  VOICE_MODEL,
  type VoiceState,
} from '../../../shared/voice';
import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { useWindowVisibility } from '../../lib/visibility';
import { shortcuts } from '../../registries/shortcuts';
import {
  Button,
  Icon,
  Keycap,
  Meter,
  Segmented,
  Select,
  SettingsCard,
  SettingsRow,
  Switch,
  Tooltip,
} from '../../ui';
import { KeyRecorder } from '../settings/KeyRecorder';
import { entriesOf } from '../settings/pages/shortcuts-model';
import { CaptureFailure, listMicrophones, Microphone, resolveMicrophone } from './capture';
import { dictation } from './dictation';
import { globalKeysProblem } from './global-keys';
import { speech } from './speech';
import { voiceStrings } from './strings';
import { useVoiceState } from './voice-state';

/**
 * Every voice setting, in one self-contained component: what triggers
 * dictation, the microphone, and how the engine runs. There is no model to
 * choose: dictation uses one, fetched the first time it is needed. One icon and a short label per row; the explanations
 * are in tooltips.
 */
export function VoiceSettings() {
  const s = useStrings(voiceStrings);
  const state = useVoiceState();
  return (
    <div className="flex flex-col gap-16">
      <SettingsCard>
        <SettingsRow label={s.dictation}>{(id) => <DictationSwitch labelId={id} />}</SettingsRow>
        <SettingsRow label={s.shortcut}>{(id) => <ShortcutControl labelId={id} />}</SettingsRow>
        <SettingsRow label={s.mouseButton}>
          {(id) => <MouseButtonControl labelId={id} />}
        </SettingsRow>
        <SettingsRow label={s.globalShortcut}>
          {(id) => <GlobalShortcutControl labelId={id} />}
        </SettingsRow>
      </SettingsCard>
      <SettingsCard label={s.microphone}>
        <SettingsRow label={s.device}>{(id) => <MicrophoneControl labelId={id} />}</SettingsRow>
        <SettingsRow label={s.test}>{(id) => <MicTest labelId={id} />}</SettingsRow>
        <SettingsRow label={s.micReady}>{(id) => <MicReadyControl labelId={id} />}</SettingsRow>
        <SettingsRow label={s.echoCancellation}>{(id) => <EchoControl labelId={id} />}</SettingsRow>
      </SettingsCard>
      <SettingsCard>
        <SettingsRow label={s.keepLoaded}>{(id) => <KeepLoadedControl labelId={id} />}</SettingsRow>
        <SettingsRow label={s.gpu}>{(id) => <GpuControl labelId={id} state={state} />}</SettingsRow>
      </SettingsCard>
    </div>
  );
}

interface RowProps {
  readonly labelId: string;
}

// ---------------------------------------------------------------- dictation

export function DictationSwitch({ labelId }: RowProps) {
  const enabled = useSetting('voice.enabled');
  return (
    <Switch
      checked={enabled}
      labelledBy={labelId}
      onCheckedChange={(next) => void setSetting('voice.enabled', next)}
    />
  );
}

export function ShortcutControl(_: RowProps) {
  const s = useStrings(voiceStrings);
  const mode = useSetting('voice.mode');
  const labels: Record<DictationMode, string> = {
    auto: s.modeAuto,
    hold: s.modeHold,
    toggle: s.modeToggle,
  };
  return (
    <div className="flex items-center gap-8">
      <Keycap shortcut="voice.dictate" />
      <Tooltip label={s.modeHint}>
        <span>
          <Segmented
            label={s.mode}
            value={mode}
            onValueChange={(next) => void setSetting('voice.mode', next)}
            options={DICTATION_MODES.map((value) => ({ value, label: labels[value] }))}
          />
        </span>
      </Tooltip>
    </div>
  );
}

export function MouseButtonControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const value = useSetting('voice.mouseButton');
  const labels: Record<MouseButton, string> = {
    none: s.mouseNone,
    mouse4: s.mouse4,
    mouse5: s.mouse5,
    middle: s.mouseMiddle,
  };
  return (
    <span className="flex items-center gap-8">
      <Tooltip label={s.mouseHint}>
        <span className="inline-grid text-ink-2" role="img" aria-label={s.mouseHint}>
          <Icon name="info" size={14} />
        </span>
      </Tooltip>
      <Select
        labelledBy={labelId}
        value={value}
        onValueChange={(next) => void setSetting('voice.mouseButton', next)}
        options={MOUSE_BUTTONS.map((choice) => ({ value: choice, label: labels[choice] }))}
      />
    </span>
  );
}

export function GlobalShortcutControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const wanted = useSetting('voice.globalShortcut');
  const [status, setStatus] = useState<VoiceShortcutStatus>('off');
  useEffect(() => {
    const off = bridge.voice.onShortcut(setStatus);
    bridge.voice.queryShortcut();
    return off;
  }, []);
  const keys = useSetting('voice.globalKeys');
  const overrides = useSetting('shortcuts.bindings');
  const language = useLanguage();
  const [problem, setProblem] = useState<string | null>(null);

  // Keys are taken here only when they can work outside Complot; otherwise the reason stays
  // on screen and the recorder keeps listening.
  const onChord = (binding: string): boolean => {
    const why = globalKeysProblem(binding, entriesOf(shortcuts, overrides));
    if (why === null) {
      void setSetting('voice.globalKeys', binding);
      return true;
    }
    setProblem(
      why.kind === 'needsModifier'
        ? s.globalKeysNeedModifier
        : why.kind === 'own'
          ? s.globalKeysOwn(binding, why.entry.label(language))
          : s.globalKeysUnsupported(binding),
    );
    return false;
  };

  return (
    <span className="flex items-center gap-8">
      {problem !== null ? (
        <span className="text-meta text-warn" role="alert">
          {problem}
        </span>
      ) : (
        wanted &&
        status === 'taken' && (
          // Registered says nothing: the keys are the status.
          <Tooltip label={s.globalShortcutTakenHint}>
            <span className="whitespace-nowrap text-meta text-warn" role="status">
              {s.globalShortcutTaken}
            </span>
          </Tooltip>
        )
      )}
      <KeyRecorder
        binding={keys}
        label={s.globalKeysRecord}
        tip={s.globalShortcutHint(keys)}
        onChord={onChord}
        onRecording={(now) => {
          if (!now) setProblem(null);
        }}
      />
      <Switch
        checked={wanted}
        labelledBy={labelId}
        onCheckedChange={(next) => void setSetting('voice.globalShortcut', next)}
      />
    </span>
  );
}

// --------------------------------------------------------------- microphone

const DEFAULT_DEVICE = 'default';

export function MicrophoneControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const remembered = useSetting('voice.microphone');
  const echo = useSetting('voice.echoCancellation');
  const visible = useWindowVisibility() === 'visible';
  const [devices, setDevices] = useState<Array<{ id: string; label: string }>>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    let live = true;
    const load = (): void => {
      void listMicrophones()
        .then((list) => {
          if (live) setDevices(list.filter((device) => device.id !== DEFAULT_DEVICE));
        })
        .catch(() => undefined);
      void resolveMicrophone(remembered).then((id) => {
        if (live) setCurrent(id);
      });
    };
    load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => {
      live = false;
      navigator.mediaDevices.removeEventListener('devicechange', load);
    };
  }, [remembered]);

  // A live meter while this row is on screen.
  useEffect(() => {
    if (!visible) return;
    let mic: Microphone | null = null;
    let closed = false;
    let frames = 0;
    void Microphone.open({
      deviceId: current,
      echoCancellation: echo,
      onFrame: (frame) => {
        if (++frames % 2 === 0) setLevel(frame.rms);
      },
      onEnded: () => setLevel(0),
    })
      .then((opened) => {
        if (closed) opened.close();
        else mic = opened;
      })
      .catch(() => setLevel(0));
    return () => {
      closed = true;
      mic?.close();
      setLevel(0);
    };
  }, [current, echo, visible]);

  const options = [
    { value: DEFAULT_DEVICE, label: s.defaultMicrophone },
    ...devices.map((device) => ({ value: device.id, label: device.label || device.id })),
  ];
  return (
    <span className="voice-mic">
      {/* The level with the microphone's glyph before it: a bare line read as a stray rule. */}
      <span className="voice-mic-level">
        <Icon name="mic" size={14} />
        <Meter
          value={Math.min(100, Math.round(Math.sqrt(level * 4) * 100))}
          label={s.level}
          tone={level > 0.5 ? 'warn' : 'neutral'}
        />
      </span>
      <Select
        labelledBy={labelId}
        value={current ?? DEFAULT_DEVICE}
        onValueChange={(id) => {
          const device = devices.find((candidate) => candidate.id === id);
          void setSetting(
            'voice.microphone',
            id === DEFAULT_DEVICE || device === undefined
              ? null
              : { id: device.id, label: device.label },
          );
        }}
        options={options}
      />
    </span>
  );
}

const TEST_SECONDS = 5;
let nextTest = 1;

type TestState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'recording' }
  | { readonly kind: 'playing' }
  | { readonly kind: 'heard'; readonly text: string };

/** Five seconds: recorded, played back, and what the model heard. Nothing is saved. */
export function MicTest({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const { phase } = useStore(dictation.store);
  const remembered = useSetting('voice.microphone');
  const echo = useSetting('voice.echoCancellation');
  // What the model heard, once it is here: the test never fetches it.
  const ready = useVoiceState()?.model.install.kind === 'installed';
  const language = useSetting('general.language');
  const keepLoaded = useSetting('voice.keepLoaded');
  const [test, setTest] = useState<TestState>({ kind: 'idle' });
  const [heard, setHeard] = useState<string | null>(null);
  // Why the test could not start, said in the row: Settings is a dialog, and a toast never draws over one.
  const [refused, setRefused] = useState<{ text: string; blocked: boolean } | null>(null);
  const busy = test.kind === 'recording' || test.kind === 'playing';

  const run = async (): Promise<void> => {
    setHeard(null);
    setRefused(null);
    setTest({ kind: 'recording' });
    const chunks: Int16Array[] = [];
    let mic: Microphone;
    try {
      mic = await Microphone.open({
        deviceId: await resolveMicrophone(remembered),
        echoCancellation: echo,
        onFrame: (frame) => chunks.push(frame.pcm),
        onEnded: () => undefined,
      });
    } catch (error) {
      setTest({ kind: 'idle' });
      const blocked = error instanceof CaptureFailure && error.code === 'mic_blocked';
      setRefused({ text: blocked ? s.micBlocked : s.noMicrophone, blocked });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, TEST_SECONDS * 1000));
    mic.close();

    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const samples = new Int16Array(total);
    let at = 0;
    for (const chunk of chunks) {
      samples.set(chunk, at);
      at += chunk.length;
    }
    const transcript = ready ? transcribeTest(samples) : Promise.resolve(null);
    setTest({ kind: 'playing' });
    await playBack(samples);
    const text = await transcript;
    setTest({ kind: 'idle' });
    setHeard(text === null ? null : text);
  };

  const transcribeTest = async (samples: Int16Array): Promise<string | null> => {
    const take = `test${nextTest++}`;
    try {
      await speech.connect();
    } catch {
      return null;
    }
    const result = new Promise<string | null>((resolve) => {
      const off = speech.on((event) => {
        if ((event.type === 'final' || event.type === 'failed') && event.take === take) {
          off();
          resolve(event.type === 'final' ? event.text : null);
        }
        if (event.type === 'down') {
          off();
          resolve(null);
        }
      });
    });
    speech.send({
      type: 'start',
      take,
      engine: { kind: 'local', modelId: VOICE_MODEL },
      languages: [language],
      keepLoaded,
    });
    for (let i = 0; i < samples.length; i += 16_000) {
      const piece = samples.slice(i, i + 16_000);
      speech.send({ type: 'audio', take, pcm: piece.buffer });
    }
    speech.send({ type: 'stop', take });
    return result;
  };

  const status =
    test.kind === 'recording'
      ? s.testing
      : test.kind === 'playing'
        ? s.testPlaying
        : heard === null
          ? null
          : heard === ''
            ? s.testHeardNothing
            : s.testHeard(heard);
  return (
    <span className="flex min-w-0 items-center gap-8">
      {refused !== null && (
        <span className="settings-error" role="alert">
          <span>{refused.text}</span>
          {refused.blocked && (
            <Button size={24} variant="outline" onClick={() => bridge.voice.open('privacy')}>
              {s.openPrivacy}
            </Button>
          )}
        </span>
      )}
      {status !== null && (
        <span className="min-w-0 truncate text-meta text-ink-2" role="status" title={status}>
          {status}
        </span>
      )}
      <Tooltip label={s.testHint}>
        <Button
          size={28}
          variant="outline"
          icon={test.kind === 'recording' ? 'mic' : 'play'}
          aria-labelledby={labelId}
          loading={busy}
          disabled={phase !== 'idle'}
          onClick={() => void run()}
        >
          {s.testStart}
        </Button>
      </Tooltip>
    </span>
  );
}

async function playBack(samples: Int16Array): Promise<void> {
  if (samples.length === 0) return;
  const context = new AudioContext({ sampleRate: 16_000 });
  const buffer = context.createBuffer(1, samples.length, 16_000);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) channel[i] = (samples[i] ?? 0) / 32768;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  await new Promise<void>((resolve) => {
    source.onended = () => resolve();
    source.start();
  });
  await context.close();
}

export function MicReadyControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const value = useSetting('voice.micReady');
  const labels: Record<MicReady, string> = {
    focused: s.micReadyFocused,
    always: s.micReadyAlways,
    dictating: s.micReadyDictating,
  };
  return (
    <Tooltip label={s.micReadyHint}>
      <span>
        <Select
          labelledBy={labelId}
          value={value}
          onValueChange={(next) => void setSetting('voice.micReady', next)}
          options={MIC_READY.map((choice) => ({ value: choice, label: labels[choice] }))}
        />
      </span>
    </Tooltip>
  );
}

export function EchoControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const value = useSetting('voice.echoCancellation');
  return (
    <Tooltip label={s.echoHint}>
      <span className="flex">
        <Switch
          checked={value}
          labelledBy={labelId}
          onCheckedChange={(next) => void setSetting('voice.echoCancellation', next)}
        />
      </span>
    </Tooltip>
  );
}

/** A short sound when the microphone starts listening and another when it stops. */
export function SoundsControl({ labelId }: RowProps) {
  const value = useSetting('voice.sounds');
  return (
    <span className="flex">
      <Switch
        checked={value}
        labelledBy={labelId}
        onCheckedChange={(next) => void setSetting('voice.sounds', next)}
      />
    </span>
  );
}

// ------------------------------------------------------------------- engine

export function KeepLoadedControl({ labelId }: RowProps) {
  const s = useStrings(voiceStrings);
  const value = useSetting('voice.keepLoaded');
  const labels: Record<KeepLoaded, string> = {
    '5': s.keep5,
    '15': s.keep15,
    '60': s.keep60,
    always: s.keepAlways,
    never: s.keepNever,
  };
  return (
    <Tooltip label={s.keepHint}>
      <span>
        <Select
          labelledBy={labelId}
          value={value}
          onValueChange={(next) => void setSetting('voice.keepLoaded', next)}
          options={KEEP_LOADED.map((choice) => ({ value: choice, label: labels[choice] }))}
        />
      </span>
    </Tooltip>
  );
}

export function GpuControl({ labelId, state }: RowProps & { readonly state: VoiceState | null }) {
  const s = useStrings(voiceStrings);
  const value = useSetting('voice.gpu');
  const labels: Record<GpuMode, string> = { auto: s.gpuAuto, off: s.gpuOff };
  const failure = state?.gpuFailure ?? null;
  const engine = state?.engine ?? null;
  return (
    <span className="flex min-w-0 items-center gap-8">
      {value === 'auto' && failure !== null ? (
        <>
          <Tooltip label={s.gpuFailed(failure.reason)}>
            <span
              className="inline-grid text-warn"
              role="img"
              aria-label={s.gpuFailed(failure.reason)}
            >
              <Icon name="triangle-alert" size={14} />
            </span>
          </Tooltip>
          <Button size={28} onClick={() => void host.call('voice.retryGpu')}>
            {s.gpuRetry}
          </Button>
        </>
      ) : (
        engine !== null && (
          <span className="truncate text-ui text-ink-2" title={engine.device}>
            {s.gpuOn(engine.device)}
          </span>
        )
      )}
      <Select
        labelledBy={labelId}
        value={value}
        onValueChange={(next) => void setSetting('voice.gpu', next)}
        options={GPU_MODES.map((choice) => ({ value: choice, label: labels[choice] }))}
      />
    </span>
  );
}
