import { DESK_ALL, type DeskTerminal, type DeskTool } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { orderedProjects } from '../code/derive';

/** A project and its terminals, as the sidebar lists them. */
export interface DeskGroup {
  readonly project: Project;
  readonly terminals: readonly DeskTerminal[];
}

/** Every project in the person's order, each with its terminals, the oldest first: a row keeps its place. */
export function groupTerminals(
  projects: readonly Project[],
  terminals: Iterable<DeskTerminal>,
): DeskGroup[] {
  const byProject = new Map<string, DeskTerminal[]>();
  // One that was closed and came back takes its place again.
  const inOrder = [...terminals].sort((a, b) => a.createdAt - b.createdAt);
  for (const terminal of inOrder) {
    const list = byProject.get(terminal.projectId);
    if (list === undefined) byProject.set(terminal.projectId, [terminal]);
    else list.push(terminal);
  }
  return orderedProjects(projects).map((project) => ({
    project,
    terminals: byProject.get(project.id) ?? [],
  }));
}

/** The hidden ones of a project, or of all of them (`DESK_ALL`), the oldest first. */
export const hiddenIn = (terminals: Iterable<DeskTerminal>, place: string): DeskTerminal[] =>
  [...terminals]
    .filter(
      (terminal) =>
        terminal.hidden === true && (place === DESK_ALL || terminal.projectId === place),
    )
    .sort((a, b) => a.createdAt - b.createdAt);

export type DeskHit =
  | { readonly kind: 'terminal'; readonly terminal: DeskTerminal; readonly project: Project | null }
  | { readonly kind: 'project'; readonly project: Project };

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What was typed, among the terminals (their name, their tool, their branch) and the projects. */
export function findTerminals(
  groups: readonly DeskGroup[],
  tools: readonly DeskTool[],
  query: string,
): DeskHit[] {
  const words = fold(query)
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return [];
  const has = (...texts: readonly (string | null | undefined)[]): boolean => {
    const all = fold(texts.filter((text) => text != null).join(' '));
    return words.every((word) => all.includes(word));
  };
  const terminals: DeskHit[] = [];
  const projects: DeskHit[] = [];
  for (const { project, terminals: own } of groups) {
    if (has(project.name)) projects.push({ kind: 'project', project });
    for (const terminal of own) {
      const tool = tools.find((one) => one.id === terminal.tool)?.name;
      if (has(terminal.title, tool, terminal.branch, project.name)) {
        terminals.push({ kind: 'terminal', terminal, project });
      }
    }
  }
  return [...terminals, ...projects];
}
