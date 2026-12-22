import type { ShortcutDefinition } from '../../lib/shortcuts';
import { boardStrings } from './board/strings';
import { findStrings } from './find/strings';
import { codeStrings } from './strings';

/**
 * The Code section's keys. This file imports no interface code, so the
 * shortcuts registry can list it without pulling the section in; what each
 * key does is installed by the section when it loads (`commands.ts`).
 */
export type CodeKey =
  | 'newThread'
  | 'search'
  | 'focusComposer'
  | 'stop'
  | 'nextThread'
  | 'previousThread'
  /** Words in the conversation on screen. */
  | 'find'
  /** Everything in progress. */
  | 'board'
  /** The next thread that waits for the person. */
  | 'next'
  /** With the position (1 to 9) of a thread in the sidebar. */
  | 'thread';

type KeyHandler = (key: CodeKey, position: number) => void;

let handler: KeyHandler = () => undefined;

export function setCodeKeyHandler(next: KeyHandler): void {
  handler = next;
}

/** A side panel's tab finds in what it shows; the conversation answers everywhere else. */
const inConversation = (): boolean =>
  document.activeElement?.closest('.shell-panel') == null &&
  document.querySelector('.code-stage .th-scroll') !== null;

const jump = (position: number): ShortcutDefinition => ({
  // Ctrl with a digit switches sections: threads take Alt.
  binding: `Alt+${position}`,
  scope: 'code',
  label: (language) => codeStrings[language].goToThread(position),
  run: () => handler('thread', position),
});

export const codeShortcuts = {
  'code.newThread': {
    binding: 'Ctrl+N',
    scope: 'code',
    label: (language) => codeStrings[language].newThread,
    run: () => handler('newThread', 0),
  },
  'code.search': {
    binding: 'Ctrl+Shift+F',
    scope: 'code',
    label: (language) => codeStrings[language].searchThreads,
    run: () => handler('search', 0),
  },
  'code.find': {
    binding: 'Ctrl+F',
    scope: 'code',
    label: (language) => findStrings[language].findHere,
    when: inConversation,
    run: () => handler('find', 0),
  },
  'code.focusComposer': {
    binding: 'Ctrl+L',
    scope: 'code',
    label: (language) => codeStrings[language].focusComposer,
    run: () => handler('focusComposer', 0),
  },
  'code.stop': {
    binding: 'Ctrl+.',
    scope: 'code',
    label: (language) => codeStrings[language].stopTurn,
    run: () => handler('stop', 0),
  },
  'code.nextThread': {
    binding: 'Alt+ArrowDown',
    scope: 'code',
    label: (language) => codeStrings[language].nextThread,
    run: () => handler('nextThread', 0),
  },
  'code.previousThread': {
    binding: 'Alt+ArrowUp',
    scope: 'code',
    label: (language) => codeStrings[language].previousThread,
    run: () => handler('previousThread', 0),
  },
  'code.board': {
    // Beside Alt+1 to Alt+9, which go to one thread each: all of them.
    binding: 'Alt+0',
    scope: 'global',
    label: (language) => boardStrings[language].inProgress,
    run: () => handler('board', 0),
  },
  'code.next': {
    binding: 'Alt+N',
    scope: 'global',
    label: (language) => boardStrings[language].next,
    run: () => handler('next', 0),
  },
  'code.thread1': jump(1),
  'code.thread2': jump(2),
  'code.thread3': jump(3),
  'code.thread4': jump(4),
  'code.thread5': jump(5),
  'code.thread6': jump(6),
  'code.thread7': jump(7),
  'code.thread8': jump(8),
  'code.thread9': jump(9),
} satisfies Record<string, ShortcutDefinition>;
