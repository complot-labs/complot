import { FitAddon } from '@xterm/addon-fit';
import { type ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { RpcError } from '../../../shared/rpc/errors';
import {
  PTY_PROFILE,
  REFLOW_CURSOR_LINE,
  type TerminalInfo,
  type TerminalOutput,
} from '../../../shared/terminal';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { FIND_HIGHLIGHT_LIMIT, findDecorations } from './find';
import { filePathLinks } from './links';
import { lineHeightFactor } from './measure';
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
  /** Its program's first words are on the screen: said once to whoever shows it. */
  onWords?(): void;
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
/** One of the Terminals view, several of which come back at once, keeps it longer. */
const DETACH_KEPT_MS = 60_000;

/**
 * Terminals that attach at once are read one after the other: each snapshot is parsed whole in
 * frames of its own, and no frame waits for all of them. The one with the keys goes first.
 */
const attaching: { readonly first: boolean; readonly run: () => Promise<void> }[] = [];
let busy = false;

async function attachInTurn(first: boolean, run: () => Promise<void>): Promise<void> {
  if (first) attaching.unshift({ first, run });
  else attaching.push({ first, run });
  if (busy) return;
  busy = true;
  // The rest of the frame may bring more of them, and among them the one that goes first.
  await Promise.resolve();
  for (let next = attaching.shift(); next !== undefined; next = attaching.shift()) await next.run();
  busy = false;
}
const BELL_MS = 150;

/**
 * One xterm bound to one host session. Attaches with a snapshot, streams with
 * acknowledgements, fits without storms, stops drawing and detaches when it is
 * not on screen, and follows the Windows copy/paste conventions.
 */
export class TerminalController {
  readonly #id: string;
  #root: HTMLElement;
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
  /** Typed before the session was attached. */
  #typed = '';
  #shown = false;
  /** Its box is not changing size: only then is it fitted to it. */
  #settled = true;
  /** Its program is over and what it drew is what there is: nothing is asked of the host again. */
  #last = false;
  /** Its emulator holds the session's screen, up to `#seq`. */
  #drawn = false;
  /** Some words were seen on its screen. */
  #worded = false;
  /** How long it keeps its stream out of sight. */
  #detachAfter = DETACH_AFTER_MS;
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
      reflowCursorLine: REFLOW_CURSOR_LINE,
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
    const input = term.onData((data) => this.#send(data));
    const binary = term.onBinary((data) => this.#send(data));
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

    root.addEventListener('contextmenu', this.#contextMenu);
    this.#disposers.push(() => this.#root.removeEventListener('contextmenu', this.#contextMenu));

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
          if (this.#shown && !this.#last) void this.#attach();
        }
        wasConnected = status === 'connected';
      }),
    );
  }

  get terminal(): Terminal {
    return this.#term;
  }

  // ------------------------------------------------------------- inputs from React

  /** Shows the same terminal in another place: its screen, its selection and its scroll go with it. */
  moveTo(root: HTMLElement): void {
    this.#root.removeEventListener('contextmenu', this.#contextMenu);
    delete this.#root.dataset.bell;
    this.#root = root;
    root.append(this.#mount);
    root.addEventListener('contextmenu', this.#contextMenu);
  }

  /** While its box changes size nothing is fitted; once it has settled, once. */
  setSettled(settled: boolean): void {
    if (settled === this.#settled) return;
    this.#settled = settled;
    if (settled) this.#fitNow();
  }

  /** Where several terminals are on screen, only the one with the keys draws a cursor. */
  setIdleCursor(drawn: boolean): void {
    this.#term.options.cursorInactiveStyle = drawn ? 'outline' : 'none';
  }

  /** It is one of several that leave and come back together. */
  setKept(kept: boolean): void {
    this.#detachAfter = kept ? DETACH_KEPT_MS : DETACH_AFTER_MS;
  }

  /** Its program ended: the screen it left stays as it is. */
  setLast(last: boolean): void {
    this.#last = last;
    if (last) window.clearTimeout(this.#detachTimer);
  }

  setShown(shown: boolean): void {
    if (this.#disposed || shown === this.#shown) return;
    this.#shown = shown;
    if (shown) {
      window.clearTimeout(this.#detachTimer);
      this.#detachTimer = undefined;
      this.#enableWebgl();
      const drawn = this.#last && this.#seq > 0;
      if (!this.#attached && this.#attaching === null && !this.#gone && !drawn) void this.#attach();
      this.#scheduleFit();
      this.#term.refresh(0, this.#term.rows - 1);
    } else {
      markHidden(this);
      window.clearTimeout(this.#detachTimer);
      this.#detachTimer = window.setTimeout(
        () => (this.#last ? this.#releaseWebgl() : this.#detach()),
        this.#detachAfter,
      );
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
    if (this.#worded) callbacks.onWords?.();
  }

  /** Looks for the first words after each writing, until there are some. */
  #lookForWords(): void {
    if (this.#worded || this.#disposed) return;
    const buffer = this.#term.buffer.active;
    for (let y = 0; y < buffer.length && !this.#worded; y++) {
      this.#worded = buffer.getLine(y)?.translateToString(true).trim() !== '';
    }
    if (this.#worded) this.#callbacks.onWords?.();
  }

  focus(): void {
    this.#term.focus();
  }

  /** Text put at the prompt as a paste: a program that asks for it gets it bracketed, never run. */
  paste(text: string): void {
    this.#term.paste(text);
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

  /** What is typed on the way in waits for the session: its first letters are not lost. */
  #send(data: string): void {
    if (this.#gone) return;
    if (this.#attached) sendInput(this.#id, data);
    else if (this.#shown && !this.#last) this.#typed += data;
  }

  #attach(): Promise<void> {
    this.#attaching = [];
    const keys = this.#root.contains(document.activeElement);
    return attachInTurn(keys, () => this.#attachNow());
  }

  async #attachNow(): Promise<void> {
    if (this.#disposed) return;
    try {
      const { info, snapshot, seq } = await host.call('terminal.attach', { id: this.#id });
      if (this.#disposed) return;
      this.#info = info;
      this.#callbacks.onInfo?.(info);
      this.#applied = { cols: info.cols, rows: info.rows };
      // Nothing was written since it was let go: what it shows is the session's screen already.
      if (this.#drawn && seq === this.#seq) this.#term.refresh(0, this.#term.rows - 1);
      else {
        this.#term.reset();
        this.#seq = seq;
        await new Promise<void>((done) => this.#term.write(snapshot, done));
        if (this.#disposed) return;
        this.#drawn = true;
        this.#lookForWords();
      }
      const early = this.#attaching ?? [];
      this.#attaching = null;
      this.#attached = true;
      for (const chunk of early) this.#onOutput(chunk);
      acknowledge(this.#id, seq);
      const typed = this.#typed;
      this.#typed = '';
      if (typed !== '' && info.status !== 'exited') sendInput(this.#id, typed);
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
    this.#term.write(data, () => {
      acknowledge(this.#id, seq);
      this.#lookForWords();
    });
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
    if (!this.#shown || !this.#settled || this.#fitFrame !== undefined) return;
    this.#fitFrame = requestAnimationFrame(() => {
      this.#fitFrame = undefined;
      this.#fitNow();
    });
  }

  #fitNow(): void {
    if (!this.#shown || !this.#settled || this.#disposed) return;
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
    if (addon === null) return;
    const canvases = [...this.#mount.querySelectorAll('canvas')];
    try {
      addon.dispose();
    } catch {
      // already lost
    }
    // The window has room for a few contexts, and one that is only dropped keeps its place until
    // memory is collected: this one gives it back now.
    for (const canvas of canvases) {
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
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

  readonly #contextMenu = (event: MouseEvent): void => {
    if (!this.#settings.rightClickPaste) return;
    event.preventDefault();
    if (this.#term.hasSelection()) {
      this.#copySelection();
      this.#term.clearSelection();
    } else {
      this.#paste();
    }
    this.#term.focus();
  };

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
