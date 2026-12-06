import './voice.css';
import { useEffect, useId, useRef, useState } from 'react';
import type { VoiceShortcutStatus } from '../../../shared/bridge';
import type { Language } from '../../../shared/i18n';
import {
  type Accuracy,
  type CloudModelView,
  DICTATION_MODES,
  type DictationMode,
  GPU_MODES,
  type GpuMode,
  isCloudModel,
  isLocalModel,
  KEEP_LOADED,
  type KeepLoaded,
  type LanguageRate,
  type LocalModelView,
  MIC_READY,
  type MicReady,
  MOUSE_BUTTONS,
  type MouseButton,
  type Speed,
  type TakeEngine,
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
  Badge,
  Button,
  Chip,
  Icon,
  IconButton,
  Input,
  Keycap,
  Menu,
  MenuItem,
  Meter,
  Popover,
  ProgressRing,
  Segmented,
  Select,
  SettingsCard,
  SettingsRow,
  Spinner,
  Switch,
  Tooltip,
} from '../../ui';
import { KeyRecorder } from '../settings/KeyRecorder';
import { entriesOf } from '../settings/pages/shortcuts-model';
import { CaptureFailure, listMicrophones, Microphone, resolveMicrophone } from './capture';
import { dictation } from './dictation';
import { formatFigure, formatSize, languageName } from './format';
import { globalKeysProblem } from './global-keys';
import { speech } from './speech';
import { voiceStrings } from './strings';
import { useVoiceState } from './voice-state';

type Strings = (typeof voiceStrings)['en'];

/**
 * Every voice setting, in one self-contained component: what triggers
 * dictation, the microphone, the languages the person speaks, the model, and
 * how the engine runs. One icon and a short label per row; the explanations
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
        <SettingsRow label={s.languages}>{() => <LanguagesControl state={state} />}</SettingsRow>
      </SettingsCard>
      <SettingsCard label={s.models}>
        <ModelList state={state} />
      </SettingsCard>
      <SettingsCard>
        <SettingsRow label={s.keepLoaded}>{(id) => <KeepLoadedControl labelId={id} />}</SettingsRow>
        <SettingsRow label={s.gpu}>{(id) => <GpuControl labelId={id} state={state} />}</SettingsRow>
        <SettingsRow label={s.modelsFolder}>
          {() => <ModelsFolderControl state={state} />}
        </SettingsRow>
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
      <Meter
        value={Math.min(100, Math.round(Math.sqrt(level * 4) * 100))}
        label={s.level}
        tone={level > 0.5 ? 'warn' : 'neutral'}
      />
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
  const model = useSetting('voice.model');
  const languages = useSetting('voice.languages');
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
    const transcript = model === '' ? Promise.resolve(null) : transcribeTest(samples);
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
    const engine: TakeEngine | null = isLocalModel(model)
      ? { kind: 'local', modelId: model }
      : isCloudModel(model)
        ? { kind: 'cloud', modelId: model }
        : null;
    if (engine === null) return null;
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
    speech.send({ type: 'start', take, engine, languages, keepLoaded });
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

// ---------------------------------------------------------------- languages

export function LanguagesControl({ state }: { readonly state: VoiceState | null }) {
  const s = useStrings(voiceStrings);
  const ui = useLanguage();
  const chosen = useSetting('voice.languages');
  const available = (state?.languages ?? [])
    .filter((code) => !chosen.includes(code))
    .map((code) => ({ code, name: languageName(code, ui) }))
    .sort((a, b) => a.name.localeCompare(b.name, ui));
  return (
    <div className="voice-languages">
      {chosen.length === 0 && <span className="text-ui text-ink-2">{s.noLanguages}</span>}
      {chosen.map((code, index) => {
        const chip = (
          <Chip
            key={code}
            icon={index === 0 ? 'star' : undefined}
            onRemove={() =>
              void setSetting(
                'voice.languages',
                chosen.filter((other) => other !== code),
              )
            }
          >
            {languageName(code, ui)}
          </Chip>
        );
        return index === 0 ? (
          <Tooltip key={code} label={s.mainLanguage}>
            <span>{chip}</span>
          </Tooltip>
        ) : (
          chip
        );
      })}
      <Menu
        filter
        filterLabel={s.filterLanguages}
        align="end"
        trigger={<IconButton label={s.addLanguage} icon="plus" size={28} />}
      >
        {available.map(({ code, name }) => (
          <MenuItem
            key={code}
            onSelect={() => void setSetting('voice.languages', [...chosen, code])}
          >
            {name}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

// ------------------------------------------------------------------- models

type Tab = 'local' | 'cloud';

export function ModelList({ state }: { readonly state: VoiceState | null }) {
  const s = useStrings(voiceStrings);
  const model = useSetting('voice.model');
  const [tab, setTab] = useState<Tab>(isCloudModel(model) ? 'cloud' : 'local');
  const id = useId();
  const shown: readonly { readonly accuracy: Accuracy }[] =
    state === null ? [] : tab === 'local' ? state.local : state.cloud;
  // No language chosen: no row can say how well it hears. The reason is said here, once.
  const unrated = shown.some((view) => view.accuracy.kind === 'no-languages');
  return (
    <div className="flex flex-col">
      {/* The switch starts on the column the rows' names start on. */}
      <div className="flex items-center gap-12 py-8 pr-12 pl-16">
        <Segmented
          label={s.models}
          semantics="tabs"
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'local', label: s.onThisPc, id: `${id}-local` },
            { value: 'cloud', label: s.cloud, id: `${id}-cloud` },
          ]}
        />
        {unrated && (
          <span className="min-w-0 flex-1 text-end text-ui text-ink-2">{s.pickLanguages}</span>
        )}
      </div>
      <div className="voice-models hairline-t" role="tabpanel" aria-labelledby={`${id}-${tab}`}>
        {state === null ? (
          <div className="flex justify-center p-16">
            <Spinner />
          </div>
        ) : tab === 'local' ? (
          state.local.map((view) => <LocalModelRow key={view.id} view={view} state={state} />)
        ) : (
          state.cloud.map((view) => <CloudModelRow key={view.id} view={view} state={state} />)
        )}
      </div>
    </div>
  );
}

