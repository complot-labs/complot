/**
 * Settings → Notifications: for each kind of news, off, in the app, or on the
 * desktop; the two sounds, their volume and a way to hear them; the taskbar
 * badge. Everything applies at once.
 */
import { useState } from 'react';
import type { Language } from '../../../shared/i18n';
import type { DeliveryChoice, NotifyKind } from '../../../shared/notify';
import type { SettingKey } from '../../../shared/settings';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { IconButton, Slider } from '../../ui';
import { settingRow } from '../settings/controls';
import type { SettingsRow, SettingsSection } from '../settings/section';
import { playSound } from './sounds';
import { notifyStrings } from './strings';

const words = (language: Language) => notifyStrings[language];

const KIND_ROWS: readonly {
  readonly kind: NotifyKind;
  readonly id: string;
  readonly setting: SettingKey;
}[] = [
  { kind: 'needsYou', id: 'needs-you', setting: 'notify.needsYou' },
  { kind: 'done', id: 'done', setting: 'notify.done' },
  { kind: 'failed', id: 'failed', setting: 'notify.failed' },
  { kind: 'routine', id: 'routine', setting: 'notify.routine' },
  { kind: 'info', id: 'other', setting: 'notify.info' },
];

const CHOICES: readonly DeliveryChoice[] = ['off', 'inApp', 'desktop'];

function kindRow(entry: (typeof KIND_ROWS)[number]): SettingsRow {
  const label = (language: Language) => words(language)[entry.kind];
  const tip = (language: Language) => {
    const s = words(language);
    const own = {
      needsYou: s.needsYouTip,
      done: s.doneTip,
      failed: s.failedTip,
      routine: s.routineTip,
      info: s.infoTip,
    }[entry.kind];
    return `${own}. ${s.rulesTip}`;
  };
  return settingRow({
    id: entry.id,
    setting: entry.setting,
    label,
    tooltip: tip,
    control: {
      kind: 'choice',
      look: 'segmented',
      options: CHOICES.map((choice) => ({ value: choice, label: (l) => words(l)[choice] })),
    },
  });
}

/** The volume, with each sound played at that volume to hear it. */
function VolumeControl({ labelId }: { readonly labelId: string }) {
  const s = useStrings(notifyStrings);
  const stored = useSetting('notify.volume');
  // While the thumb is held the slider shows where it is; the setting follows on release.
  const [held, setHeld] = useState<number | null>(null);
  const volume = held ?? stored;
  return (
    <span className="flex items-center gap-8">
      <span className="settings-slider">
        <Slider
          value={volume}
          min={0}
          max={100}
          step={5}
          labelledBy={labelId}
          format={(value) => `${value} %`}
          onValueChange={setHeld}
          onValueCommitted={(value) => {
            setHeld(null);
            void setSetting('notify.volume', value);
          }}
        />
      </span>
      <IconButton
        icon="circle-check"
        label={`${s.play}: ${s.soundFinished}`}
        size={28}
        onClick={() => void playSound('finished', volume)}
      />
      <IconButton
        icon="bell"
        label={`${s.play}: ${s.soundNeedsYou}`}
        size={28}
        onClick={() => void playSound('needsYou', volume)}
      />
    </span>
  );
}

export const notifySection: SettingsSection = {
  id: 'notifications',
  label: (l) => words(l).kinds,
  rows: KIND_ROWS.map(kindRow),
};

export const notifySoundsSection: SettingsSection = {
  id: 'notifications-sounds',
  page: 'notifications',
  label: (l) => words(l).soundsAndBadge,
  rows: [
    settingRow({
      id: 'sounds',
      setting: 'notify.sounds',
      label: (l) => words(l).sounds,
      tooltip: (l) => words(l).soundsTip,
      control: { kind: 'toggle' },
    }),
    {
      id: 'volume',
      label: (l) => words(l).volume,
      setting: 'notify.volume',
      keywords: (l) => [words(l).sounds, words(l).play],
      control: { kind: 'custom', Component: VolumeControl },
      visible: (context) => context.get('notify.sounds'),
    },
    settingRow({
      id: 'taskbar',
      setting: 'notify.taskbar',
      label: (l) => words(l).taskbar,
      tooltip: (l) => words(l).taskbarTip,
      control: { kind: 'toggle' },
    }),
  ],
};
