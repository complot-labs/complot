import type { BrowserTab, ProfileId } from '../../shared/browser';

/** A tab changed (`tab`) or closed (`tab: null`), as the interface hears it. */
export interface BrowserTabEvent {
  readonly tabId: string;
  readonly profile: ProfileId;
  readonly tab: BrowserTab | null;
}

/**
 * The browser as other host domains use it (`ctx.service('browser')`): the
 * agents domain reads whether an agent's browser is in use or waits for the
 * person, and closes (and clears) an agent's profile when it is deleted.
 */
export interface BrowserService {
  /** Pages open only inside the app (not in unit tests or scripts without it). */
  readonly available: boolean;
  /** The tabs of a profile, as the interface sees them (held, take-over request, agent). */
  tabs(profile: ProfileId): readonly BrowserTab[];
  /** Every tab change and close. Returns the remover. */
  subscribe(listener: (event: BrowserTabEvent) => void): () => void;
  /** Closes one tab; a tab that is gone already is not an error. */
  close(tabId: string): Promise<void>;
  /** Closes every tab of an agent's profile; with `clear`, erases its logins and site data too. */
  closeProfile(profile: ProfileId, options: { readonly clear: boolean }): Promise<void>;
}
