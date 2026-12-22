import { selectionText } from '../../../shared/line-notes';
import type { Attachment } from '../../../shared/sessions';
import { currentStrings } from '../../lib/i18n';
import { activeThread, isDesk, registerMessageTarget } from '../code/workbench';
import { terminalWithKeys } from './actions';
import { pathsAsText, programOf } from './programs';
import { deskData } from './state';
import { deskStrings } from './strings';

/** What a tool reads for something added to its prompt: a path, or lines with where they are. */
export function attachmentText(attachment: Attachment): string {
  return attachment.kind === 'selection'
    ? `${selectionText(attachment)}\n`
    : pathsAsText([attachment.path]);
}

/**
 * "Add to message" in the panel of a project: with a terminal in use, it is added at its prompt,
 * for the person to write around. Nothing is sent. Returns the undo.
 */
export function followMessages(): () => void {
  let undo: (() => void) | null = null;
  let of: string | null = null;
  const put = (text: string): void => {
    programOf(terminalWithKeys()?.id ?? '')?.view.paste(text);
  };
  const focus = (): void => programOf(terminalWithKeys()?.id ?? '')?.view.focus();
  const read = (): void => {
    const context = activeThread.get();
    const terminal = context !== null && isDesk(context) ? terminalWithKeys() : null;
    const running = terminal !== null && terminal.terminalId !== null;
    const next = running && context !== null ? context.threadId : null;
    if (next === of) return;
    undo?.();
    undo = null;
    of = next;
    if (next === null) return;
    undo = registerMessageTarget(next, {
      add: (attachment) => {
        put(attachmentText(attachment));
        focus();
      },
      insertText: put,
      // A program of its own is never sent a line by the app: it waits at the prompt.
      send: (text) => {
        put(text);
        focus();
      },
      focus,
      words: () => ({ add: currentStrings(deskStrings).addToTerminal }),
    });
  };
  read();
  const offs = [activeThread.subscribe(read), deskData.subscribe(read)];
  return () => {
    for (const off of offs) off();
    undo?.();
  };
}
