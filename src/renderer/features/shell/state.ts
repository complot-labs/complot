import type { ComponentType } from 'react';
import type { Section } from '../../../shared/workspace';
import { getSetting, setSetting } from '../../lib/settings';
import { createStore } from '../../lib/store';

/**
 * The shell's own state and actions. This file imports no interface code, so
 * shortcuts and commands can use it without pulling the kit in.
 */

/** What a section puts into the window. Every part is optional; an absent part keeps the shell's own. */
export interface SectionRegistration {
  readonly id: Section;
  /** The sidebar's content: everything above the foot. It owns its scrolling. */
  readonly sidebar?: ComponentType;
  /** The left of the sidebar's foot (the usage ring with the account). Settings sits to its right. */
  readonly sidebarFoot?: ComponentType;
  /** The content card. */
  readonly main?: ComponentType;
  /** The quiet path in the middle of the title bar: project / thread, or the agent's name. */
  readonly breadcrumb?: ComponentType;
  /** Right-aligned tools in the title bar while the section is shown. */
  readonly titleTools?: ComponentType;
}

export interface ShellState {
  /** The real shell is on screen (false on development pages). */
  readonly mounted: boolean;
  /** The window is under 720 px: the sidebar is an overlay sheet. */
  readonly narrow: boolean;
  /** The sheet is open (narrow only; never persisted). */
  readonly sheetOpen: boolean;
  /** Side panels currently mounted in the shown section. */
  readonly panels: number;
  readonly sections: Readonly<Partial<Record<Section, SectionRegistration>>>;
}

export const shellState = createStore<ShellState>({
  mounted: false,
  narrow: false,
  sheetOpen: false,
  panels: 0,
  sections: {},
});

const patch = (change: Partial<ShellState>): void => {
  shellState.set((previous) => ({ ...previous, ...change }));
};

/**
 * Fills a section's slots. Call it once when the feature loads; a later call
 * for the same section replaces only the parts it names. Returns the undo.
 *
 *   shell.registerSection({ id: 'code', sidebar: CodeSidebar, main: CodeMain, titleTools: CodeTools });
 */
export function registerSection(registration: SectionRegistration): () => void {
  const before = shellState.get().sections[registration.id];
  patch({
    sections: {
      ...shellState.get().sections,
      [registration.id]: { ...before, ...registration },
    },
  });
  return () => {
    const sections = { ...shellState.get().sections };
    if (before === undefined) delete sections[registration.id];
    else sections[registration.id] = before;
    patch({ sections });
  };
}

export function showSection(section: Section): void {
  void setSetting('workspace.section', section);
}

/** Wide: collapses or expands the sidebar (persisted). Narrow: opens or closes the sheet. */
export function toggleSidebar(): void {
  const state = shellState.get();
  if (state.narrow) patch({ sheetOpen: !state.sheetOpen });
  else void setSetting('workspace.sidebarCollapsed', !getSetting('workspace.sidebarCollapsed'));
}

/** Closes the narrow sheet, e.g. after the person picked something in it. */
export function closeSidebarSheet(): void {
  if (shellState.get().sheetOpen) patch({ sheetOpen: false });
}

/** Opens or closes the side panel of the shown section, when it has one. */
export function togglePanel(): void {
  if (shellState.get().panels === 0) return;
  void setSetting('workspace.panelOpen', !getSetting('workspace.panelOpen'));
}

export function hasPanel(): boolean {
  return shellState.get().panels > 0;
}

/** Used by the shell's own components. */
export const shellInternals = { patch };
