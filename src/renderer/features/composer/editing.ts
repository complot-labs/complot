import { mediaKindOf } from '../../../shared/media';
import type { Attachment } from '../../../shared/sessions';
import { noteLabel } from './attachments';
import {
  caret,
  chipsDoc,
  type Doc,
  insertChips,
  isBlankDoc,
  joinAttached,
  newChipId,
  replaceRange,
  SLOT,
  textDoc,
  toDraft,
} from './editor/doc';
import type { ComposerChip, ComposerDraft, DraftEdit, NoteChip } from './types';

/**
 * A message taken up again: one already sent, or one that waits in the queue. It fills the box
 * as it was written, and the draft it took the place of comes back when the edit is sent or
 * dropped. Nothing here touches the page.
 */

type Selection = Extract<Attachment, { kind: 'selection' }>;

const PATH_CHAR = /[\w./\\-]/;
const WORD_CHAR = /\w/;

/** Where `label` stands in the text as words of its own, from `from` on; -1 when it does not. */
function placeOf(text: string, label: string, from: number): number {
  for (let at = text.indexOf(label, from); at !== -1; at = text.indexOf(label, at + 1)) {
    const before = text[at - 1];
    const after = text[at + label.length];
    if (before !== undefined && PATH_CHAR.test(before)) continue;
    if (after !== undefined && WORD_CHAR.test(after)) continue;
    return at;
  }
  return -1;
}

/**
 * The message as the box held it: the reverse of `toMessage`. Its files and pictures are the
 * row's again, and their names, which a send leaves at the start of the text, leave it; a note
 * stands where its place was written, or in front. `picture` gives what a tile shows for a file.
 */
export function messageDraft(
  message: { readonly text: string; readonly attachments: readonly Attachment[] },
  picture: (path: string) => string | null = () => null,
): ComposerDraft {
  let text = textDoc(message.text).text;
  const row: ComposerChip[] = [];
  const notes: Selection[] = [];
  let start = 0;
  for (const attachment of message.attachments) {
    if (attachment.kind === 'selection') {
      notes.push(attachment);
      continue;
    }
    const { kind, path, name } = attachment;
    const id = newChipId();
    const thumb = mediaKindOf(path) === 'image' ? picture(path) : null;
    if (kind === 'image') row.push({ kind, id, path, name, thumb });
    else row.push({ kind, id, path, name, folder: false, ...(thumb === null ? {} : { thumb }) });
    const end = start + name.length;
    if (name === '' || !text.startsWith(name, start) || /\S/.test(text[end] ?? ' ')) continue;
    start = text[end] === ' ' ? end + 1 : end;
  }
  text = text.slice(start);

  let doc: Doc = { text, chips: [] };
  const front: NoteChip[] = [];
  let from = 0;
  for (const selection of notes) {
    const chip: NoteChip = { kind: 'note', id: newChipId(), selection };
    const label = noteLabel(selection);
    const at = placeOf(doc.text, label, from);
    if (at === -1) {
      front.push(chip);
      continue;
    }
    doc = replaceRange(doc, at, at + label.length, chipsDoc([chip]));
    from = at + SLOT.length;
  }
  if (front.length > 0) doc = insertChips({ doc, sel: caret(0) }, front).doc;
  return toDraft(joinAttached(row, doc));
}

/**
 * What the box holds once `message` is taken up over `box`. What was there is kept, unless it was
 * nothing, or a message taken up before and left as it was (`touched` false): then what that one
 * kept is what comes back.
 */
export function beginEdit(
  box: ComposerDraft,
  touched: boolean,
  message: ComposerDraft,
  queuedId: string | null,
): ComposerDraft {
  const { text, chips } = message;
  const own = isBlankDoc(box) || (box.edit !== undefined && !touched) ? null : box;
  const kept = own ?? box.edit?.kept ?? null;
  // Nothing to give back and nothing to rewrite: it is only a draft.
  if (kept === null && queuedId === null) return { text, chips };
  return { text, chips, edit: { kept, queuedId } };
}

/** What is saved for a box: `null` when there is nothing to keep, in it or under its edit. */
export function savedDraft(doc: Doc, edit: DraftEdit | null): ComposerDraft | null {
  if (doc.text === '' && edit === null) return null;
  return edit === null ? toDraft(doc) : { ...toDraft(doc), edit };
}

/** Whether two documents say the same: one taken up and never changed is not the person's words. */
export function sameDoc(a: Doc, b: Doc): boolean {
  return (
    a.text === b.text &&
    a.chips.length === b.chips.length &&
    a.chips.every((chip, index) => chip.id === b.chips[index]?.id)
  );
}
