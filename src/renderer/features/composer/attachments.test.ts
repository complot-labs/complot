import { describe, expect, it } from 'vitest';
import {
  baseName,
  clipLength,
  folderOf,
  type Incoming,
  kindOf,
  LIMITS,
  megabytes,
  pastedImageName,
  pictureOf,
  planAttachments,
  tileOf,
} from './attachments';

const BACKSLASH = String.fromCharCode(92);
const win = (...parts: string[]): string => parts.join(BACKSLASH);

const item = (name: string, extra: Partial<Incoming> = {}): Incoming => ({
  name,
  type: '',
  size: 1000,
  directory: false,
  path: `C:/work/${name}`,
  ...extra,
});

describe('what something dropped becomes', () => {
  it('is an image only for the formats the tools read', () => {
    expect(kindOf(item('a.png', { type: 'image/png' }))).toBe('image');
    expect(kindOf(item('a.JPG'))).toBe('image');
    expect(kindOf(item('a.webp', { type: 'IMAGE/WEBP' }))).toBe('image');
    expect(kindOf(item('a.svg', { type: 'image/svg+xml' }))).toBe('file');
    expect(kindOf(item('a.bmp', { type: 'image/bmp' }))).toBe('file');
    expect(kindOf(item('notes.md', { type: 'text/markdown' }))).toBe('file');
    expect(kindOf(item('shots.png', { directory: true }))).toBe('folder');
  });

  it('is a video for the clips a player plays', () => {
    expect(kindOf(item('take.mp4', { type: 'video/mp4' }))).toBe('video');
    expect(kindOf(item('take.MOV'))).toBe('video');
    expect(kindOf(item('take.webm', { type: 'video/webm' }))).toBe('video');
    expect(kindOf(item('take.m4v', { type: 'video/x-m4v' }))).toBe('video');
    expect(kindOf(item('take.avi', { type: 'video/x-msvideo' }))).toBe('file');
    expect(kindOf(item('takes.mp4', { directory: true }))).toBe('folder');
  });
});

describe('the limits', () => {
  it('keep pictures and clips for a tool that does not look at pictures: they go as paths', () => {
    const plan = planAttachments(
      [item('a.png'), item('pasted.png', { type: 'image/png', path: null }), item('take.mp4')],
      { attached: 0, images: false },
    );
    expect(plan.refused).toEqual([]);
    expect(plan.accepted.map((entry) => [entry.item.name, entry.kind])).toEqual([
      ['a.png', 'image'],
      ['pasted.png', 'image'],
      ['take.mp4', 'video'],
    ]);
  });

  it('send a picture too large to be content as its path, and turn away a pasted one', () => {
    const plan = planAttachments(
      [
        item('big.png', { size: LIMITS.imageBytes + 1 }),
        item('ok.png', { size: LIMITS.imageBytes }),
        item('pasted.png', { type: 'image/png', size: LIMITS.imageBytes + 1, path: null }),
        item('long.mp4', { size: 900 * 1024 * 1024 }),
      ],
      { attached: 0, images: true },
    );
    expect(plan.refused).toEqual([{ name: 'pasted.png', reason: 'tooLarge' }]);
    expect(plan.accepted.map((entry) => [entry.item.name, entry.kind])).toEqual([
      ['big.png', 'file'],
      ['ok.png', 'image'],
      ['long.mp4', 'video'],
    ]);
  });

  it('turn away a clip that exists only in the clipboard', () => {
    const plan = planAttachments([item('take.mp4', { type: 'video/mp4', path: null })], {
      attached: 0,
      images: true,
    });
    expect(plan.refused).toEqual([{ name: 'take.mp4', reason: 'noPath' }]);
  });

  it('turn away a file that is not on disk, but keep a pasted picture', () => {
    const plan = planAttachments(
      [item('clip.txt', { path: null }), item('image.png', { type: 'image/png', path: null })],
      { attached: 0, images: true },
    );
    expect(plan.refused).toEqual([{ name: 'clip.txt', reason: 'noPath' }]);
    expect(plan.accepted.map((entry) => entry.kind)).toEqual(['image']);
  });

  it('stop at the most a message holds, counting what is already there', () => {
    const many = Array.from({ length: 5 }, (_, n) => item(`f${n}.txt`));
    const plan = planAttachments(many, { attached: LIMITS.attachments - 2, images: true });
    expect(plan.accepted.map((entry) => entry.item.name)).toEqual(['f0.txt', 'f1.txt']);
    expect(plan.refused).toEqual(
      ['f2.txt', 'f3.txt', 'f4.txt'].map((name) => ({ name, reason: 'tooMany' })),
    );
  });
});