function accuracyWord(
  accuracy: Exclude<Accuracy, { kind: 'no-languages' }>,
  ui: Language,
  s: Strings,
): string {
  switch (accuracy.kind) {
    case 'unheard':
      return s.doesntHear(languageName(accuracy.language, ui));
    case 'unmeasured':
      return s.notMeasured;
    case 'rated': {
      const words = {
        excellent: s.excellent,
        'very-good': s.veryGood,
        good: s.good,
        fair: s.fair,
        poor: s.poor,
      } as const;
      return words[accuracy.tier];
    }
  }
}

function AccuracyLabel({
  accuracy,
  rates,
  testSet,
  fromLocal,
}: {
  readonly accuracy: Accuracy;
  readonly rates: readonly LanguageRate[];
  readonly testSet: string;
  readonly fromLocal: boolean;
}) {
  const s = useStrings(voiceStrings);
  const ui = useLanguage();
  // With no language chosen the row says nothing here: the head of the list gives the reason.
  if (accuracy.kind === 'no-languages') return null;
  const word = accuracyWord(accuracy, ui, s);
  const lines = rates.map((rate) =>
    rate.percent === null
      ? s.noFigure(languageName(rate.language, ui))
      : s.wordsWrong(languageName(rate.language, ui), formatFigure(rate.percent)),
  );
  const tone =
    accuracy.kind === 'rated'
      ? 'text-ink-2'
      : accuracy.kind === 'unheard'
        ? 'text-ink-4'
        : 'text-ink-2';
  return (
    <Tooltip
      label={
        <span className="flex flex-col">
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
          <span className="text-ink-2">
            {fromLocal ? s.accuracyFromLocal(testSet) : s.accuracySource(testSet)}
          </span>
        </span>
      }
    >
      <span className={`voice-fact-accuracy ${tone}`}>
        {word}
        {lines.length > 0 && <span className="sr-only">{`: ${lines.join('; ')}`}</span>}
      </span>
    </Tooltip>
  );
}

