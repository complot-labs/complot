import { choice, flag } from './setting';

export const SECTIONS = ['code', 'agents'] as const;
export type Section = (typeof SECTIONS)[number];

export const workspaceSettings = {
  section: choice(SECTIONS, 'code'),
  sidebarCollapsed: flag(false),
};
