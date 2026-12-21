import { describe, expect, it } from 'vitest';
import type { ComposerChip } from '../types';
import { SLOT, sliceDoc } from './doc';
import { decodeSlice, encodeSlice, MAX_THUMB, parseDraft } from './draft';

const chips: readonly ComposerChip[] = [
  { kind: 'mention', id: 'm', path: 'src/app.ts', name: 'app.ts', folder: false },
  { kind: 'file', id: 'f', path: 'C:/work/docs', name: 'docs', folder: true },
  {
    kind: 'image',
    id: 'i',
    path: 'C:/data/a.png',
    name: 'a.png',
    thumb: 'data:image/webp;base64,AAAA',
  },
  { kind: 'text', id: 't', text: 'a long paste' },
];
const text = `Use ${SLOT} with ${SLOT}, ${SLOT} and ${SLOT}.`;

describe('a saved draft', () => {
  it('comes back as it was saved, chips included', () => {
    const saved: unknown = JSON.parse(JSON.stringify({ text, chips }));
    expect(parseDraft(saved)).toEqual({ text, chips });
  });

  it('is refused when it is not a draft', () => {
    for (const bad of [
      null,
      'text',
      [],
      {},
      { text: 3, chips: [] },
      { text: '', chips: {} },
      { text: SLOT, chips: [{ kind: 'video', id: 'v' }] },
      { text: SLOT, chips: [{ kind: 'file', id: 'f', path: '', name: 'x' }] },
      { text: SLOT, chips: [{ kind: 'mention', id: '', path: 'a', name: 'a' }] },
      { text: SLOT, chips: [{ kind: 'text', id: 't' }] },
    ]) {
      expect(parseDraft(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('drops a thumbnail that is not a small picture', () => {
    const picture = (thumb: unknown) =>
      parseDraft({ text: SLOT, chips: [{ kind: 'image', id: 'i', path: 'p', name: 'n', thumb }] })
        ?.chips[0];
    expect(picture('https://example.invalid/a.png')).toMatchObject({ thumb: null });
    expect(picture(`data:image/png;base64,${'A'.repeat(MAX_THUMB)}`)).toMatchObject({
      thumb: null,
    });
    expect(picture(7)).toMatchObject({ thumb: null });
    expect(picture('data:image/png;base64,AA')).toMatchObject({
      thumb: 'data:image/png;base64,AA',
    });
  });

  it('keeps the picture of a picture sent as its path, and no picture on a folder', () => {
    const file = (extra: Record<string, unknown>) =>
      parseDraft({
        text: SLOT,
        chips: [{ kind: 'file', id: 'f', path: 'C:/big.png', name: 'big.png', ...extra }],
      })?.chips[0];
    expect(file({ thumb: 'data:image/webp;base64,AA' })).toEqual({
      kind: 'file',
      id: 'f',
      path: 'C:/big.png',
      name: 'big.png',
      folder: false,
      thumb: 'data:image/webp;base64,AA',
    });
    expect(file({ thumb: 'https://example.invalid/a.png' })).not.toHaveProperty('thumb');
    expect(file({ thumb: 'data:image/webp;base64,AA', folder: true })).not.toHaveProperty('thumb');
  });

  it('never keeps two chips with one id, nor a slot without its chip', () => {
    const twin = { kind: 'text', id: 'same', text: 'x' };
    const draft = parseDraft({ text: `${SLOT}${SLOT}${SLOT}`, chips: [twin, twin] });
    expect(draft?.text).toBe(`${SLOT}${SLOT}`);
    expect(new Set(draft?.chips.map((chip) => chip.id)).size).toBe(2);
  });
});

describe('copy and paste inside the app', () => {
  it('keeps the chips of the copied piece and gives them new ids', () => {
    const piece = sliceDoc({ text, chips }, 4, 12);
    expect(piece.chips.map((chip) => chip.id)).toEqual(['m', 'f']);
    const pasted = decodeSlice(encodeSlice(piece));
    expect(pasted?.text).toBe(piece.text);
    expect(pasted?.chips.map(({ id: _id, ...rest }) => rest)).toEqual(
      piece.chips.map(({ id: _id, ...rest }) => rest),
    );
    for (const chip of pasted?.chips ?? []) expect(['m', 'f']).not.toContain(chip.id);
    // Pasting twice never repeats an id.
    const again = decodeSlice(encodeSlice(piece));
    expect(again?.chips[0]?.id).not.toBe(pasted?.chips[0]?.id);
  });

  it('refuses what another program put under the same name', () => {
    expect(decodeSlice('not json')).toBeNull();
    expect(decodeSlice('{"text":1}')).toBeNull();
  });
});
