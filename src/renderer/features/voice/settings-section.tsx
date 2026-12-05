import type { SettingsSection } from '../settings/section';
import { voiceStrings } from './strings';
import {
  DictationSwitch,
  EchoControl,
  GlobalShortcutControl,
  KeepLoadedControl,
  MicReadyControl,
  MicrophoneControl,
  MouseButtonControl,
  ShortcutControl,
  VoiceSettings,
} from './VoiceSettings';

/**
 * Voice in the settings dialog: the whole `VoiceSettings` page, and its rows
 * one by one so the dialog's search finds them.
 */
export const voiceSection: SettingsSection = {
  id: 'voice',
  label: (language) => voiceStrings[language].section,
  Page: VoiceSettings,
  rows: [
    {
      id: 'enabled',
      label: (l) => voiceStrings[l].dictation,
      keywords: (l) => [voiceStrings[l].dictate, voiceStrings[l].microphone],
      control: { kind: 'custom', Component: DictationSwitch },
    },
    {
      id: 'shortcut',
      label: (l) => voiceStrings[l].shortcut,
      keywords: (l) => [voiceStrings[l].mode, voiceStrings[l].dictate],
      control: { kind: 'custom', Component: ShortcutControl },
    },
    {
      id: 'mouseButton',
      label: (l) => voiceStrings[l].mouseButton,
      control: { kind: 'custom', Component: MouseButtonControl },
    },
    {
      id: 'globalShortcut',
      label: (l) => voiceStrings[l].globalShortcut,
      control: { kind: 'custom', Component: GlobalShortcutControl },
    },
    {
      id: 'microphone',
      label: (l) => voiceStrings[l].microphone,
      control: { kind: 'custom', Component: MicrophoneControl },
    },
    {
      id: 'micReady',
      label: (l) => voiceStrings[l].micReady,
      control: { kind: 'custom', Component: MicReadyControl },
    },
    {
      id: 'echoCancellation',
      label: (l) => voiceStrings[l].echoCancellation,
      control: { kind: 'custom', Component: EchoControl },
    },
    {
      id: 'keepLoaded',
      label: (l) => voiceStrings[l].keepLoaded,
      control: { kind: 'custom', Component: KeepLoadedControl },
    },
  ],
};
