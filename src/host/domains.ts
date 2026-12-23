import type { DomainName } from '../shared/contract';
import accounts from './accounts';
import agents from './agents';
import browser from './browser';
import checks from './checks';
import code from './code';
import desk from './desk';
import device from './device';
import dock from './dock';
import files from './files';
import git from './git';
import goals from './goals';
import hosting from './hosting';
import type { HostDomain } from './kernel/domain';
import limits from './limits';
import machine from './machine';
import media from './media';
import notify from './notify';
import onboarding from './onboarding';
import pocket from './pocket';
import preview from './preview';
import projects from './projects';
import sessions from './sessions';
import settings from './settings';
import ship from './ship';
import system from './system';
import terminal from './terminal';
import tools from './tools';
import toolUpdates from './toolUpdates';
import updates from './updates';
import voice from './voice';
import work from './work';

/**
 * Every host domain, in startup order. APPEND-ONLY: add one line for your
 * domain, keep the others as they are. The compiler checks this against
 * `src/shared/contract.ts`: a domain in the contract without an implementation
 * here, or with handlers that do not match, does not build.
 *
 * Imported plainly: every one of them is needed at every start, and as one file
 * they are found and read once instead of file by file. What a domain needs only
 * now and then (a tool's driver, the mail libraries, the terminal) it loads itself.
 */
export const hostDomains: { readonly [D in DomainName]: HostDomain<D> } = {
  system,
  settings,
  sessions,
  git,
  projects,
  hosting,
  tools,
  browser,
  files,
  terminal,
  agents,
  voice,
  machine,
  notify,
  limits,
  updates,
  onboarding,
  code,
  dock,
  device,
  ship,
  media,
  toolUpdates,
  accounts,
  checks,
  preview,
  work,
  goals,
  desk,
  pocket,
};
