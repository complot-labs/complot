import { FitAddon } from '@xterm/addon-fit';
import { type ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { RpcError } from '../../../shared/rpc/errors';
import { PTY_PROFILE, type TerminalInfo, type TerminalOutput } from '../../../shared/terminal';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { FIND_HIGHLIGHT_LIMIT, findDecorations } from './find';
import { filePathLinks } from './links';
import { silenceQueries } from './queries';
import { acknowledge, forgetAcks, onExit, onInfo, onOutput, sendInput } from './stream';
import { mirrorInlineStyles } from './styles';
import type { TerminalLook } from './theme';
import { acquireContext, markHidden, releaseContext } from './webgl';

export interface ViewSettings {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly cursorStyle: 'bar' | 'block' | 'underline';
  readonly scrollback: number;
  readonly copyOnSelect: boolean;
  readonly rightClickPaste: boolean;
  readonly bell: 'off' | 'visual';
}

export interface ViewText {
  readonly unavailable: string;
}

export interface ViewCallbacks {
  onInfo?(info: TerminalInfo): void;
  onExit?(exitCode: number | null): void;
  onTitle?(title: string): void;
  /** What a find matched: after each step, and again when the output or the size changed. */
  onFindResults?(results: ISearchResultChangeEvent): void;
}

export interface TerminalSearchOptions {
  readonly caseSensitive?: boolean;
  readonly wholeWord?: boolean;
  readonly regex?: boolean;
}

/** A hidden view keeps its stream this long before it detaches (tab switches stay cheap). */
const DETACH_AFTER_MS = 10_000;
const BELL_MS = 150;

/**
 * One xterm bound to one host session. Attaches with a snapshot, streams with
 * acknowledgements, fits without storms, stops drawing and detaches when it is
 * not on screen, and follows the Windows copy/paste conventions.
 */
let measure: CanvasRenderingContext2D | null | undefined;

/**
 * xterm's line height multiplies the measured character height (the font's
 * ascent plus descent, the way xterm measures it), not the font size: this
 * turns the setting's pixels into that factor.
 */
function lineHeightFactor(family: string, fontSize: number, linePx: number): number {
  if (measure === undefined) measure = document.createElement('canvas').getContext('2d');
  const fallback = Math.max(1, linePx / fontSize);
  if (measure === null) return fallback;
  measure.font = `${fontSize}px ${family}`;
  const metrics = measure.measureText('W');
  const height = Math.ceil(metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent);
  return height > 0 ? Math.max(1, (linePx + 0.01) / height) : fallback;
}

export class TerminalController {
  readonly #id: string;
  readonly #root: HTMLElement;
  readonly #mount: HTMLElement;
  readonly #term: Terminal;
  readonly #fit = new FitAddon();
  readonly #search = new SearchAddon({ highlightLimit: FIND_HIGHLIGHT_LIMIT });
  /** What is being looked for, so the marks can be drawn again in a new look. */
  #finding: { readonly term: string; readonly options: TerminalSearchOptions } | null = null;
  readonly #disposers: (() => void)[] = [];
  #settings: ViewSettings;
  #look: TerminalLook;
  #text: ViewText;
  #callbacks: ViewCallbacks;
  #info: TerminalInfo | null = null;
  /** Stream position the screen has reached. */
  #seq = 0;
  #attached = false;
  #attaching: TerminalOutput[] | null = null;
  #gone = false;
  #shown = false;
  #detachTimer: number | undefined;
  #fitFrame: number | undefined;
  #webgl: WebglAddon | null = null;
  /** Last size the host applied, and the one being sent. */
  #applied: { cols: number; rows: number } | null = null;
  #sending = false;
  #wanted: { cols: number; rows: number } | null = null;
  #copyTimer: number | undefined;
  #disposed = false;

  constructor(
    root: HTMLElement,
    mount: HTMLElement,
    sessionId: string,
    settings: ViewSettings,
    look: TerminalLook,
    text: ViewText,
    callbacks: ViewCallbacks,
  ) {
    this.#id = sessionId;
    this.#root = root;
    this.#mount = mount;
    this.#settings = settings;
    this.#look = look;
    this.#text = text;
    this.#callbacks = callbacks;
    this.#term = new Terminal({
      ...this.#fontOptions(settings),
      cursorStyle: settings.cursorStyle,
      cursorInactiveStyle: 'outline',
      cursorBlink: false,
      scrollback: settings.scrollback,
      theme: look.colors,
      allowProposedApi: true,
      windowsPty: { ...PTY_PROFILE },
      rightClickSelectsWord: false,
      smoothScrollDuration: 0,
      fastScrollSensitivity: 5,
    });
    const term = this.#term;
    this.#disposers.push(mirrorInlineStyles(mount));
    term.loadAddon(this.#fit);
    term.loadAddon(this.#search);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        if (event.ctrlKey || event.metaKey) window.open(uri, '_blank', 'noopener,noreferrer');
      }),
    );
    const links = term.registerLinkProvider(
      filePathLinks(term, {
        base: () => this.#info?.currentCwd ?? this.#info?.cwd ?? null,
        onError: (error) => reportError('error', error),
      }),
    );
    this.#disposers.push(() => links.dispose());
    this.#disposers.push(silenceQueries(term));
    term.open(mount);
    this.#whenFontLoaded();

    term.attachCustomKeyEventHandler((event) => this.#onKey(event));
    const input = term.onData((data) => {
      if (this.#attached && !this.#gone) sendInput(this.#id, data);
    });
    const binary = term.onBinary((data) => {
      if (this.#attached && !this.#gone) sendInput(this.#id, data);
    });
    const title = term.onTitleChange((value) => this.#callbacks.onTitle?.(value));
    const found = this.#search.onDidChangeResults((results) =>
      this.#callbacks.onFindResults?.(results),
    );
    const bell = term.onBell(() => this.#ring());
    const selection = term.onSelectionChange(() => this.#onSelection());
    this.#disposers.push(() => {
      input.dispose();
      binary.dispose();
      title.dispose();
      found.dispose();
      bell.dispose();
      selection.dispose();
    });

    const contextMenu = (event: MouseEvent) => this.#onContextMenu(event);
    root.addEventListener('contextmenu', contextMenu);
    this.#disposers.push(() => root.removeEventListener('contextmenu', contextMenu));

    const resize = new ResizeObserver(() => this.#scheduleFit());
    resize.observe(mount);
    this.#disposers.push(() => resize.disconnect());

    this.#disposers.push(onOutput(this.#id, (chunk) => this.#onOutput(chunk)));
    this.#disposers.push(
      onInfo(this.#id, (info) => {
        this.#info = info;
        this.#callbacks.onInfo?.(info);
      }),
    );
    this.#disposers.push(onExit(this.#id, (exitCode) => this.#onExit(exitCode)));
    let wasConnected = host.status === 'connected';
    this.#disposers.push(
      host.onStatus((status) => {
        // A restarted host: attach again (the session may be gone with it).
        if (status === 'connected' && !wasConnected && this.#attached) {
          this.#attached = false;
          if (this.#shown) void this.#attach();
        }
        wasConnected = status === 'connected';
      }),
    );
  }

  get terminal(): Terminal {
    return this.#term;
  }

  // ------------------------------------------------------------- inputs from React

  setShown(shown: boolean): void {
    if (this.#disposed || shown === this.#shown) return;
    this.#shown = shown;
    if (shown) {
      window.clearTimeout(this.#detachTimer);
      this.#detachTimer = undefined;
      this.#enableWebgl();
      if (!this.#attached && this.#attaching === null && !this.#gone) void this.#attach();
      this.#scheduleFit();
      this.#term.refresh(0, this.#term.rows - 1);
    } else {
      markHidden(this);
      window.clearTimeout(this.#detachTimer);
      this.#detachTimer = window.setTimeout(() => this.#detach(), DETACH_AFTER_MS);
    }
  }

  setSettings(settings: ViewSettings): void {
    const previous = this.#settings;
    this.#settings = settings;
    const options = this.#term.options;
    if (
      previous.fontFamily !== settings.fontFamily ||
      previous.fontSize !== settings.fontSize ||
      previous.lineHeight !== settings.lineHeight
    ) {
      this.#applyFont();
    }
    if (previous.cursorStyle !== settings.cursorStyle) options.cursorStyle = settings.cursorStyle;
    if (previous.scrollback !== settings.scrollback) options.scrollback = settings.scrollback;
  }

  setLook(look: TerminalLook): void {
    const previous = this.#look;
    this.#look = look;
    if (previous.colors !== look.colors) this.#term.options.theme = look.colors;
    // The marks of a find were drawn in the old colors: drawn again, on the same match.
    if (previous.find !== look.find && this.#finding !== null) {
      const { term, options } = this.#finding;
      this.#search.clearDecorations();
      this.#search.findNext(term, this.#searchOptions(options, true));
    }
    if (previous.monospace !== look.monospace && this.#settings.fontFamily.trim() === '') {
      this.#applyFont();
    }
  }

  setText(text: ViewText): void {
    this.#text = text;
  }

  setCallbacks(callbacks: ViewCallbacks): void {
    this.#callbacks = callbacks;
  }

  focus(): void {
    this.#term.focus();
  }

  /**
   * With the marks of every match, the library counts them (`onFindResults`) and keeps
   * counting while the output changes, until `clearSearch`.
   */
  #searchOptions(options: TerminalSearchOptions, incremental: boolean) {
    const colors = this.#look.find;
    return {
      ...options,
      incremental,
      ...(colors === null ? {} : { decorations: findDecorations(colors) }),
    };
  }

  findNext(term: string, options: TerminalSearchOptions = {}): boolean {
    this.#finding = { term, options };
    return this.#search.findNext(term, this.#searchOptions(options, false));
  }

  findPrevious(term: string, options: TerminalSearchOptions = {}): boolean {
    this.#finding = { term, options };
    return this.#search.findPrevious(term, this.#searchOptions(options, false));
  }

  clearSearch(): void {
    this.#finding = null;
    this.#search.clearDecorations();
    this.#term.clearSelection();
  }

  /** The selected text; empty when nothing is selected. */
  selection(): string {
    return this.#term.getSelection();
  }

  /** Empties this view's scrollback and screen, keeping the line the prompt is on (`terminal.clear` does the same for the session). */
  clear(): void {
    this.#term.clear();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    window.clearTimeout(this.#detachTimer);
    window.clearTimeout(this.#copyTimer);
    if (this.#fitFrame !== undefined) cancelAnimationFrame(this.#fitFrame);
    if (this.#attached) host.call('terminal.detach', { id: this.#id }).catch(() => undefined);
    forgetAcks(this.#id);
    this.#releaseWebgl();
    for (const dispose of this.#disposers.splice(0).reverse()) dispose();
    this.#term.dispose();
  }

  // ------------------------------------------------------------- stream

  async #attach(): Promise<void> {
    if (this.#disposed) return;
    this.#attaching = [];
    try {
      const { info, snapshot, seq } = await host.call('terminal.attach', { id: this.#id });
      if (this.#disposed) return;
      this.#info = info;
      this.#callbacks.onInfo?.(info);
      this.#applied = { cols: info.cols, rows: info.rows };
      this.#term.reset();
      this.#seq = seq;
      this.#term.write(snapshot);
      const early = this.#attaching ?? [];
      this.#attaching = null;
      this.#attached = true;
      for (const chunk of early) this.#onOutput(chunk);
      acknowledge(this.#id, seq);
      if (info.status === 'exited') this.#onExit(info.exitCode);
      this.#scheduleFit();
    } catch (error) {
      this.#attaching = null;
      if (this.#disposed) return;
      if (error instanceof RpcError && error.code === 'terminal.not_found') {
        this.#gone = true;
        this.#term.write(`\r\n\x1b[2m${this.#text.unavailable}\x1b[22m\r\n`);
      } else {
        reportError('error', error);
      }
    }
  }

  #detach(): void {
    this.#detachTimer = undefined;
    if (this.#shown || !this.#attached) return;
    this.#attached = false;
    host.call('terminal.detach', { id: this.#id }).catch(() => undefined);
    forgetAcks(this.#id);
    this.#releaseWebgl();
  }

  #onOutput(chunk: TerminalOutput): void {
    if (this.#attaching !== null) {
      this.#attaching.push(chunk);
      return;
    }
    if (!this.#attached || chunk.seq <= this.#seq) return;
    const start = chunk.seq - chunk.data.length;
    const data = start < this.#seq ? chunk.data.slice(this.#seq - start) : chunk.data;
    this.#seq = chunk.seq;
    const seq = chunk.seq;
    this.#term.write(data, () => acknowledge(this.#id, seq));
  }

  // The view writes no words of its own when the process ends: whoever shows it says so once,
  // beside the way to start it again (the side panel's foot). It only puts the cursor away:
  // a cursor says the shell still takes what is typed.
  #onExit(exitCode: number | null): void {
    this.#term.write('\x1b[?25l');
    this.#callbacks.onExit?.(exitCode);
  }

  // ------------------------------------------------------------- size

  /**
   * The design's code face is a web font: if it was not loaded when xterm
   * measured its cells, measure again once it is (switching the family away
   * and back is what makes xterm re-measure).
   */
  #whenFontLoaded(): void {
    const { fontFamily, fontSize } = this.#term.options;
    if (fontFamily === undefined || document.fonts.check(`${fontSize}px ${fontFamily}`)) return;
    document.fonts
      .load(`${fontSize}px ${fontFamily}`)
      .then(() => {
        if (this.#disposed || this.#term.options.fontFamily !== fontFamily) return;
        const options = this.#term.options;
        options.lineHeight = this.#fontOptions(this.#settings).lineHeight;
        options.fontFamily = 'monospace';
        options.fontFamily = fontFamily;
        this.#scheduleFit();
      })
      .catch(() => undefined);
  }

  #fontOptions(settings: ViewSettings) {
    const fontSize = settings.fontSize;
    const fontFamily =
      settings.fontFamily.trim() === '' ? this.#look.monospace : settings.fontFamily;
    return {
      fontFamily,
      fontSize,
      lineHeight: lineHeightFactor(fontFamily, fontSize, settings.lineHeight),
    };
  }

  #applyFont(): void {
    Object.assign(this.#term.options, this.#fontOptions(this.#settings));
    this.#whenFontLoaded();
    this.#scheduleFit();
  }

  #scheduleFit(): void {
    if (!this.#shown || this.#fitFrame !== undefined) return;
    this.#fitFrame = requestAnimationFrame(() => {
      this.#fitFrame = undefined;
      this.#fitNow();
    });
  }

  #fitNow(): void {
    if (!this.#shown || this.#disposed) return;
    if (this.#mount.clientWidth === 0 || this.#mount.clientHeight === 0) return;
    const proposed = this.#fit.proposeDimensions();
    if (
      proposed === undefined ||
      !Number.isFinite(proposed.cols) ||
      !Number.isFinite(proposed.rows)
    ) {
      return;
    }
    const cols = Math.max(2, Math.min(1000, proposed.cols));
    const rows = Math.max(1, Math.min(500, proposed.rows));
    if (cols !== this.#term.cols || rows !== this.#term.rows) this.#term.resize(cols, rows);
    this.#sendSize(cols, rows);
  }

  /** One resize in flight at a time; only the latest size is sent, never one the host already has. */
  #sendSize(cols: number, rows: number): void {
    this.#wanted = { cols, rows };
    if (this.#sending || !this.#attached || this.#gone) return;
    const applied = this.#applied;
    if (applied !== null && applied.cols === cols && applied.rows === rows) return;
    this.#sending = true;
    host
      .call('terminal.resize', { id: this.#id, cols, rows })
      .then((size) => {
        this.#applied = size;
      })
      .catch(() => undefined)
      .finally(() => {
        this.#sending = false;
        const wanted = this.#wanted;
        if (wanted !== null && !this.#disposed) this.#sendSize(wanted.cols, wanted.rows);
      });
  }

  // ------------------------------------------------------------- drawing

  #enableWebgl(): void {
    if (this.#webgl !== null) {
      acquireContext(this, () => this.#releaseWebgl());
      return;
    }
    if (!acquireContext(this, () => this.#releaseWebgl())) return;
    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => this.#releaseWebgl());
      this.#term.loadAddon(addon);
      this.#webgl = addon;
    } catch {
      // No WebGL here: the DOM renderer draws.
      releaseContext(this);
    }
  }

  #releaseWebgl(): void {
    const addon = this.#webgl;
    this.#webgl = null;
    releaseContext(this);
    if (addon !== null) {
      try {
        addon.dispose();
      } catch {
        // already lost
      }
    }
  }

  #ring(): void {
    if (this.#settings.bell !== 'visual') return;
    this.#root.dataset.bell = '';
    window.setTimeout(() => delete this.#root.dataset.bell, BELL_MS);
  }

  // ------------------------------------------------------------- clipboard and keys

  #copySelection(): void {
    const text = this.#term.getSelection();
    if (text === '') return;
    navigator.clipboard.writeText(text).catch((error: unknown) => reportError('error', error));
  }

  #paste(): void {
    navigator.clipboard
      .readText()
      .then((text) => {
        if (text !== '') this.#term.paste(text);
      })
      .catch((error: unknown) => reportError('error', error));
  }

  #onSelection(): void {
    if (!this.#settings.copyOnSelect) return;
    window.clearTimeout(this.#copyTimer);
    this.#copyTimer = window.setTimeout(() => {
      if (this.#term.hasSelection()) this.#copySelection();
    }, 120);
  }

  #onContextMenu(event: MouseEvent): void {
    if (!this.#settings.rightClickPaste) return;
    event.preventDefault();
    if (this.#term.hasSelection()) {
      this.#copySelection();
      this.#term.clearSelection();
    } else {
      this.#paste();
    }
    this.#term.focus();
  }

  /** Windows conventions. Returning false keeps the key from the shell. */
  #onKey(event: KeyboardEvent): boolean {
    if (event.type !== 'keydown') return true;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    // Ctrl+C copies when there is a selection; otherwise it interrupts.
    if (ctrl && key === 'c' && (event.shiftKey || this.#term.hasSelection())) {
      this.#copySelection();
      if (!event.shiftKey) this.#term.clearSelection();
      event.preventDefault();
      return false;
    }
    if (ctrl && key === 'insert') {
      this.#copySelection();
      event.preventDefault();
      return false;
    }
    // Ctrl+V, Ctrl+Shift+V and Shift+Insert: the browser's own paste event
    // reaches xterm, which brackets multi-line pastes when the shell asks.
    if ((ctrl && key === 'v') || (event.shiftKey && !event.ctrlKey && key === 'insert')) {
      return false;
    }
    return true;
  }
}
