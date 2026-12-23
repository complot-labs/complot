import type { ComponentType } from 'react';
import type { Place, Section } from '../../../shared/workspace';
import { getSetting, setSetting } from '../../lib/settings';
import { createStore } from '../../lib/store';
import { panelKeys } from './panel-keys';
import { currentPlace } from './place';

/**
 * The shell's own state and actions. This file imports no interface code, so
 * shortcuts and commands can use it without pulling the kit in.
 */

/** What a section puts into the window. Every part is optional; an absent part keeps the shell's own. */
export interface SectionRegistration {
  readonly id: Section;
  /** The sidebar's content: everything above the foot. It owns its scrolling. */
  readonly sidebar?: ComponentType;
  /** The end of the sidebar's foot (the usage ring). Settings keeps the row before it. */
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
  /**
   * A view on screen needs the window's whole width for now (an agent's page
   * large in a window too narrow for it beside the sidebar): the docked
   * sidebar gives way. Never persisted: the remembered choice stays as it is.
   */
  readonly yielded: boolean;
  /** What stands in the Terminals view is cards of its own: the window's one steps back for them. */
  readonly bare: boolean;
  /** Side panels mounted in each place (outside the shell: counted as Code's, see `panelKeys`). */
  readonly panels: Readonly<Partial<Record<Place, number>>>;
  readonly sections: Readonly<Partial<Record<Section, SectionRegistration>>>;
}

export const shellState = createStore<ShellState>({
  mounted: false,
  narrow: false,
  sheetOpen: false,
  yielded: false,
  bare: false,
  panels: {},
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
  // Given way for a view: the person brings it back, and the remembered choice stays.
  else if (state.yielded && !getSetting('workspace.sidebarCollapsed')) patch({ yielded: false });
  else void setSetting('workspace.sidebarCollapsed', !getSetting('workspace.sidebarCollapsed'));
}

/** Brings the sidebar into sight, whatever put it away (the sheet, a view that needed the width, the person). */
export function showSidebar(): void {
  const state = shellState.get();
  if (state.narrow) {
    if (!state.sheetOpen) patch({ sheetOpen: true });
    return;
  }
  if (state.yielded) patch({ yielded: false });
  if (getSetting('workspace.sidebarCollapsed'))
    void setSetting('workspace.sidebarCollapsed', false);
}

/** The docked sidebar gives way while a view needs the whole width (see `yielded`), or comes back. */
export function yieldSidebar(on: boolean): void {
  if (shellState.get().yielded !== on) patch({ yielded: on });
}

/** The Terminals view fills its room with cards of its own, or no longer does. */
export function bareCard(on: boolean): void {
  if (shellState.get().bare !== on) patch({ bare: on });
}

/** The narrow sheet of the sidebar is open over the content: Escape is its first. */
export function isSidebarSheetOpen(): boolean {
  return shellState.get().sheetOpen;
}

/** Closes the narrow sheet, e.g. after the person picked something in it. */
export function closeSidebarSheet(): void {
  if (shellState.get().sheetOpen) patch({ sheetOpen: false });
}

/**
 * Opens or closes the side panel of what is on screen, when it has one. Each
 * place keeps its own (`panelKeys`); outside the shell, the keys of Code.
 */
export function togglePanel(): void {
  if (!hasPanel()) return;
  const { open } = panelKeys(placeOnScreen());
  void setSetting(open, !getSetting(open));
}

/** A side panel mounted (`1`) or gone (`-1`) in a place; `null`: outside the shell. */
export function countPanel(place: Place | null, change: 1 | -1): void {
  const key = place ?? 'code';
  const panels = shellState.get().panels;
  patch({ panels: { ...panels, [key]: Math.max(0, (panels[key] ?? 0) + change) } });
}

/** The section on screen, or `null` while the shell itself is not (a development page). */
export function sectionOnScreen(): Section | null {
  return shellState.get().mounted ? getSetting('workspace.section') : null;
}

/** The section on screen, or the Terminals view of Code; `null` as for `sectionOnScreen`. */
export function placeOnScreen(): Place | null {
  return shellState.get().mounted ? currentPlace() : null;
}

/** What is on screen has a side panel to toggle. */
export function hasPanel(): boolean {
  return (shellState.get().panels[placeOnScreen() ?? 'code'] ?? 0) > 0;
}

/** Used by the shell's own components. */
export const shellInternals = { patch };
