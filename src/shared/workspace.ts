import { choice, flag, integer } from './setting';

export const SECTIONS = ['code', 'agents'] as const;
export type Section = (typeof SECTIONS)[number];

export const workspaceSettings = {
  section: choice(SECTIONS, 'code'),
  sidebarCollapsed: flag(false),
  /** Pixels; the shell clamps it to its range. */
  sidebarWidth: integer(264, { min: 208, max: 420 }),
  /** The side panel inside the content card of Code (each thread keeps its own on top). */
  panelOpen: flag(false),
  /** Pixels; 0 means the default share of the card. */
  panelWidth: integer(0, { min: 0, max: 4096 }),
  /** The side panel of Agents: its own, so a trip to Code leaves it as it was. */
  agentsPanelOpen: flag(false),
  /** Pixels; 0 means the default share of the card. */
  agentsPanelWidth: integer(0, { min: 0, max: 4096 }),
  /** The agent's computer, large: its conversation in a column beside the page. */
  computerChat: flag(false),
  /** Pixels; 0 means the column's default width. */
  computerChatWidth: integer(0, { min: 0, max: 4096 }),
  /** Its conversation over the page, while the column is hidden: folded to its pill. */
  computerLayerFolded: flag(false),
  /** The page's corner the conversation sits in. */
  computerLayerSide: choice(['end', 'start'] as const, 'end'),
};
