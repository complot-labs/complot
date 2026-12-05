import { choice, flag, integer } from './setting';

export const SECTIONS = ['code', 'agents'] as const;
export type Section = (typeof SECTIONS)[number];

export const workspaceSettings = {
  section: choice(SECTIONS, 'code'),
  sidebarCollapsed: flag(false),
  /** Pixels; the shell clamps it to its range. */
  sidebarWidth: integer(264, { min: 208, max: 420 }),
  /** The side panel inside the content card. */
  panelOpen: flag(false),
  /** Pixels; 0 means the default share of the card. */
  panelWidth: integer(0, { min: 0, max: 4096 }),
};
