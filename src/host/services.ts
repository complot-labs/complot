/**
 * In-process APIs that host domains offer each other (sessions for agents,
 * git for ship…). APPEND-ONLY: one line per domain that provides a service,
 * keep the others as they are. The provider calls `ctx.provide(name, api)`
 * during its setup; any domain reads it with `ctx.service(name)`.
 */
export interface HostServices {
  settings: import('./settings/store').SettingsStore;
  sessions: import('./sessions/engine/service').SessionsService;
  git: import('./git/service').GitService;
  projects: import('./projects/service').ProjectsService;
  hosting: import('./hosting/service').HostingService;
  tools: import('./tools/types').ToolsService;
  files: import('./files/service').FilesService;
  terminal: import('./terminal/service').TerminalService;
  browser: import('./browser/service').BrowserService;
  agents: import('./agents/services').AgentsService;
  notify: import('../shared/notify').NotifyService;
  accounts: import('./accounts/service').AccountsService;
  code: import('./code/service').CodeTurns;
  work: import('./work/service').ThreadPlaces;
  checks: import('./goals/code-work').ChecksPort & {
    latest(threadId: string): import('../shared/checks').TurnChecks | null;
  };
  desk: import('./desk/service').DeskWaits;
  /** The kernel's own: a connection it did not broker (a phone's), and a call made for one. */
  kernel: import('./kernel/domain').KernelDoor;
}

export type ServiceName = keyof HostServices;
