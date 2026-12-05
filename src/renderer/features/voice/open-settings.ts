import { openSettings } from '../settings/dialog-store';

/** Opens the settings dialog on the voice section. */
export function openVoiceSettings(): void {
  openSettings('voice');
}