function SpeedLabel({
  speed,
  referenceCpu,
}: {
  readonly speed: Speed;
  readonly referenceCpu: string;
}) {
  const s = useStrings(voiceStrings);
  const seconds = formatFigure(speed.secondsPer30);
  const device = speed.backend === 'gpu' ? s.graphics : s.processor;
  const label =
    speed.source === 'this-pc'
      ? s.speedHere(seconds, device)
      : s.speedReference(seconds, referenceCpu);
  return (
    <Tooltip label={label}>
      <span className="voice-speed" role="img" aria-label={`${s.speed}: ${label}`}>
        {[1, 2, 3, 4].map((bar) => (
          <span key={bar} data-on={bar <= speed.bars ? '' : undefined} />
        ))}
      </span>
    </Tooltip>
  );
}

/** How many languages a model hears; nothing when its maker does not say. */
function languagesText(
  languages: readonly string[] | null,
  ui: Language,
  s: Strings,
): string | null {
  if (languages === null) return null;
  const [only] = languages;
  return languages.length === 1 && only !== undefined
    ? languageName(only, ui)
    : s.languageCount(languages.length);
}

function LanguagesFact({ languages }: { readonly languages: readonly string[] | null }) {
  const s = useStrings(voiceStrings);
  const ui = useLanguage();
  const text = languagesText(languages, ui, s);
  return text === null ? null : (
    <span className="voice-fact-languages voice-model-optional">{text}</span>
  );
}

function LocalModelRow({
  view,
  state,
}: {
  readonly view: LocalModelView;
  readonly state: VoiceState;
}) {
  const s = useStrings(voiceStrings);
  return (
    <div className="voice-model">
      <div className="voice-model-name">
        <span className="truncate text-ui text-ink">{view.name}</span>
        {view.recommended && <Badge tone="accent">{s.recommended}</Badge>}
        {view.streams && (
          <Tooltip label={s.streams}>
            <span className="inline-grid text-ink-2" role="img" aria-label={s.streams}>
              <Icon name="audio-lines" size={14} />
            </span>
          </Tooltip>
        )}
      </div>
      <div className="voice-model-facts">
        <AccuracyLabel
          accuracy={view.accuracy}
          rates={view.rates}
          testSet={state.benchmark.testSet}
          fromLocal={false}
        />
        <SpeedLabel speed={view.speed} referenceCpu={state.benchmark.referenceCpu} />
        <LanguagesFact languages={view.languages} />
        <span className="voice-fact-size voice-model-optional">{formatSize(view.bytes)}</span>
      </div>
      <div className="voice-model-action">
        <LocalAction view={view} />
      </div>
    </div>
  );
}

function downloadError(code: string, s: Strings): string {
  switch (code) {
    case 'disk_full':
      return s.diskFull;
    case 'hash_mismatch':
      return s.hashMismatch;
    case 'server_busy':
      return s.serverBusy;
    case 'network':
      return s.networkFailed;
    default:
      return s.downloadFailed;
  }
}

function LocalAction({ view }: { readonly view: LocalModelView }) {
  const s = useStrings(voiceStrings);
  const { install } = view;
  const download = (): void => void host.call('voice.download', { modelId: view.id });
  switch (install.kind) {
    case 'absent':
      return (
        <Button size={28} variant="outline" icon="download" onClick={download}>
          {s.download}
        </Button>
      );
    case 'failed':
      return (
        <>
          <Tooltip label={install.message}>
            <span className="truncate text-meta text-bad">{downloadError(install.code, s)}</span>
          </Tooltip>
          <IconButton label={s.download} icon="refresh" size={28} onClick={download} />
        </>
      );
    case 'downloading': {
      const value = install.total > 0 ? Math.round((install.received / install.total) * 100) : 0;
      return (
        <>
          {install.waitSeconds !== null ? (
            <span className="text-ui text-ink-2">{s.waiting(install.waitSeconds)}</span>
          ) : (
            <ProgressRing
              value={value}
              label={s.download}
              detail={`${formatSize(install.received)} / ${formatSize(install.total)} · ${value} %`}
              tooltipSide="top"
            />
          )}
          <IconButton
            label={s.cancelDownload}
            icon="x"
            size={28}
            onClick={() => void host.call('voice.cancelDownload', { modelId: view.id })}
          />
        </>
      );
    }
    case 'verifying':
      return (
        <span className="flex items-center gap-6 text-ui text-ink-2">
          <Spinner size={14} />
          {s.verifying}
        </span>
      );
    case 'installed':
      return (
        <>
          <IconButton
            label={s.deleteModel}
            icon="trash"
            size={28}
            className="voice-model-delete"
            // The row going back to "Download" is the confirmation.
            onClick={() => void host.call('voice.remove', { modelId: view.id })}
          />
          {view.selected ? (
            <Badge tone="ok" icon="check">
              {s.inUse}
            </Badge>
          ) : (
            <Button size={28} onClick={() => void setSetting('voice.model', view.id)}>
              {s.use}
            </Button>
          )}
        </>
      );
  }
}

