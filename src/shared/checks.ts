/**
 * A project's own checks (its type check, its lint, its tests), run on this computer at the
 * end of a Code turn that changed files. What runs is the project's own: a script of its
 * `package.json` run with the package manager its lock file names, never rewritten, or a
 * command the person added. The turn's footer says whether they passed; one press sends a
 * failure to the thread's agent.
 */

/** What a check is about, read from the script's name (or the person's command). */
export type CheckKind = 'types' | 'lint' | 'format' | 'check' | 'test' | 'own';

/** One check of a project, as it would run. */
export interface CheckSpec {
  /** Stable within a project: `script:<name>`, `go:vet`, `cargo:check`, `own:<n>`. */
  readonly id: string;
  /** The script's own name (`typecheck`), or the name the person gave. */
  readonly name: string;
  /** What runs, as it runs: `pnpm run typecheck`, or the person's own line. */
  readonly command: string;
  readonly kind: CheckKind;
  /** Found in the project; false: the person added it. */
  readonly found: boolean;
  /**
   * A test: it may write to a database or take minutes, so it runs by itself only when the
   * project says so; otherwise on one press.
   */
  readonly tests: boolean;
}

/** A command the person added to a project's checks. */
export interface OwnCheck {
  readonly name: string;
  readonly command: string;
}

/** What a person decided about a project's checks. */
export interface ChecksConfig {
  /** Ids of found checks the person took out. */
  readonly removed: readonly string[];
  readonly own: readonly OwnCheck[];
  /** Tests run by themselves after a turn that changed files, too. */
  readonly testsAfterTurn: boolean;
  /** A failure goes to the thread's agent by itself (at most twice per message of the person). */
  readonly sendFailures: boolean;
}

export const NO_CHECKS_CONFIG: ChecksConfig = {
  removed: [],
  own: [],
  testsAfterTurn: false,
  sendFailures: false,
};

/** A project's checks as Settings shows them. */
export interface ProjectChecks {
  readonly projectId: string;
  /** What runs, found ones first, then the person's own. */
  readonly checks: readonly CheckSpec[];
  /** Found checks the person took out. */
  readonly removed: readonly CheckSpec[];
  readonly config: ChecksConfig;
}

/**
 * `waiting`: in line. `slow`: stopped at its time limit. `stopped`: the thread moved on
 * (its next turn started, it closed) before it ended.
 */
export type CheckStatus = 'waiting' | 'running' | 'passed' | 'failed' | 'slow' | 'stopped';

export interface CheckResult {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly kind: CheckKind;
  readonly tests: boolean;
  readonly status: CheckStatus;
  /** How long it ran; null until it ends. */
  readonly ms: number | null;
  readonly exitCode: number | null;
  /** The folder had not changed since this result was read: it was not run again. */
  readonly reused: boolean;
}

/** The checks of one turn. */
export interface TurnChecks {
  readonly threadId: string;
  readonly turnId: string;
  readonly state: 'running' | 'done' | 'stopped';
  readonly results: readonly CheckResult[];
  /** Tests of the project this turn has not run: one press runs them. */
  readonly testsLeft: number;
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** When its failure was sent to the agent; null until then. */
  readonly sentAt: number | null;
}

export const CHECKS_LIMITS = {
  /** Checks found in one folder's manifest. */
  found: 8,
  ownChecks: 12,
  name: 80,
  command: 2000,
  /** About this many characters of failure output go to the agent; the first errors are kept. */
  messageBudget: 6000,
} as const;

/** A result that says something went wrong. */
export const isBad = (status: CheckStatus): boolean => status === 'failed' || status === 'slow';

export interface ChecksDomain {
  methods: {
    /** The checks of a thread's turns, oldest first. */
    turns: { params: { readonly threadId: string }; result: readonly TurnChecks[] };
    /** The end of what each check of a turn printed, with its colours, by check id. */
    output: {
      params: { readonly threadId: string; readonly turnId: string };
      result: Readonly<Record<string, string>>;
    };
    /**
     * Runs a turn's checks on a press: `tests` adds the tests it has not run; `again` runs
     * every check of the turn again.
     */
    run: {
      params: {
        readonly threadId: string;
        readonly turnId: string;
        readonly which: 'tests' | 'again';
      };
      result: void;
    };
    /** Stops what runs for a thread. */
    stop: { params: { readonly threadId: string }; result: void };
    /** Sends the failures of a turn to the thread's agent (queued by the composer's rule). */
    send: { params: { readonly threadId: string; readonly turnId: string }; result: void };
    /** The message `send` would send. */
    message: {
      params: { readonly threadId: string; readonly turnId: string };
      result: string | null;
    };
    project: { params: { readonly projectId: string }; result: ProjectChecks };
    setProject: {
      params: { readonly projectId: string; readonly config: Partial<ChecksConfig> };
      result: ProjectChecks;
    };
  };
  events: {
    changed: { readonly threadId: string; readonly turnId: string };
    projectChanged: ProjectChecks;
  };
}
