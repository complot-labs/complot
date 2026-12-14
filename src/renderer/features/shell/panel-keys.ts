import type { Section } from '../../../shared/workspace';

/** Where a section keeps whether its side panel is open and how wide it is. */
export interface PanelKeys {
  readonly open: 'workspace.panelOpen' | 'workspace.agentsPanelOpen';
  readonly width: 'workspace.panelWidth' | 'workspace.agentsPanelWidth';
}

const CODE: PanelKeys = { open: 'workspace.panelOpen', width: 'workspace.panelWidth' };
const AGENTS: PanelKeys = {
  open: 'workspace.agentsPanelOpen',
  width: 'workspace.agentsPanelWidth',
};

/**
 * Each section keeps its own side panel: what the person did with the panel
 * in one section is not undone by a visit to the other. Code keeps the keys
 * every panel shared before (its threads remember their own on top of them);
 * a panel outside any section (a development page) uses those too.
 */
export function panelKeys(section: Section | null): PanelKeys {
  return section === 'agents' ? AGENTS : CODE;
}
