import { describe, expect, it } from 'vitest';
import { mediaUrl } from '../../../shared/media';
import type { Attachment } from '../../../shared/sessions';
import { beginEdit, messageDraft, savedDraft } from './editing';
import { EMPTY_DOC, fromDraft, joinAttached, SLOT, splitAttached, toMessage } from './editor/doc';
import { parseDraft } from './editor/draft';
import type { ComposerChip, ComposerDraft } from './types';

const picture: ComposerChip = {
  kind: 'image',
  id: 'i',
  path: 'C:/data/shot one.png',
  name: 'shot one.png',
  thumb: null,
};
const file: ComposerChip = {
  kind: 'file',
  id: 'f',
  path: 'C:/work/notes.txt',
  name: 'notes.txt',
  folder: false,
};
const note = (path: string, line: number): ComposerChip => ({
  kind: 'note',
  id: `n${line}`,
  selection: { kind: 'selection', path, startLine: line, endLine: line, text: 'x', note: 'why?' },
});

/** What a send of this box hands over, and the box the pencil makes of it. */
function roundTrip(
  row: readonly ComposerChip[],
  text: string,
  chips: readonly ComposerChip[] = [],
) {
  const sent = toMessage(joinAttached(row, { text, chips }));
  const draft = messageDraft(sent);
  return { sent, draft, box: splitAttached(fromDraft(draft)) };
}

const paths = (chips: readonly ComposerChip[]) =>
  chips.map((chip) =>
    chip.kind === 'file' || chip.kind === 'image' ? `${chip.kind}:${chip.path}` : chip.kind,
  );

describe('a message taken up again', () => {
  it('has its files and pictures back in the row, and only its words in the text', () => {
    const words = 'Compare these:\n\n  1. the first\n  2. the second';
    const { sent, draft, box } = roundTrip([picture, file], words);
    expect(sent.text).toBe(`shot one.png notes.txt ${words}`);
    expect(box.doc).toEqual({ text: words, chips: [] });
    expect(paths(box.attached)).toEqual(['image:C:/data/shot one.png', 'file:C:/work/notes.txt']);
    // Sent again as it is, it is the same message.
    expect(toMessage(fromDraft(draft))).toEqual(sent);
  });

  it('of only pictures, or of only words, comes back as that', () => {
    expect(roundTrip([picture], '').box).toMatchObject({ doc: { text: '' } });
    expect(paths(roundTrip([picture], '').box.attached)).toEqual(['image:C:/data/shot one.png']);
    expect(roundTrip([], 'just words').draft).toEqual({ text: 'just words', chips: [] });
  });

  it('keeps the words that only look like a file it attaches', () => {
    const attachments: Attachment[] = [{ kind: 'image', path: 'C:/a.png', name: 'a.png' }];
    // The name is the person's own, inside their words.
    const said = splitAttached(fromDraft(messageDraft({ text: 'Look at a.png', attachments })));
    expect(said.doc.text).toBe('Look at a.png');
    expect(said.attached).toHaveLength(1);
    const longer = messageDraft({ text: 'a.pngs are big', attachments });
    expect(splitAttached(fromDraft(longer)).doc.text).toBe('a.pngs are big');
    // Named again right after its own place: that second one is theirs.
    const twice = messageDraft({ text: 'a.png a.png is wrong', attachments });
    expect(splitAttached(fromDraft(twice)).doc.text).toBe('a.png is wrong');
  });

  it('has its notes back: in front, or where the words refer to them', () => {
    const front = roundTrip([], `${SLOT} ${SLOT} Fix both`, [note('src/a.ts', 3), note('b.ts', 9)]);
    expect(front.box.doc.text).toBe(`${SLOT} ${SLOT} Fix both`);
    expect(toMessage(fromDraft(front.draft))).toEqual(front.sent);

    const inside = roundTrip([picture], `Fix ${SLOT}, as in the picture`, [note('src/a.ts', 3)]);
    expect(inside.box.doc.text).toBe(`Fix ${SLOT}, as in the picture`);
    expect(toMessage(fromDraft(inside.draft))).toEqual(inside.sent);
  });

  it('shows its pictures from the thread, and saves them so', () => {
    const attachments: Attachment[] = [
      { kind: 'image', path: 'C:/a.png', name: 'a.png' },
      { kind: 'file', path: 'C:/big.png', name: 'big.png' },
      { kind: 'file', path: 'C:/b.txt', name: 'b.txt' },
    ];
    const draft = messageDraft({ text: '', attachments }, (path) => mediaUrl('t1', path, 128));
    const thumbs = (from: ComposerDraft | null) =>
      from?.chips.map((chip) => ('thumb' in chip ? chip.thumb : undefined));
    const shown = [mediaUrl('t1', 'C:/a.png', 128), mediaUrl('t1', 'C:/big.png', 128), undefined];
    expect(thumbs(draft)).toEqual(shown);
    expect(thumbs(parseDraft(JSON.parse(JSON.stringify(draft))))).toEqual(shown);
  });
});

describe('the draft an edit takes the place of', () => {
  const box: ComposerDraft = { text: `${SLOT} half written`, chips: [picture] };
  const message: ComposerDraft = { text: 'sent before', chips: [] };
  const other: ComposerDraft = { text: 'another one', chips: [] };

  it('is kept whole, and saved with the edit', () => {
    const editing = beginEdit(box, true, message, null);
    expect(editing).toEqual({ ...message, edit: { kept: box, queuedId: null } });
    expect(parseDraft(JSON.parse(JSON.stringify(editing)))).toEqual(editing);
    // Emptied, the edit still has it to give back.
    expect(savedDraft(EMPTY_DOC, editing.edit ?? null)).toMatchObject({ edit: { kept: box } });
  });

  it('is not there when the box held nothing: the message is an ordinary draft', () => {
    const empty: ComposerDraft = { text: ' ', chips: [] };
    expect(beginEdit(empty, true, message, null)).toEqual(message);
    expect(beginEdit(empty, true, message, 'q1').edit).toEqual({ kept: null, queuedId: 'q1' });
    expect(savedDraft(EMPTY_DOC, null)).toBeNull();
  });

  it('outlives a second pencil, and so does an edit that was being written', () => {
    const first = beginEdit(box, true, message, 'q1');
    // Taken up and left as it was: the second takes its place.
    expect(beginEdit(first, false, other, 'q2').edit).toEqual({ kept: box, queuedId: 'q2' });
    // Changed: it comes back first, still the edit it was.
    const changed = { ...first, text: 'sent before, but better' };
    expect(beginEdit(changed, true, other, 'q2').edit).toEqual({ kept: changed, queuedId: 'q2' });
    // Emptied: there is nothing of it to give back.
    expect(beginEdit({ ...first, text: '' }, true, other, null).edit).toEqual({
      kept: box,
      queuedId: null,
    });
  });

  it('that cannot be read is let go; the message in the box stays', () => {
    expect(parseDraft({ ...message, edit: { kept: { text: 3 }, queuedId: null } })).toEqual(
      message,
    );
    expect(parseDraft({ ...message, edit: 'x' })).toEqual(message);
  });
});
