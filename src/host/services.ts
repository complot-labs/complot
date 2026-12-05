/**
 * In-process APIs that host domains offer each other (sessions for agents,
 * git for ship…). APPEND-ONLY: one line per domain that provides a service,
 * keep the others as they are. The provider calls `ctx.provide(name, api)`
 * during its setup; any domain reads it with `ctx.service(name)`.
 */
export interface HostServices {
  settings: import('./settings/store').SettingsStore;
  git: import('./git/service').GitService;
  projects: import('./projects/service').ProjectsService;
  hosting: import('./hosting/service').HostingService;
  /** Provided by the sessions engine; the git domain only uses `generate` (and works without it). */
  sessions: { generate: import('./git/texts').TextWriter['generate'] };
}

export type ServiceName = keyof HostServices;
