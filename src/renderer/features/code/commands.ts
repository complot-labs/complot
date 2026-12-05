/**
 * What the Code section's keys do, and its entries in the command palette.
 * Loaded once with the section. The entries that depend on what exists right
 * now (a project, a thread, the tool's controls) are listed when the palette
 * opens and taken back when it closes.
 */
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting, setSetting } from '../../lib/settings';
import { commandPalette, type PaletteCommand } from '../../ui/palette-store';
import { shell } from '../shell';
import { shellState } from '../shell/state';
import {
  addProject,
  archiveThreads,
  focusComposer,
  forkThread,
  openInEditor,
  openNew,
  openThread,
  report,
  revealFolder,
} from './actions';
import { folderOf, groupThreads, listedThreads, neighbor, projectIdOf, titleOf } from './derive';
import { setCodeKeyHandler } from './shortcuts';
import { activeThreadId, codeData, screenControls, startSearch } from './state';
import { codeStrings } from './strings';

const words = () => currentStrings(codeStrings);
const inCode = (): boolean => getSetting('workspace.section') === 'code';

function listed(): string[] {
  return listedThreads(
    groupThreads(codeData.get(), getSetting('code.showArchived')),
    getSetting('code.collapsedProjects'),
  );
}

function step(direction: 1 | -1): void {
  const next = neighbor(listed(), activeThreadId(), direction);
  if (next !== null) openThread(next);
}

function current() {
  const id = activeThreadId();
  const data = codeData.get();
  const thread = id === null ? undefined : data.threads.get(id);
  return thread === undefined ? null : { thread, workspace: data.workspaces.get(thread.id), data };
}

/** The folder of the thread on screen. */
function currentFolder(): string | null {
  const now = current();
  return now === null ? null : folderOf(now.thread, now.workspace);
}

/** Whether there is something to stop: a turn, or a worktree being made. */
function busy(): boolean {
  const now = current();
  if (now === null) return false;
  return (
    now.workspace?.state === 'preparing' ||
    now.thread.state === 'running' ||
    now.thread.state === 'waiting'
  );
}

function stop(): void {
  const now = current();
  if (now === null) return;
  const threadId = now.thread.id;
  if (now.workspace?.state === 'preparing') {
    host.call('code.stopPreparation', { threadId, startNow: false }).catch(report);
  } else if (now.thread.state === 'running' || now.thread.state === 'waiting') {
    host.call('sessions.interrupt', { threadId }).catch(report);
  }
}

function search(): void {
  // The search field lives in the sidebar: it comes on screen first.
  const { narrow, sheetOpen } = shellState.get();
  if (narrow ? !sheetOpen : getSetting('workspace.sidebarCollapsed')) shell.toggleSidebar();
  startSearch();
}

setCodeKeyHandler((key, position) => {
  if (key === 'newThread') openNew();
  else if (key === 'search') search();
  else if (key === 'focusComposer') focusComposer();
  else if (key === 'stop') stop();
  else if (key === 'nextThread') step(1);
  else if (key === 'previousThread') step(-1);
  else {
    const id = listed()[position - 1];
    if (id !== undefined) openThread(id);
  }
});

const toCode = (run: () => void) => (): void => {
  if (!inCode()) shell.showSection('code');
  run();
};

