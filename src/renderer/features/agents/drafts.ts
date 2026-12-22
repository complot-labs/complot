import { type RefObject, useEffect } from 'react';
import { createStore, useStore } from '../../lib/store';
import type { ComposerDraft, ComposerHandle } from '../composer';

/** Drafts of every conversation field, by `draftKey`: the large view's fields keep theirs here too. */
export const conversationDrafts = new Map<string, ComposerDraft>();

interface Begun {
  readonly key: string;
  readonly draft: ComposerDraft;
}

/** Words the app began for the person, until the field they are for has them. */
const begun = createStore<Begun | null>(null);

/**
 * Begins a message in a conversation's field, for the person to end: a field that opens reads it
 * as its draft, and one on screen already is handed it (`useBegunDraft`). Never over words of the
 * person's own.
 */
export function beginDraft(key: string, draft: ComposerDraft): void {
  if (!conversationDrafts.has(key)) conversationDrafts.set(key, draft);
  begun.set({ key, draft });
}

/** The field takes what was begun for it, its caret after the last word, and the keyboard. */
function take({ key, draft }: Begun, field: ComposerHandle | null): void {
  begun.set(null);
  // A field that is not there (its agent is paused) reads its draft when it is.
  if (field === null) return;
  // What was typed a moment ago is in the field and not among the drafts yet.
  const held = field.getDraft();
  const empty = held.text.trim() === '' && held.chips.length === 0;
  if (empty && conversationDrafts.get(key) === draft) field.setDraft(draft);
  field.focus();
}

/**
 * Hands a conversation's field what the app begins for it. After the room is drawn, so a field
 * that was behind another screen can take the keyboard; of two fields of one conversation (the
 * room's, and the one of its agent's computer in front of it) the one in front has it.
 */
export function useBegunDraft(key: string, field: RefObject<ComposerHandle | null>): void {
  const next = useStore(begun);
  useEffect(() => {
    // Read again: the field in front may have taken it in this same moment.
    const now = begun.get();
    if (next !== null && now === next && now.key === key) take(now, field.current);
  }, [next, key, field]);
}
