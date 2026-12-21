/**
 * When a page's load takes the keyboard. Chromium's own focus on every
 * navigation is off for pages (`focusOnNavigation: false` in `tab.ts`): with it,
 * a page loaded by itself (the preview of a turn, its reload at the end of the
 * next one, its new address) took the keys the person was typing elsewhere.
 *
 * A load takes the keyboard as it commits only when the person asked for it
 * (its address, its tab, its own buttons, a link they pressed), or when the page
 * held the keyboard as it began (a link pressed in it): as a page the person
 * opens does. Pure: the tab says what happened, this says when.
 */
export class LoadKeys {
  /** The load under way takes the keyboard as it commits. */
  #onCommit = false;
  /** The load under way has committed: a word that it was asked for, coming after, acts at once. */
  #committed = false;
  /** The keyboard came while the page was off screen: it takes it once placed. */
  #whenPlaced = false;

  /** A load starts; `holding`: the page has the keyboard as it does. */
  started(holding: boolean): void {
    this.#onCommit ||= holding;
    this.#committed = false;
    this.#whenPlaced = false;
  }

  /** The load committed (its page, or its error page): whether the page takes the keyboard now. */
  committed(): boolean {
    this.#committed = true;
    const take = this.#onCommit;
    this.#onCommit = false;
    return take;
  }

  /** The load stopped: a word for it that has not acted is spent. */
  stopped(): void {
    this.#onCommit = false;
  }

  /**
   * The person asked for what the page loads; `loading`: a load is under way.
   * Whether the page takes the keyboard now: its load committed before the word
   * came. Otherwise it takes it as it commits; with nothing loading, never.
   */
  asked(loading: boolean): boolean {
    if (!loading) return false;
    if (this.#committed) return true;
    this.#onCommit = true;
    return false;
  }

  /** The keyboard came while the page was off screen. */
  waitForPlace(): void {
    this.#whenPlaced = true;
  }

  /** The page is placed on screen: whether it takes the keyboard that came while it was off. */
  placed(): boolean {
    const take = this.#whenPlaced;
    this.#whenPlaced = false;
    return take;
  }
}
