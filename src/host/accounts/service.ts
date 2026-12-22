import type { ProviderLimits } from '../../shared/sessions';

/**
 * What the accounts domain offers the other host domains: the account a new thread starts with,
 * set by whoever creates it, before its first message (the code screen's account pick).
 */
export interface AccountsService {
  /**
   * Throws when the account cannot start a thread of the tool: an added account that was
   * removed, or one of another tool. Asked before the thread is made, so none is left behind.
   */
  check(providerId: string, homeId: string): void;
  /** The thread starts with this account. Throws once the thread has begun. */
  choose(threadId: string, homeId: string): void;
  /**
   * What a tool's process needs in its environment to run on the account in use now, as a thread's
   * does each time it starts; empty for the tool's own. Absent in tests that need none.
   */
  environment?(providerId: string): Readonly<Record<string, string>>;
  /**
   * The plan usage of the tool's account in use when it is an added one (`null`: not read yet);
   * `undefined` when it is the tool's own (the sessions' own figure is the one).
   */
  limitsInUse?(providerId: string): ProviderLimits | null | undefined;
  /** Hears when an account in use, or an added account's usage, changes. Returns the remover. */
  onInUseChanged?(listener: () => void): () => void;
}
