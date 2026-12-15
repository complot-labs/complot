import type { ComponentType } from 'react';
import type { Section } from '../../shared/workspace';
import { AgentsMain } from '../features/agents/AgentsMain';
import { AgentsSidebar } from '../features/agents/AgentsSidebar';
import { ChiefPresence } from '../features/agents/chief/ChiefPresence';
import { CodeMain } from '../features/code/CodeMain';
import { CodeSidebar } from '../features/code/CodeSidebar';
import { UpdatePresence } from '../features/updates/TitleUpdate';

export interface Workspace {
  readonly Sidebar: ComponentType;
  readonly Main: ComponentType;
  /** Optional slots of the window shell; see features/shell. */
  readonly SidebarFoot?: ComponentType;
  readonly Breadcrumb?: ComponentType;
  readonly TitleTools?: ComponentType;
}

/** What each section shows. Exactly one entry per section, checked by the compiler. */
export const workspaces: Readonly<Record<Section, Workspace>> = {
  code: { Sidebar: CodeSidebar, Main: CodeMain },
  agents: { Sidebar: AgentsSidebar, Main: AgentsMain },
};

/**
 * What the title bar shows whatever the section is: small, live, and gone
 * when it has nothing to say. Each draws itself or nothing.
 */
export const titlePresence: readonly ComponentType[] = [UpdatePresence, ChiefPresence];
