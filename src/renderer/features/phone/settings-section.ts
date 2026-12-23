import type { SettingsSection } from '../settings/section';
import { PhonePage } from './PhonePage';
import { phoneStrings } from './strings';

/** Settings › Phone. The page's cards are its own: what it shows depends on how the way stands. */
export const phoneSection: SettingsSection = {
  id: 'phone',
  // The cards head themselves.
  label: () => '',
  rows: [],
  Component: PhonePage,
  entries: () => [
    {
      key: 'phone/connect',
      kind: 'live',
      page: 'phone',
      row: null,
      title: (language) => phoneStrings[language].connect,
      terms: ['iphone', 'android', 'qr', 'tailscale', 'remote', 'remoto', 'celular', 'móvil'],
    },
  ],
};
