/**
 * The welcome screen: shown once, on the first run, and again from Settings ›
 * About. It never installs anything, never signs anyone in, and looks for
 * repositories on the disk only when the person asks it to.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`.
 */
import { flag } from './setting';

export const onboardingSettings = {
  /** The person finished or skipped the welcome screen. */
  done: flag(false),
};

/** A repository found where people usually keep them. */
export interface FoundRepository {
  readonly path: string;
  /** The folder's name. */
  readonly name: string;
  /** When its history last changed, for the order. */
  readonly changedAt: number;
}

export interface OnboardingDomain {
  methods: {
    /** The system's folder dialog; `null` when the person cancels. */
    pickFolder: { params: undefined; result: string | null };
    /**
     * Looks for git repositories in the usual folders of the person's home
     * (two levels deep), newest first. Only when the person asks.
     */
    scan: { params: undefined; result: readonly FoundRepository[] };
    /**
     * Opens a PowerShell window in the home folder, for the person to run a
     * command they copied. Nothing is typed into it.
     */
    openTerminal: { params: undefined; result: void };
  };
  events: Record<string, never>;
}
