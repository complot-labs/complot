import { join } from 'node:path';
import type { RepoInfo } from '../../../shared/git';
import type { CredentialSource, HostingDomain, MergeMethod } from '../../../shared/hosting';
import { silent } from '../../git/testing/sandbox';
import { type Database, openDatabase } from '../../kernel/database';
import { runMigrations } from '../../kernel/migrations';
import type { CredentialSources } from '../credentials';
import { HostingService, hostingMigrations, type SecretBox } from '../service';

type Events = HostingDomain['events'];
export type HostingEmitted = {
  [E in keyof Events & string]: { event: E; payload: Events[E] };
}[keyof Events & string];

/** A stand-in for the OS-protected store: reversible, and never the plain text. */
export const testSecrets: SecretBox = {
  encrypt: async (text) => `sealed:${Buffer.from(text, 'utf8').reverse().toString('base64')}`,
  decrypt: async (cipher) =>
    Buffer.from(cipher.slice('sealed:'.length), 'base64').reverse().toString('utf8'),
};

export interface HostingHarness {
  readonly service: HostingService;
  readonly db: Database;
  readonly events: HostingEmitted[];
  readonly settings: {
    mergeMethod: MergeMethod;
    openAsDraft: boolean;
    deleteBranchOnMerge: boolean;
  };
  /** What the `gh` / `git` sources answer (null: signed out). */
  readonly sources: {
    gh: string | null;
    git: string | null;
    /** What signing in in the browser answers; undefined: Git has no manager that can. */
    browser?: string | null;
  };
  /** The tokens the browser's sign-in was told Git had refused, and the ones it was told to keep. */
  readonly signIns: { refused: (string | null)[]; kept: string[] };
  close(): void;
}

export function hostingService(
  dir: string,
  apiUrl: string,
  options: {
    inspect?: (folder: string) => Promise<RepoInfo>;
    secrets?: SecretBox | null;
    watchTiming?: { fastMs: number; maxMs: number; offlineMs: number };
  } = {},
): HostingHarness {
  const db = openDatabase(join(dir, `hosting-${Math.random().toString(36).slice(2)}.db`));
  runMigrations(db, [{ domain: 'hosting', migrations: hostingMigrations }], silent);
  const events: HostingEmitted[] = [];
  const settings = {
    mergeMethod: 'squash' as MergeMethod,
    openAsDraft: false,
    deleteBranchOnMerge: true,
  };
  const sources: HostingHarness['sources'] = { gh: null, git: null };
  const signIns: HostingHarness['signIns'] = { refused: [], kept: [] };
  const credentials: CredentialSources = {
    sources: async () => [
      {
        source: 'gh',
        available: sources.gh !== null,
        browser: false,
        reason: sources.gh === null ? 'The GitHub CLI (gh) is not installed' : null,
      },
      { source: 'git', available: true, browser: sources.browser !== undefined, reason: null },
      { source: 'token', available: true, browser: false, reason: null },
    ],
    read: async (source: Exclude<CredentialSource, 'token'>) => sources[source],
    signIn: async (_signal, refused) => {
      signIns.refused.push(refused);
      const token = sources.browser ?? null;
      if (token === null) return null;
      return {
        token,
        keep: async () => {
          signIns.kept.push(token);
          sources.git = token;
        },
      };
    },
  };
  const service = new HostingService({
    db,
    log: silent,
    emit: (event, payload) => events.push({ event, payload } as HostingEmitted),
    settings: {
      mergeMethod: () => settings.mergeMethod,
      openAsDraft: () => settings.openAsDraft,
      deleteBranchOnMerge: () => settings.deleteBranchOnMerge,
    },
    credentials,
    secrets: options.secrets === undefined ? testSecrets : options.secrets,
    apiUrl,
    inspect:
      options.inspect ??
      (async () => {
        throw new Error('inspect is not available in this test');
      }),
    watchTiming: options.watchTiming,
  });
  service.start();
  return {
    service,
    db,
    events,
    settings,
    sources,
    signIns,
    close() {
      service.shutdown();
      db.close();
    },
  };
}
