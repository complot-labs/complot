/**
 * Pages a watch keeps in an agent's browser. A page watch reads one part of a
 * page on a page of its own, opened in the agent's profile (so its sign-ins
 * hold) and never shown as one of the agent's pages: the agent's work and the
 * person's Take over are never touched. A look is one small script run in an
 * isolated world of that page (the page's own scripts cannot see or alter it);
 * a watch that reloads loads the page first.
 *
 * The part is found again the way it was kept (`PagePart`): its selector, then
 * the heading or label that stood before it. When neither finds it, the look
 * says the part is gone, and whether the page now asks to sign in.
 */
import type { EngineTab, ProfileId } from '../../shared/browser';
import type { PagePart } from '../../shared/watch-kinds';
import type { BrowserCore } from './core';

/**
 * Helpers defined in the page's isolated world: how a part is described
 * (`locate`), found again (`find`), found by its words (`byWords`) and read
 * (`textOf`). Only stable marks go into a selector: a generated id or class
 * (digits in a run, a hash, a framework's prefix) would change on the next load.
 */
const HELPERS = String.raw`
const __watch = (() => {
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const generated = (s) =>
    s.length > 40 || /\d{3,}/.test(s) || /^(css|sc|jsx|emotion|svelte|tw|styles?)[-_]/i.test(s) ||
    /^_/.test(s) || /[a-z][A-Z].*\d|\d.*[a-z][A-Z]/.test(s);
  const esc = (s) => (globalThis.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, '\\$&'));
  const quote = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const visible = (el) => el.getClientRects().length > 0;
  const ownText = (el) => norm(Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
  const textOf = (el) => {
    const raw = el.innerText != null && el.innerText !== '' ? el.innerText : (el.textContent || '');
    return String(raw).split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, 4000);
  };
  const step = (node) => {
    const tag = node.tagName.toLowerCase();
    if (node.id && !generated(node.id)) return { sel: '#' + esc(node.id), unique: true };
    for (const attr of ['data-testid', 'data-test', 'data-qa', 'data-watch', 'itemprop', 'aria-label', 'name']) {
      const v = node.getAttribute(attr);
      if (v && v.length < 60 && !generated(v)) return { sel: tag + '[' + attr + '=' + quote(v) + ']', unique: false };
    }
    let sel = tag + Array.from(node.classList).filter((c) => !generated(c)).slice(0, 2).map((c) => '.' + esc(c)).join('');
    const parent = node.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
      if (same.length > 1) sel += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
    }
    return { sel, unique: false };
  };
  const heading = (n) =>
    /^(H[1-6]|LABEL|TH|DT|LEGEND|CAPTION|SUMMARY)$/.test(n.tagName) || n.getAttribute('role') === 'heading';
  const anchorOf = (el) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    walker.currentNode = el;
    let near = null;
    for (let i = 0; i < 400 && walker.previousNode(); i++) {
      const n = walker.currentNode;
      if (n.contains(el)) continue;
      const own = ownText(n);
      if (own.length < 2 || own.length > 80) continue;
      if (heading(n)) return own;
      if (near === null && i < 60) near = own;
    }
    return near;
  };
  const locate = (target) => {
    const el = target.nodeType === 1 ? target : target.parentElement;
    if (!el) return null;
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 7) {
      const s = step(node);
      parts.unshift(s.sel);
      let count = 0;
      try { count = document.querySelectorAll(parts.join(' > ')).length; } catch (e) { count = 0; }
      if (count === 1 || s.unique) break;
      node = node.parentElement;
    }
    const label = norm(el.getAttribute('aria-label')) || anchorOf(el) || norm(textOf(el)).slice(0, 60);
    return { css: parts.join(' > '), anchor: anchorOf(el), tag: el.tagName.toLowerCase(), label: label.slice(0, 80), text: textOf(el) };
  };
  const find = (part) => {
    if (!part.css && !part.anchor) return document.body ? { el: document.body, how: 'page' } : null;
    if (part.css) {
      try {
        const all = document.querySelectorAll(part.css);
        if (all.length > 0) return { el: all[0], how: 'css' };
      } catch (e) {}
    }
    if (part.anchor) {
      const want = norm(part.anchor).toLowerCase();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let mark = null;
      while (walker.nextNode()) {
        const n = walker.currentNode;
        if (ownText(n).toLowerCase() === want) { mark = n; break; }
      }
      if (mark) {
        walker.currentNode = mark;
        while (walker.nextNode()) {
          const n = walker.currentNode;
          if (n.tagName.toLowerCase() === part.tag && !n.contains(mark) && !mark.contains(n)) return { el: n, how: 'anchor' };
        }
      }
    }
    return null;
  };
  const byWords = (words) => {
    const want = norm(words).toLowerCase();
    if (want === '') return null;
    let best = null;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName) || !visible(el)) continue;
      const text = norm(el.innerText).toLowerCase();
      if (!text.includes(want)) continue;
      if (best === null || text.length <= norm(best.innerText).length) best = el;
    }
    return best;
  };
  const signIn = () => Array.from(document.querySelectorAll('input[type=password]')).some(visible);
  return { locate, find, byWords, textOf, signIn };
})();
`;

