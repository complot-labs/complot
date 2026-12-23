/**
 * One terminal of the computer, drawn on the phone as it is there: the same columns and rows, and
 * never a size of its own, because the window may be showing the same program right now. It is
 * drawn whole at the size a cell takes by itself, and its box scales it to the phone's width or
 * lets it be read large.
 */
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Terminal } from '@xterm/xterm';
import {
  acknowledge,
  forgetAcks,
  onExit,
  onInfo,
  onOutput,
  sendInput,
} from '../../renderer/features/terminal/stream';
import { mirrorInlineStyles } from '../../renderer/features/terminal/styles';
import { terminalLook } from '../../renderer/features/terminal/theme';
import { PTY_PROFILE, REFLOW_CURSOR_LINE, type TerminalOutput } from '../../shared/terminal';
import { host } from '../host';

export interface Shape {
  /** Of the screen as it draws itself, in px. */
  readonly width: number;
  readonly height: number;
  readonly line: number;
  /** Lines above the screen. */
  readonly above: number;
}

const FONT_PX = 12;
const LINE = 1.2;
const LINES_KEPT = 2000;

export type SpecialKey =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'enter'
  | 'escape'
  | 'tab'
  | 'interrupt';

const ARROW = { up: 'A', down: 'B', right: 'C', left: 'D' } as const;
const ESC = String.fromCharCode(27);
const PLAIN: Readonly<Partial<Record<SpecialKey, string>>> = {
  enter: '\r',
  escape: ESC,
  tab: '\t',
  interrupt: String.fromCharCode(3),
};

export class Emulator {
  readonly #id: string;
  readonly #term: Terminal;
  readonly #undo: (() => void)[] = [];
  readonly #changed: () => void;
  readonly #failed: (why: unknown) => void;
  #seq = 0;
  /** What was written while its screen is on its way; null: it is here. */
  #early: TerminalOutput[] | null = [];
  #gone = false;

  constructor(
    sessionId: string,
    mount: HTMLElement,
    changed: () => void,
    failed: (why: unknown) => void,
  ) {
    this.#id = sessionId;
    this.#changed = changed;
    this.#failed = failed;
    const look = terminalLook();
    this.#term = new Terminal({
      fontFamily: look.get().monospace,
      fontSize: FONT_PX,
      lineHeight: LINE,
      theme: look.get().colors,
      cursorStyle: 'bar',
      cursorInactiveStyle: 'bar',
      cursorBlink: false,
      disableStdin: true,
      scrollback: LINES_KEPT,
      allowProposedApi: true,
      windowsPty: { ...PTY_PROFILE },
      reflowCursorLine: REFLOW_CURSOR_LINE,
    });
    this.#undo.push(mirrorInlineStyles(mount));
    this.#term.loadAddon(new Unicode11Addon());
    this.#term.unicode.activeVersion = '11';
    this.#term.open(mount);
    // It takes no key and no focus of its own: the page has its own ways to write.
    this.#term.textarea?.setAttribute('tabindex', '-1');
    this.#term.textarea?.setAttribute('inputmode', 'none');
    this.#undo.push(
      look.subscribe(() => {
        this.#term.options.theme = look.get().colors;
      }),
      onOutput(sessionId, (chunk) => this.#take(chunk)),
      onInfo(sessionId, (info) => {
        this.#term.resize(info.cols, info.rows);
        changed();
      }),
      // A cursor says that something still takes what is typed.
      onExit(sessionId, () => this.#term.write(`${ESC}[?25l`)),
      host.onStatus((status) => {
        // The road broke and is back: its whole screen again, as it is now.
        if (status === 'connected') void this.#attach();
        else this.#early = [];
      }),
    );
    if (host.status === 'connected') void this.#attach();
    void this.#measureAgain();
  }

  dispose(): void {
    this.#gone = true;
    host.call('terminal.detach', { id: this.#id }).catch(() => undefined);
    forgetAcks(this.#id);
    for (const undo of this.#undo.splice(0).reverse()) undo();
    this.#term.dispose();
  }

  /** How big it is; null until it was drawn once. */
  shape(): Shape | null {
    const screen = this.#term.element?.querySelector<HTMLElement>('.xterm-screen');
    if (screen === null || screen === undefined || screen.offsetWidth === 0) return null;
    return {
      width: screen.offsetWidth,
      height: screen.offsetHeight,
      line: screen.offsetHeight / this.#term.rows,
      above: this.#term.buffer.active.baseY,
    };
  }

  showFrom(line: number): void {
    if (this.#term.buffer.active.viewportY !== line) this.#term.scrollToLine(line);
  }

  /** The words on its screen, a row at a time. */
  rows(): string[] {
    const buffer = this.#term.buffer.active;
    return Array.from(
      { length: this.#term.rows },
      (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? '',
    );
  }

  press(key: SpecialKey): void {
    if (key === 'up' || key === 'down' || key === 'left' || key === 'right') {
      const application = this.#term.modes.applicationCursorKeysMode;
      this.write(`${ESC}${application ? 'O' : '['}${ARROW[key]}`);
      return;
    }
    this.write(PLAIN[key] ?? '');
  }

  /** Words at the prompt, as a paste where the program knows one: never run by themselves. */
  type(text: string): void {
    const whole = text.replace(/\r?\n/g, '\r');
    const pasted = this.#term.modes.bracketedPasteMode && text.length > 1;
    this.write(pasted ? `${ESC}[200~${whole}${ESC}[201~` : whole);
  }

  write(data: string): void {
    if (data !== '') sendInput(this.#id, data);
  }

  async #attach(): Promise<void> {
    this.#early = [];
    try {
      const { info, snapshot, seq } = await host.call('terminal.attach', { id: this.#id });
      if (this.#gone) return;
      this.#term.reset();
      this.#term.resize(info.cols, info.rows);
      this.#seq = seq;
      await new Promise<void>((done) => this.#term.write(snapshot, done));
      if (this.#gone) return;
      const early = this.#early ?? [];
      this.#early = null;
      for (const chunk of early) this.#take(chunk);
      acknowledge(this.#id, seq);
      this.#changed();
    } catch (error) {
      if (!this.#gone) this.#failed(error);
    }
  }

  /** Measured in another face until the code face was here: once more with it. */
  async #measureAgain(): Promise<void> {
    const { fontFamily } = this.#term.options;
    await document.fonts.load(`${FONT_PX}px ${fontFamily ?? 'monospace'}`).catch(() => undefined);
    if (this.#gone) return;
    this.#term.options.fontFamily = 'monospace';
    this.#term.options.fontFamily = fontFamily ?? 'monospace';
    this.#changed();
  }

  #take(chunk: TerminalOutput): void {
    if (this.#early !== null) {
      this.#early.push(chunk);
      return;
    }
    if (chunk.seq <= this.#seq) return;
    const start = chunk.seq - chunk.data.length;
    if (start > this.#seq) {
      // A slow network left a piece out: its whole screen again.
      void this.#attach();
      return;
    }
    const data = start < this.#seq ? chunk.data.slice(this.#seq - start) : chunk.data;
    this.#seq = chunk.seq;
    this.#term.write(data, () => {
      acknowledge(this.#id, chunk.seq);
      this.#changed();
    });
  }
}
