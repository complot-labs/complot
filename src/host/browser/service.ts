import type { BrowserTab, ProfileId, SiteResponse } from '../../shared/browser';

/**
 * Whether an agent's browser is signed in to the site of this page (a site
 * the person signed in to on that agent's computer). Asked by the browser
 * toolset: on such a site, sending, deleting, buying and account changes
 * always ask the person first.
 */
export type SignedInTest = (profile: ProfileId, url: string) => boolean;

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
  /** One tab as the interface sees it, `null` when it is not open. */
  tab(tabId: string): BrowserTab | null;
  /** Opens a page in an agent's browser already in the person's hands (a sign-in). */
  openHeld(profile: ProfileId, url: string): Promise<BrowserTab>;
  /** The person hands a page back (as from the page's own Hand back). */
  handBack(tabId: string): void;
  /** One GET in an agent's profile, with its own sign-ins; nothing drawn (`engine.fetchIn`). */
  fetchIn(profile: ProfileId, url: string): Promise<SiteResponse>;
  /** Erases one site's sign-in from an agent's profile (`engine.clearSite`). */
  clearSite(
    profile: ProfileId,
    origins: readonly string[],
    domains: readonly string[],
  ): Promise<void>;
  /** Tells the toolset which pages are on a signed-in site. Returns the remover. */
  setSignedIn(test: SignedInTest): () => void;
  /**
   * Keeps "Always allow" for a site in a profile (an approval answered after
   * its call returned). Optional: test doubles leave it out.
   */
  allowSite?(profile: ProfileId, origin: string): Promise<void>;
  /**
   * A purchase allowed after its call returned: its one final action may go on that site in
   * that conversation, once, for a short time. Optional: test doubles leave it out.
   */
  allowSpend?(profile: ProfileId, threadId: string, origin: string): void;
  /** The person stopped an agent: the sites they allowed for its conversations ask again. */
  forgetAllowed?(profile: ProfileId): void;
}