/** A watch on a whole page reads all of its text. */
export const WHOLE_PART: PagePart = { css: '', anchor: null, tag: 'body', label: '' };

/** The whole page's text, as a look reads it. */
export const WHOLE_TEXT = `(() => { ${HELPERS}; return document.body ? __watch.textOf(document.body) : ''; })()`;

/** Describes the element a reference points at (run on the element: `this`). */
export const LOCATE_ELEMENT = `function () { ${HELPERS}; return __watch.locate(this); }`;

/** Finds the smallest visible element that shows these words and describes it. */
export function locateWords(words: string): string {
  return `(() => { ${HELPERS}; const el = __watch.byWords(${JSON.stringify(words)}); return el ? __watch.locate(el) : null; })()`;
}

/** Reads a part: its text, or that it is gone and whether the page asks to sign in. */
export function readPart(part: PagePart): string {
  return `(() => { ${HELPERS}; const hit = __watch.find(${JSON.stringify(part)}); return { found: hit !== null, how: hit ? hit.how : null, text: hit ? __watch.textOf(hit.el) : '', signIn: __watch.signIn(), url: location.href, title: document.title, ready: document.readyState }; })()`;
}

/** What `locate` gives: the part as kept, and its text now. */
export interface LocatedPart extends PagePart {
  readonly text: string;
}

/** One look at a part. */
export type PartRead =
  | {
      readonly status: 'found';
      readonly text: string;
      readonly url: string;
      readonly title: string;
    }
  | {
      readonly status: 'gone';
      /** The page shows a password field now: it asks to sign in. */
      readonly signIn: boolean;
      readonly url: string;
    }
  | {
      readonly status: 'failed';
      /** Chromium's own name for it, or what went wrong. */
      readonly error: string;
      /** The network is down or the site did not answer (waits; does not count toward a stop). */
      readonly unreachable: boolean;
    };

const LOAD_MS = 30_000;
/** How long a loaded page may take to show the part (a page that draws after it loads). */
const APPEAR_MS = 6000;
const UNREACHABLE =
  /INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_(REFUSED|RESET|CLOSED|TIMED_OUT|FAILED)|ADDRESS_UNREACHABLE|NETWORK_CHANGED|TIMED_OUT|PROXY/;

/**
 * The pages watches keep, and the one script a look runs on each. A page is
 * opened on a watch's first look and closed when the watch closes it.
 */
export class WatchPages {
  readonly #core: BrowserCore;
  /** Isolated world per tab (a navigation or a reload makes a new one). */
  readonly #worlds = new Map<string, number>();

  constructor(core: BrowserCore) {
    this.#core = core;
    core.onTab((tab, tabId) => {
      if (tab === null || tab.loading) this.#worlds.delete(tabId);
    });
  }

  get available(): boolean {
    return this.#core.available;
  }

  /** Opens a watch's own page in an agent's profile, and waits for it to load. */
  async open(profile: ProfileId, url: string, signal: AbortSignal): Promise<string> {
    const tab = await this.#core.open(profile, url, 'watch');
    await this.#loaded(tab.id, signal).catch(() => undefined);
    return tab.id;
  }

  /** Whether a watch's page is still there. */
  has(tabId: string): boolean {
    return this.#core.engineTab(tabId) !== null;
  }

