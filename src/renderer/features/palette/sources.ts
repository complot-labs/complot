/**
 * What the command palette finds by name besides its commands: threads,
 * projects and agents, opened where they live. The lists are read when the
 * palette opens (one call each), never while it is closed.
 *
 *   startPaletteSources();   // once, at the app root
 */

import type { Agent } from '../../../shared/agents';
import type { Language } from '../../../shared/i18n';
import type { Project } from '../../../shared/projects';
import type { Thread } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { rank } from '../../ui/palette-match';
import { commandPalette, type PaletteCommand, type PaletteSource } from '../../ui/palette-store';
import { openThing } from '../notify/seams';
import { paletteStrings } from './strings';

/** Answers per section. */
const SHOWN = 6;

interface Lists {
  threads: readonly Thread[];
  projects: readonly Project[];
  agents: readonly Agent[];
}

const lists: Lists = { threads: [], projects: [], agents: [] };

function threadCommand(thread: Thread, language: Language): PaletteCommand {
  const s = paletteStrings[language];
  const project =
    thread.scope.kind === 'project'
      ? lists.projects.find(
          (entry) => entry.id === (thread.scope as { projectId: string }).projectId,
        )
      : undefined;
  return {
    id: `thread:${thread.id}`,
    title: thread.title.trim() === '' ? s.untitled : thread.title,
    group: (l) => paletteStrings[l].threads,
    icon: 'message-square',
    ...(project === undefined ? {} : { keywords: [project.name], note: project.name }),
    run: () => openThing({ kind: 'thread', threadId: thread.id }),
  };
}

function projectCommand(project: Project): PaletteCommand {
  return {
    id: `project:${project.id}`,
    title: project.name,
    group: (l) => paletteStrings[l].projects,
    icon: 'folder',
    keywords: [project.path],
    run: () => openThing({ kind: 'project', projectId: project.id }),
  };
}

function agentCommand(agent: Agent): PaletteCommand {
  return {
    id: `agent:${agent.id}`,
    title: agent.name,
    group: (l) => paletteStrings[l].agents,
    icon: 'bot',
    keywords: agent.role === '' ? [] : [agent.role],
    run: () => openThing({ kind: 'agent', agentId: agent.id, threadId: null }),
  };
}

/** The ranked answers of one list. */
function answers<T>(
  items: readonly T[],
  query: string,
  toCommand: (item: T) => PaletteCommand,
  language: Language,
): PaletteCommand[] {
  const entries = items.map((item) => {
    const command = toCommand(item);
    return {
      command,
      title: typeof command.title === 'function' ? command.title(language) : command.title,
      ...(command.keywords === undefined ? {} : { keywords: command.keywords }),
    };
  });
  return rank(entries, query)
    .slice(0, SHOWN)
    .map((entry) => entry.command);
}

const codeThreads = (): readonly Thread[] =>
  lists.threads.filter((thread) => thread.scope.kind !== 'agent' && thread.archivedAt === null);

export const threadSource: PaletteSource = {
  id: 'threads',
  placement: 'before',
  find: (query, language) =>
    answers(codeThreads(), query, (thread) => threadCommand(thread, language), language),
  recall: (id, language) => {
    const thread = codeThreads().find((entry) => `thread:${entry.id}` === id);
    return thread === undefined ? null : threadCommand(thread, language);
  },
};

export const projectSource: PaletteSource = {
  id: 'projects',
  placement: 'before',
  find: (query, language) =>
    answers(
      lists.projects.filter((project) => project.exists),
      query,
      projectCommand,
      language,
    ),
  recall: (id) => {
    const project = lists.projects.find((entry) => `project:${entry.id}` === id);
    return project === undefined ? null : projectCommand(project);
  },
};

export const agentSource: PaletteSource = {
  id: 'agents',
  placement: 'before',
  find: (query, language) => answers(lists.agents, query, agentCommand, language),
  recall: (id) => {
    const agent = lists.agents.find((entry) => `agent:${entry.id}` === id);
    return agent === undefined ? null : agentCommand(agent);
  },
};

/** For development pages and tests: fills the lists without the host. */
export function setPaletteLists(next: Partial<Lists>): void {
  Object.assign(lists, next);
  commandPalette.changed();
}

async function load(): Promise<void> {
  const [threads, projects, agents] = await Promise.all([
    host.call('sessions.threads', { scope: null, archived: false }).catch(() => lists.threads),
    host.call('projects.list').catch(() => lists.projects),
    host.call('agents.list').catch(() => lists.agents),
  ]);
  setPaletteLists({ threads, projects, agents });
}

let started = false;

export function startPaletteSources(options: { readonly load?: boolean } = {}): () => void {
  if (started) return () => undefined;
  started = true;
  const offs = [
    commandPalette.addSource(threadSource),
    commandPalette.addSource(projectSource),
    commandPalette.addSource(agentSource),
  ];
  if (options.load !== false) {
    let wasOpen = commandPalette.isOpen();
    offs.push(
      commandPalette.store.subscribe(() => {
        const open = commandPalette.isOpen();
        if (open && !wasOpen) void load();
        wasOpen = open;
      }),
    );
    if (wasOpen) void load();
  }
  return () => {
    started = false;
    for (const off of offs) off();
  };
}
