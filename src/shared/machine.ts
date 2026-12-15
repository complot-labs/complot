/**
 * Facts about this computer and the configuration it keeps outside the app,
 * for the pages of Settings that show them: versions, the app's own folders
 * and the global Git identity.
 */

export interface MachineInfo {
  readonly electron: string;
  readonly chromium: string;
  readonly node: string;
  readonly sqlite: string;
  /** The operating system as it names itself: "Windows 11 Pro 10.0.26100". */
  readonly system: string;
  readonly arch: string;
  /** The computer's own name, as the system calls it on the network. */
  readonly computer?: string;
  /** Where the app keeps everything. */
  readonly dataDir: string;
  readonly logsDir: string;
  /** Where the worktrees the app creates live. */
  readonly worktreesDir: string;
}

/** The only folders the app opens in the file manager on request. */
export const KNOWN_FOLDERS = ['data', 'logs', 'worktrees'] as const;
export type KnownFolder = (typeof KNOWN_FOLDERS)[number];

export interface GlobalGitIdentity {
  /** False when Git is not installed: there is nothing to read or to write. */
  readonly available: boolean;
  readonly name: string | null;
  readonly email: string | null;
}

/** RPC contract of the machine domain. */
export interface MachineDomain {
  methods: {
    info: { params: undefined; result: MachineInfo };
    /** Opens one of the app's own folders in the file manager. */
    openFolder: { params: { readonly folder: KnownFolder }; result: undefined };
    /** `user.name` and `user.email` of the person's global Git config. */
    gitIdentity: { params: undefined; result: GlobalGitIdentity };
    /** Writes the global Git config. An empty text removes the entry. */
    setGitIdentity: {
      params: { readonly name?: string; readonly email?: string };
      result: GlobalGitIdentity;
    };
  };
  events: {
    gitIdentityChanged: GlobalGitIdentity;
  };
}
