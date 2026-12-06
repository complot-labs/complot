import { GLOBAL_TOGGLE_ACCELERATOR } from '../../../shared/voice';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { SettingsCard } from '../../ui';
import type { RowReset, SettingsSection } from '../settings/section';
import { DICTATE_SHORTCUT, dictationReset } from './row-reset';
import { voiceShortcuts } from './shortcuts';
import { voiceStrings } from './strings';
import {
  DictationSwitch,
  EchoControl,
  GlobalShortcutControl,
  GpuControl,
  KeepLoadedControl,
  LanguagesControl,
  MicReadyControl,
  MicrophoneControl,
  MicTest,
  ModelList,
  ModelsFolderControl,
  MouseButtonControl,
  ShortcutControl,
} from './VoiceSettings';
import { useVoiceState } from './voice-state';

/**
 * Voice in the settings dialog: four cards on the Voice page, in the order a
 * person sets dictation up — turn it on, pick the microphone, pick what is
 * spoken and the model that hears it, then how the engine runs.
 */

function LanguagesRow() {
  return <LanguagesControl state={useVoiceState()} />;
}

function GpuRow({ labelId }: { readonly labelId: string }) {
  return <GpuControl labelId={labelId} state={useVoiceState()} />;
}

function ModelsFolderRow() {
  return <ModelsFolderControl state={useVoiceState()} />;
}

/**
 * The Shortcut row's reset: its keys are the in-app shortcut (set on the Shortcuts page) and its
 * segments say how they act. Once either was chosen, the row offers the reset every row has.
 */
function useShortcutReset(): RowReset | null {
  const s = useStrings(voiceStrings);
  const mode = useSetting('voice.mode');
  const overrides = useSetting('shortcuts.bindings');
  const keys = voiceShortcuts[DICTATE_SHORTCUT].binding;
  const next = dictationReset(mode, overrides, keys);
  if (next === null) return null;
  const modes = { auto: s.modeAuto, hold: s.modeHold, toggle: s.modeToggle };
  return {
    defaultText: `${keys} · ${modes[next.mode]}`,
    reset: () => {
      void setSetting('voice.mode', next.mode);
      void setSetting('shortcuts.bindings', next.overrides);
    },
  };
}

/** The models to download and choose from, with what each one costs and gives. */
function ModelsBlock() {
  return (
    <SettingsCard>
      <ModelList state={useVoiceState()} />
    </SettingsCard>
  );
}

export const voiceSection: SettingsSection = {
  id: 'voice',
  label: (l) => voiceStrings[l].dictation,
  rows: [
    {
      id: 'enabled',
      label: (l) => voiceStrings[l].enabled,
      keywords: (l) => [voiceStrings[l].dictate, voiceStrings[l].microphone],
      control: { kind: 'custom', Component: DictationSwitch },
    },
    {
      id: 'shortcut',
      label: (l) => voiceStrings[l].shortcut,
      keywords: (l) => [voiceStrings[l].mode, voiceStrings[l].dictate],
      useReset: useShortcutReset,
      control: { kind: 'custom', Component: ShortcutControl },
    },
    {
      id: 'mouse-button',
      label: (l) => voiceStrings[l].mouseButton,
      setting: 'voice.mouseButton',
      defaultText: (l) => voiceStrings[l].mouseNone,
      control: { kind: 'custom', Component: MouseButtonControl },
    },
    {
      id: 'global-shortcut',
      label: (l) => voiceStrings[l].globalShortcut,
      // The chord is the row's choice; the switch beside it says whether it is in use.
      setting: 'voice.globalKeys',
      defaultText: () => GLOBAL_TOGGLE_ACCELERATOR,
      control: { kind: 'custom', Component: GlobalShortcutControl },
    },
  ],
};

export const voiceMicrophoneSection: SettingsSection = {
  id: 'voice-microphone',
  page: 'voice',
  label: (l) => voiceStrings[l].microphone,
  rows: [
    {
      id: 'device',
      label: (l) => voiceStrings[l].device,
      keywords: (l) => [voiceStrings[l].microphone],
      control: { kind: 'custom', Component: MicrophoneControl },
    },
    {
      id: 'test',
      label: (l) => voiceStrings[l].test,
      keywords: (l) => [voiceStrings[l].microphone],
      control: { kind: 'custom', Component: MicTest },
    },
    {
      id: 'mic-ready',
      label: (l) => voiceStrings[l].micReady,
      control: { kind: 'custom', Component: MicReadyControl },
    },
    {
      id: 'echo-cancellation',
      label: (l) => voiceStrings[l].echoCancellation,
      control: { kind: 'custom', Component: EchoControl },
    },
  ],
};

export const voiceModelsSection: SettingsSection = {
  id: 'voice-models',
  page: 'voice',
  label: (l) => voiceStrings[l].models,
  rows: [
    {
      id: 'languages',
      label: (l) => voiceStrings[l].languages,
      control: { kind: 'custom', Component: LanguagesRow },
    },
  ],
  Component: ModelsBlock,
};

export const voiceEngineSection: SettingsSection = {
  id: 'voice-engine',
  page: 'voice',
  label: (l) => voiceStrings[l].engine,
  rows: [
    {
      id: 'keep-loaded',
      label: (l) => voiceStrings[l].keepLoaded,
      control: { kind: 'custom', Component: KeepLoadedControl },
    },
    {
      id: 'gpu',
      label: (l) => voiceStrings[l].gpu,
      control: { kind: 'custom', Component: GpuRow },
    },
    {
      id: 'models-folder',
      label: (l) => voiceStrings[l].modelsFolder,
      control: { kind: 'custom', Component: ModelsFolderRow },
    },
  ],
};