commandPalette.register(
  {
    id: 'code.newThread',
    title: (language) => codeStrings[language].newThread,
    group: (language) => codeStrings[language].groupCode,
    icon: 'square-pen',
    shortcut: 'code.newThread',
    run: toCode(() => openNew()),
  },
  {
    id: 'code.newThreadNoProject',
    title: (language) => codeStrings[language].newThreadNoProject,
    group: (language) => codeStrings[language].groupCode,
    icon: 'square-pen',
    keywords: ['scratch', 'suelto'],
    run: toCode(() => openNew(null)),
  },
  {
    id: 'code.addProject',
    title: (language) => codeStrings[language].addProject,
    group: (language) => codeStrings[language].groupCode,
    icon: 'folder-plus',
    keywords: ['folder', 'carpeta', 'open', 'abrir'],
    run: toCode(() => void addProject()),
  },
  {
    id: 'code.search',
    title: (language) => codeStrings[language].searchThreads,
    group: (language) => codeStrings[language].groupCode,
    icon: 'search',
    shortcut: 'code.search',
    run: toCode(search),
  },
  {
    id: 'code.showArchived',
    title: (language) => codeStrings[language].showArchived,
    group: (language) => codeStrings[language].groupCode,
    icon: 'archive',
    when: () =>
      inCode() &&
      !getSetting('code.showArchived') &&
      [...codeData.get().threads.values()].some((thread) => thread.archivedAt !== null),
    run: () => void setSetting('code.showArchived', true),
  },
  {
    id: 'code.focusComposer',
    title: (language) => codeStrings[language].focusComposer,
    group: (language) => codeStrings[language].groupTool,
    icon: 'text-cursor',
    shortcut: 'code.focusComposer',
    when: inCode,
    run: focusComposer,
  },
  {
    id: 'code.stop',
    title: (language) => codeStrings[language].stopTurn,
    group: (language) => codeStrings[language].groupTool,
    icon: 'square',
    shortcut: 'code.stop',
    when: () => inCode() && busy(),
    run: stop,
  },
  {
    id: 'code.openInEditor',
    title: (language) => codeStrings[language].openInEditor,
    group: (language) => codeStrings[language].groupTool,
    icon: 'code',
    when: () => inCode() && currentFolder() !== null,
    run: () => {
      const folder = currentFolder();
      if (folder !== null) openInEditor(folder);
    },
  },
  {
    id: 'code.openFolder',
    title: (language) => codeStrings[language].openFolder,
    group: (language) => codeStrings[language].groupTool,
    icon: 'folder-open',
    when: () => inCode() && currentFolder() !== null,
    run: () => {
      const folder = currentFolder();
      if (folder !== null) revealFolder(folder);
    },
  },
  {
    id: 'code.forkThread',
    title: (language) => codeStrings[language].forkThread,
    group: (language) => codeStrings[language].groupTool,
    icon: 'git-fork',
    when: () => {
      const now = current();
      if (!inCode() || now === null || now.workspace?.state !== 'ready') return false;
      const provider = now.data.providers.find((entry) => entry.id === now.thread.providerId);
      return provider?.capabilities.includes('fork') === true;
    },
    run: () => {
      const id = activeThreadId();
      if (id !== null) void forkThread(id);
    },
  },
  {
    id: 'code.archiveThread',
    title: (language) => codeStrings[language].archiveThread,
    group: (language) => codeStrings[language].groupTool,
    icon: 'archive',
    when: () => inCode() && current() !== null && current()?.thread.archivedAt === null,
    run: () => {
      const id = activeThreadId();
      if (id !== null) void archiveThreads([id], true);
    },
  },
  {
    id: 'code.nextThread',
    title: (language) => codeStrings[language].nextThread,
    group: (language) => codeStrings[language].groupThreads,
    icon: 'arrow-down',
    shortcut: 'code.nextThread',
    when: () => inCode() && listed().length > 1,
    run: () => step(1),
  },
  {
    id: 'code.previousThread',
    title: (language) => codeStrings[language].previousThread,
    group: (language) => codeStrings[language].groupThreads,
    icon: 'arrow-up',
    shortcut: 'code.previousThread',
    when: () => inCode() && listed().length > 1,
    run: () => step(-1),
  },
);

/** Threads offered by name at most: the most recently worked in. */
const THREADS_LISTED = 200;

function liveCommands(): PaletteCommand[] {
  const s = words();
  const data = codeData.get();
  const commands: PaletteCommand[] = [];

  // The tool's own controls for what is on screen, in the tool's own words.
  const screen = screenControls.get();
  if (inCode() && screen !== null) {
    for (const control of screen.controls) {
      for (const option of control.options) {
        // A value that leaves the sandbox or stops asking is picked where its risk is drawn and confirmed.
        if (option.id === control.value || option.unavailable !== null) continue;
        if (option.risk === 'unrestricted') continue;
        commands.push({
          id: `code.control.${control.id}.${option.id}`,
          title: s.setControl(control.label, option.label),
          group: s.groupTool,
          icon: control.role === 'model' ? 'sparkles' : 'sliders',
          run: () => screenControls.get()?.change(control.id, option.id),
        });
      }
    }
  }

  for (const project of data.projects) {
    if (!project.exists) continue;
    commands.push({
      id: `code.newThreadIn.${project.id}`,
      title: s.newThreadIn(project.name),
      group: s.groupCode,
      icon: 'folder',
      keywords: ['project', 'proyecto', 'switch', 'cambiar'],
      run: toCode(() => openNew(project.id)),
    });
  }

  const open = activeThreadId();
  const threads = [...data.threads.values()]
    .filter((thread) => thread.archivedAt === null && thread.id !== open)
    .map((thread) => {
      const workspace = data.workspaces.get(thread.id);
      return { thread, workspace, at: workspace?.activeAt ?? thread.updatedAt };
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, THREADS_LISTED);
  const projects = new Map(data.projects.map((project) => [project.id, project.name]));
  for (const { thread, workspace } of threads) {
    const project = projects.get(projectIdOf(thread, workspace) ?? '');
    commands.push({
      id: `code.thread.${thread.id}`,
      title: titleOf(thread, workspace, s.newThread),
      group: s.groupThreads,
      icon: 'message-square',
      keywords: [project ?? '', workspace?.branch ?? ''].filter((word) => word !== ''),
      run: toCode(() => openThread(thread.id)),
    });
  }
  return commands;
}

let takeBack: (() => void) | null = null;
let wasOpen = false;

commandPalette.store.subscribe(() => {
  const open = commandPalette.isOpen();
  if (open === wasOpen) return;
  wasOpen = open;
  takeBack?.();
  takeBack = null;
  if (open) takeBack = commandPalette.register(...liveCommands());
});