describe('names', () => {
  it('are the last part of a path, whichever way the slashes lean', () => {
    expect(baseName('src/app/main.ts')).toBe('main.ts');
    expect(baseName(win('C:', 'work', 'notes.md'))).toBe('notes.md');
    expect(baseName(`${win('C:', 'work', 'docs')}${BACKSLASH}`)).toBe('docs');
    expect(baseName('plain')).toBe('plain');
    expect(folderOf('src/app/main.ts')).toBe('src/app');
    expect(folderOf(win('C:', 'work', 'notes.md'))).toBe(win('C:', 'work'));
    expect(folderOf('plain')).toBe('');
  });

  it('are given to pictures that came without one', () => {
    expect(pastedImageName('image/jpeg', '')).toBe('image.jpg');
    expect(pastedImageName('image/webp', 'image.png')).toBe('image.webp');
    expect(pastedImageName('image/png', 'diagram.png')).toBe('diagram.png');
  });

  it('say a clip length the way a player does', () => {
    expect(clipLength(7.4)).toBe('0:07');
    expect(clipLength(750)).toBe('12:30');
    expect(clipLength(3723)).toBe('1:02:03');
    expect(clipLength(Number.NaN)).toBe('0:00');
  });

  it('say sizes in megabytes', () => {
    expect(megabytes(LIMITS.imageBytes)).toBe('5');
    expect(megabytes(1.5 * 1024 * 1024)).toBe('1.5');
  });
});

describe('the picture a chip shows', () => {
  const thumb = 'data:image/webp;base64,AA';
  it('is the picture itself for a picture, and for one too large that goes as its path', () => {
    expect(pictureOf({ kind: 'image', id: 'i', path: 'C:/a.png', name: 'a.png', thumb })).toBe(
      thumb,
    );
    expect(
      pictureOf({
        kind: 'file',
        id: 'f',
        path: 'C:/big.png',
        name: 'big.png',
        folder: false,
        thumb,
      }),
    ).toBe(thumb);
  });

  it('is none for what is drawn as its name: a file, a folder, a clip, a picture not read', () => {
    expect(
      pictureOf({ kind: 'image', id: 'i', path: 'C:/a.png', name: 'a.png', thumb: null }),
    ).toBe(null);
    expect(
      pictureOf({ kind: 'file', id: 'f', path: 'C:/a.txt', name: 'a.txt', folder: false }),
    ).toBe(null);
    expect(
      pictureOf({ kind: 'file', id: 'd', path: 'C:/work', name: 'work', folder: true, thumb }),
    ).toBe(null);
    expect(
      pictureOf({
        kind: 'file',
        id: 'c',
        path: 'C:/clip.mp4',
        name: 'clip.mp4',
        folder: false,
        clip: { thumb, seconds: 3 },
      }),
    ).toBe(null);
    expect(pictureOf({ kind: 'text', id: 't', text: 'a long paste' })).toBe(null);
  });
});

describe('a tile of the row above the text', () => {
  const thumb = 'data:image/webp;base64,AA';
  const clip = (frame: string | null) =>
    ({
      kind: 'file',
      id: 'c',
      path: 'C:/clip.mp4',
      name: 'clip.mp4',
      folder: false,
      clip: { thumb: frame, seconds: 3 },
    }) as const;

  it('is a picture, or the frame of a clip', () => {
    expect(tileOf({ kind: 'image', id: 'i', path: 'C:/a.png', name: 'a.png', thumb })).toBe(thumb);
    expect(tileOf(clip(thumb))).toBe(thumb);
  });

  it('is none for a file, a folder, a clip with no frame or a picture not read', () => {
    expect(tileOf({ kind: 'file', id: 'f', path: 'C:/a.txt', name: 'a.txt', folder: false })).toBe(
      null,
    );
    expect(tileOf(clip(null))).toBe(null);
    expect(tileOf({ kind: 'image', id: 'i', path: 'C:/a.png', name: 'a.png', thumb: null })).toBe(
      null,
    );
  });
});
