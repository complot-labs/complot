import { createStore } from '../../lib/store';

export interface SettingsDialogState {
  readonly open: boolean;
  /** Section to show when it opens; the first one when absent. */
  readonly section?: string;
}

export const settingsDialog = createStore<SettingsDialogState>({ open: false });

export function openSettings(section?: string): void {
  settingsDialog.set(section === undefined ? { open: true } : { open: true, section });
}

export function closeSettings(): void {
  settingsDialog.set({ open: false });
}

export function toggleSettings(): void {
  if (settingsDialog.get().open) closeSettings();
  else openSettings();
}
