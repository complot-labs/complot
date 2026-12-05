import type { SendKey } from '../../../../shared/composer';

/**
 * What a key press means in the editor. Everything not listed here is left to
 * the browser (moving the caret, selecting) or arrives as an input event.
 */

export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  /** An input method is composing: every key belongs to it. */
  readonly isComposing: boolean;
  /** 229 is what a key reports while an input method holds it. */
  readonly keyCode?: number;
}

export interface KeyContext {
  readonly sendKey: SendKey;
  /** Nothing in the editor: no text and no chip. */
  readonly empty: boolean;
  /** The `@` or `/` menu is showing. */
  readonly menuOpen: boolean;
  /** The editor shows an earlier message brought back with Up. */
  readonly recalling: boolean;
  readonly caretOnFirstLine: boolean;
  readonly caretOnLastLine: boolean;
  /** The selection is exactly one folded paste. */
  readonly foldedSelected: boolean;
}

export type KeyIntent =
  | 'send'
  | 'newline'
  | 'menuNext'
  | 'menuPrev'
  | 'menuAccept'
  | 'menuClose'
  | 'recallPrev'
  | 'recallNext'
  | 'expand'
  | 'undo'
  | 'redo'
  | 'blur';

export function keyIntent(event: KeyInput, context: KeyContext): KeyIntent | null {
  // Enter that confirms a composition must never send.
  if (event.isComposing || event.keyCode === 229) return null;
  const mod = event.ctrlKey || event.metaKey;
  const bare = !mod && !event.altKey && !event.shiftKey;

  if (context.menuOpen) {
    if (event.key === 'ArrowDown' && bare) return 'menuNext';
    if (event.key === 'ArrowUp' && bare) return 'menuPrev';
    if ((event.key === 'Enter' || event.key === 'Tab') && bare) return 'menuAccept';
    if (event.key === 'Escape') return 'menuClose';
  }

  switch (event.key) {
    case 'Enter': {
      if (event.altKey) return null;
      if (mod) return 'send';
      if (context.foldedSelected && !event.shiftKey) return 'expand';
      const sends = context.sendKey === 'enter' ? !event.shiftKey : event.shiftKey;
      return sends ? 'send' : 'newline';
    }
    case 'Escape':
      return bare ? 'blur' : null;
    case 'ArrowUp':
      if (!bare) return null;
      return context.empty || (context.recalling && context.caretOnFirstLine) ? 'recallPrev' : null;
    case 'ArrowDown':
      if (!bare) return null;
      return context.recalling && context.caretOnLastLine ? 'recallNext' : null;
    case 'z':
    case 'Z':
      if (!mod || event.altKey) return null;
      return event.shiftKey ? 'redo' : 'undo';
    case 'y':
    case 'Y':
      return mod && !event.altKey && !event.shiftKey ? 'redo' : null;
    default:
      return null;
  }
}

/** The next index of a list that wraps at both ends; -1 when the list is empty. */
export function stepIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  return (((index + delta) % count) + count) % count;
}

/** Walking the earlier messages with Up and Down. `index` counts back from the newest; -1 is the draft. */
export function recallStep(index: number, direction: 'prev' | 'next', count: number): number {
  if (direction === 'prev') return Math.min(count - 1, index + 1);
  return Math.max(-1, index - 1);
}
