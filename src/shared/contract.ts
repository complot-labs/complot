/**
 * The host's RPC contract: every domain, by name. APPEND-ONLY: add one line
 * for your domain, keep the others as they are. Methods are called as
 * `domain.method` and events are published as `domain.event`.
 */
export type Contract = {
  system: import('./system').SystemDomain;
  settings: import('./settings').SettingsDomain;
  sessions: import('./sessions').SessionsDomain;
  git: import('./git').GitDomain;
  projects: import('./projects').ProjectsDomain;
  hosting: import('./hosting').HostingDomain;
  tools: import('./tools').ToolsDomain;
  browser: import('./browser').BrowserDomain;
  files: import('./files').FilesDomain;
  terminal: import('./terminal').TerminalDomain;
  agents: import('./agents').AgentsDomain;
  voice: import('./voice').VoiceDomain;
  machine: import('./machine').MachineDomain;
  notify: import('./notify').NotifyDomain;
  limits: import('./limits').LimitsDomain;
  updates: import('./updates').UpdatesDomain;
  onboarding: import('./onboarding').OnboardingDomain;
  code: import('./code').CodeDomain;
  dock: import('./dock').DockDomain;
  device: import('./device').DeviceDomain;
  ship: import('./ship').ShipDomain;
  media: import('./media').MediaDomain;
  toolUpdates: import('./toolUpdates').ToolUpdatesDomain;
  accounts: import('./accounts').AccountsDomain;
  checks: import('./checks').ChecksDomain;
  preview: import('./preview').PreviewDomain;
  work: import('./work').WorkDomain;
  goals: import('./goals').GoalsDomain;
  desk: import('./desk').DeskDomain;
  pocket: import('./pocket').PocketDomain;
};

export type DomainName = keyof Contract;