function CloudModelRow({
  view,
  state,
}: {
  readonly view: CloudModelView;
  readonly state: VoiceState;
}) {
  const s = useStrings(voiceStrings);
  return (
    <div className="voice-model">
      <div className="voice-model-name">
        <span className="truncate text-ui text-ink">{view.name}</span>
        <span className="text-ui text-ink-2">{PROVIDER_NAMES[view.provider] ?? view.provider}</span>
      </div>
      <div className="voice-model-facts">
        <AccuracyLabel
          accuracy={view.accuracy}
          rates={view.rates}
          testSet={state.benchmark.testSet}
          fromLocal={view.figuresFromLocalRun}
        />
        <LanguagesFact languages={view.languages} />
      </div>
      <div className="voice-model-action">
        <KeyButton view={view} />
        {view.hasKey &&
          (view.selected ? (
            <Badge tone="ok" icon="check">
              {s.inUse}
            </Badge>
          ) : (
            <Button size={28} onClick={() => void setSetting('voice.model', view.id)}>
              {s.use}
            </Button>
          ))}
      </div>
    </div>
  );
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = { groq: 'Groq', openai: 'OpenAI' };

/** Adds, replaces or removes the person's key; it goes straight to the OS-protected store. */
function KeyButton({ view }: { readonly view: CloudModelView }) {
  const s = useStrings(voiceStrings);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const provider = PROVIDER_NAMES[view.provider] ?? view.provider;
  const save = (): void => {
    const key = value.trim();
    if (key === '') return;
    void host.call('voice.setKey', { provider: view.provider, key }).then(() => {
      setValue('');
      setOpen(false);
    });
  };
  const trigger = view.hasKey ? (
    <IconButton label={s.replaceKey} icon="key" size={28} />
  ) : (
    <Button size={28} variant="outline" icon="key">
      {s.addKey}
    </Button>
  );
  return (
    <Popover
      title={s.keyLabel(provider)}
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setValue('');
      }}
      initialFocus={input}
    >
      <form
        className="flex flex-col gap-8"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Input
          ref={input}
          size={32}
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={s.keyLabel(provider)}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <span className="text-ui text-ink-2">{s.keyStored}</span>
        <span className="flex justify-end gap-8">
          {view.hasKey && (
            <Button
              size={28}
              variant="danger"
              onClick={() =>
                void host
                  .call('voice.setKey', { provider: view.provider, key: null })
                  .then(() => setOpen(false))
              }
            >
              {s.removeKey}
            </Button>
          )}
          <Button size={28} variant="primary" type="submit" disabled={value.trim() === ''}>
            {s.save}
          </Button>
        </span>
      </form>
    </Popover>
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

export function ModelsFolderControl({ state }: { readonly state: VoiceState | null }) {
  const s = useStrings(voiceStrings);
  return (
    <Tooltip label={state?.modelsFolder ?? s.modelsFolder}>
      <Button
        size={28}
        variant="outline"
        icon="folder-open"
        onClick={() => bridge.voice.open('models')}
      >
        {s.openFolder}
      </Button>
    </Tooltip>
  );
}
