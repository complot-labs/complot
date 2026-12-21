import type { DomainName } from '../shared/contract';
import type { HostDomain } from './kernel/domain';

/**
 * Every host domain, in startup order. APPEND-ONLY: add one line for your
 * domain, keep the others as they are. The compiler checks this against
 * `src/shared/contract.ts`: a domain in the contract without an implementation
 * here, or with handlers that do not match, does not build.
 */
export const hostDomains: {
  readonly [D in DomainName]: () => Promise<{ readonly default: HostDomain<D> }>;
} = {
  system: () => import('./system'),
  settings: () => import('./settings'),
  sessions: () => import('./sessions'),
  git: () => import('./git'),
  projects: () => import('./projects'),
  hosting: () => import('./hosting'),
  tools: () => import('./tools'),
  browser: () => import('./browser'),
  files: () => import('./files'),
  terminal: () => import('./terminal'),
  agents: () => import('./agents'),
  voice: () => import('./voice'),
  machine: () => import('./machine'),
  notify: () => import('./notify'),
  limits: () => import('./limits'),
  updates: () => import('./updates'),
  onboarding: () => import('./onboarding'),
  code: () => import('./code'),
  dock: () => import('./dock'),
  device: () => import('./device'),
  ship: () => import('./ship'),
  media: () => import('./media'),
  toolUpdates: () => import('./toolUpdates'),
  accounts: () => import('./accounts'),
  checks: () => import('./checks'),
  preview: () => import('./preview'),
  goals: () => import('./goals'),
};
