import type { Place } from '../../../shared/workspace';

/** Where a place keeps whether its side panel is open and how wide it is. */
export interface PanelKeys {
  readonly open: 'workspace.panelOpen' | 'workspace.agentsPanelOpen' | 'workspace.deskPanelOpen';
  readonly width:
    | 'workspace.panelWidth'
    | 'workspace.agentsPanelWidth'
    | 'workspace.deskPanelWidth';
}

const CODE: PanelKeys = { open: 'workspace.panelOpen', width: 'workspace.panelWidth' };
const AGENTS: PanelKeys = {
  open: 'workspace.agentsPanelOpen',
  width: 'workspace.agentsPanelWidth',
};
const TERMINALS: PanelKeys = {
  open: 'workspace.deskPanelOpen',
  width: 'workspace.deskPanelWidth',
};

/**
 * Each section keeps its own side panel, and so does each view of Code: what the person did
 * with the panel in one is not undone by a visit to the other. The threads keep the keys every
 * panel shared before (each remembers its own on top of them); a panel outside any section (a
 * development page) uses those too.
 */
export function panelKeys(place: Place | null): PanelKeys {
  return place === 'agents' ? AGENTS : place === 'terminals' ? TERMINALS : CODE;
}