  async close(tabId: string): Promise<void> {
    this.#worlds.delete(tabId);
    if (this.#core.engineTab(tabId) === null) return;
    await this.#core.call('close', { tabId }).catch(() => undefined);
  }

  /** Every watch page the engine still has (a host that restarted left them). */
  leftovers(): string[] {
    return this.#core
      .listSync()
      .filter((tab) => tab.openedBy === 'watch')
      .map((tab) => tab.id);
  }

  /**
   * One look: loads `loadFirst` first when given (a watch that reloads goes
   * back to its own address each time), then reads the part.
   */
  async read(
    tabId: string,
    part: PagePart,
    loadFirst: string | null,
    signal: AbortSignal,
  ): Promise<PartRead> {
    let tab = this.#core.engineTab(tabId);
    if (tab === null) return { status: 'failed', error: 'The page is gone', unreachable: false };
    // A page that crashed, slept or failed to load (the network was down when it loaded itself
    // again) is loaded again: a live page has no one else to bring it back.
    const load =
      loadFirst ??
      (tab.crashed || tab.asleep ? tab.url : tab.error !== null ? tab.error.url : null);
    if (load !== null) {
      this.#worlds.delete(tabId);
      await this.#core.call('navigate', { tabId, url: load });
      tab = await this.#loaded(tabId, signal).catch(() => this.#core.engineTab(tabId));
      if (tab === null) return { status: 'failed', error: 'The page is gone', unreachable: false };
    }
    if (tab.error !== null) {
      return {
        status: 'failed',
        error: tab.error.description,
        unreachable: UNREACHABLE.test(tab.error.description),
      };
    }
    // A page that draws after it loads gets a moment to show the part.
    const until = Date.now() + (load !== null ? APPEAR_MS : 0);
    for (;;) {
      const read = await this.#evaluate<{
        found: boolean;
        text: string;
        signIn: boolean;
        url: string;
        title: string;
      }>(tabId, readPart(part));
      if (read.found) {
        return { status: 'found', text: read.text, url: read.url, title: read.title };
      }
      if (Date.now() >= until || signal.aborted) {
        return { status: 'gone', signIn: read.signIn, url: read.url };
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  async #evaluate<T>(tabId: string, expression: string): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const contextId = await this.#world(tabId);
      try {
        const result = (await this.#core.call('cdp', {
          tabId,
          method: 'Runtime.evaluate',
          params: { expression, contextId, returnByValue: true, awaitPromise: false },
          sessionId: null,
        })) as { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
        if (result.exceptionDetails !== undefined) {
          throw new Error(result.exceptionDetails.text ?? 'The page refused the read');
        }
        return result.result?.value as T;
      } catch (error) {
        this.#worlds.delete(tabId);
        if (attempt === 1) throw error;
      }
    }
    throw new Error('The page is not ready');
  }

  async #world(tabId: string): Promise<number> {
    const known = this.#worlds.get(tabId);
    if (known !== undefined) return known;
    const tree = (await this.#core.call('cdp', {
      tabId,
      method: 'Page.getFrameTree',
      params: null,
      sessionId: null,
    })) as { frameTree: { frame: { id: string } } };
    const created = (await this.#core.call('cdp', {
      tabId,
      method: 'Page.createIsolatedWorld',
      params: {
        frameId: tree.frameTree.frame.id,
        worldName: 'complot-watch',
        grantUniveralAccess: false,
      },
      sessionId: null,
    })) as { executionContextId: number };
    this.#worlds.set(tabId, created.executionContextId);
    return created.executionContextId;
  }

  /** Waits until the tab stops loading (or the time runs out); the tab as it is then. */
  #loaded(tabId: string, signal: AbortSignal): Promise<EngineTab | null> {
    const now = this.#core.engineTab(tabId);
    if (now === null || !now.loading) {
      // A reload may not have started yet: wait for its first change, briefly.
      return new Promise((resolve) => {
        let started = false;
        const off = this.#core.onTab((tab, id) => {
          if (id !== tabId) return;
          if (tab === null) {
            finish(null);
            return;
          }
          if (tab.loading) started = true;
          else if (started) finish(tab);
        });
        const finish = (tab: EngineTab | null): void => {
          off();
          clearTimeout(quick);
          clearTimeout(slow);
          signal.removeEventListener('abort', onAbort);
          resolve(tab);
        };
        const onAbort = () => finish(this.#core.engineTab(tabId));
        signal.addEventListener('abort', onAbort, { once: true });
        const quick = setTimeout(() => {
          if (!started) finish(this.#core.engineTab(tabId));
        }, 1500);
        const slow = setTimeout(() => finish(this.#core.engineTab(tabId)), LOAD_MS);
      });
    }
    return new Promise((resolve) => {
      const off = this.#core.onTab((tab, id) => {
        if (id !== tabId) return;
        if (tab === null || !tab.loading) finish(tab);
      });
      const finish = (tab: EngineTab | null): void => {
        off();
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(tab);
      };
      const onAbort = () => finish(this.#core.engineTab(tabId));
      signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish(this.#core.engineTab(tabId)), LOAD_MS);
    });
  }
}
