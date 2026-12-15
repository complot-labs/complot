import { describe, expect, it } from 'vitest';
import type { Item, MediaRef } from '../../../../shared/sessions';
import type { WorkNode } from '../model';
import { localTarget, splitMade, stepMedia, stripOf, threadMedia, unshownMedia } from './derive';

const ref = (path: string, fields: Partial<MediaRef> = {}): MediaRef => ({
  kind: 'image',
  path,
  name: path.slice(path.lastIndexOf('\\') + 1),
  bytes: 10,
  origin: 'seen',
  ...fields,
});

const toolItem = (id: string, media: readonly MediaRef[]): Item =>
  ({
    kind: 'tool',
    id,
    seq: 1,
    threadId: 't',
    turnId: 'u',
    tool: { name: 'Read', category: 'read', title: '', status: 'done', media },
  }) as unknown as Item;

const node = (item: Item, children: readonly WorkNode[] = []): WorkNode =>
  ({ item, children }) as WorkNode;

describe('pictures under a group of steps', () => {
  it('lists what the steps and their sub-agents saw, once each, pictures and clips only', () => {
    const nodes = [
      node(toolItem('a', [ref('C:\\p\\one.png'), ref('C:\\p\\made.png', { origin: 'made' })]), [
        node(toolItem('b', [ref('C:\\P\\ONE.png'), ref('C:\\p\\two.webm', { kind: 'video' })])),
      ]),
      node(toolItem('c', [ref('C:\\p\\voice.mp3', { kind: 'audio' }), ref('C:\\p\\three.jpg')])),
    ];
    expect(stepMedia(nodes).map((entry) => entry.name)).toEqual([
      'one.png',
      'two.webm',
      'three.jpg',
    ]);
  });

  it('shows four and counts the rest', () => {
    expect(stripOf([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 });
    expect(stripOf([1, 2, 3, 4, 5, 6, 7])).toEqual({ shown: [1, 2, 3, 4], more: 3 });
  });
});

describe('files under an answer', () => {
  it('puts pictures in the row, clips in players and everything else on cards', () => {
    const made = [
      ref('C:\\p\\chart.png', { origin: 'made' }),
      ref('C:\\p\\report.pdf', { kind: 'file', origin: 'made' }),
      ref('C:\\p\\clip.mp4', { kind: 'video', origin: 'made' }),
      ref('C:\\p\\voice.mp3', { kind: 'audio', origin: 'made' }),
    ];
    const { pictures, clips, files } = splitMade(made);
    expect(pictures.map((entry) => entry.name)).toEqual(['chart.png']);
    expect(clips.map((entry) => entry.name)).toEqual(['clip.mp4']);
    expect(files.map((entry) => entry.name)).toEqual(['report.pdf', 'voice.mp3']);
  });
});

describe('the viewer’s list', () => {
  it('counts a picture once when the answer names it relative to the folder and a step in full', () => {
    const tool = {
      id: 't1',
      seq: 1,
      turnId: 'u1',
      at: 1,
      kind: 'tool',
      tool: {
        name: 'Write',
        category: 'edit',
        title: 'out/chart.png',
        status: 'done',
        detail: null,
        startedAt: 1,
        endedAt: 2,
        parentItemId: null,
        media: [ref('C:\\work\\out\\chart.png', { origin: 'made' })],
      },
    } as Item;
    const text = {
      id: 't2',
      seq: 2,
      turnId: 'u1',
      at: 2,
      kind: 'text',
      text: '![Chart](out/chart.png) and ![Other](./out/other.png)',
      streaming: false,
    } as Item;
    // Either order: the full path is the one kept.
    for (const items of [
      [tool, text],
      [text, tool],
    ]) {
      expect(threadMedia(items).map((entry) => entry.path)).toEqual([
        'C:\\work\\out\\chart.png',
        './out/other.png',
      ]);
    }
  });
});

describe('what a turn made, less what its answer draws', () => {
  it('leaves out a picture the answer shows, by full or relative path, and keeps files', () => {
    const made = [
      ref('C:\\work\\out\\chart.png', { origin: 'made' }),
      ref('C:\\work\\out\\other.png', { origin: 'made' }),
      ref('C:\\work\\out\\report.pdf', { kind: 'file', origin: 'made' }),
    ];
    const names = (texts: string[]) => unshownMedia(made, texts).map((entry) => entry.name);
    expect(names(['![Chart](out/chart.png) and [report](out/report.pdf)'])).toEqual([
      'other.png',
      'report.pdf',
    ]);
    expect(names(['![Chart](<C:\\work\\out\\chart.png>)'])).toEqual(['other.png', 'report.pdf']);
    expect(names(['No pictures here.'])).toEqual(['chart.png', 'other.png', 'report.pdf']);
  });

  it('leaves out a clip the answer draws, and keeps one it only links', () => {
    const made = [
      ref('C:\\work\\out\\clip.webm', { kind: 'video', origin: 'made' }),
      ref('C:\\work\\out\\take.mp4', { kind: 'video', origin: 'made' }),
    ];
    const names = (texts: string[]) => unshownMedia(made, texts).map((entry) => entry.name);
    expect(names(['![The clip](out/clip.webm) and [the take](out/take.mp4)'])).toEqual([
      'take.mp4',
    ]);
  });
});

describe('local targets in an answer', () => {
  it('reads a Windows path the way the markdown parser hands it over', () => {
    // The parser escapes the target: backslashes and spaces arrive percent-encoded.
    expect(localTarget(encodeURI('C:\\work\\my pictures\\a b.png'))).toBe(
      'C:\\work\\my pictures\\a b.png',
    );
    expect(localTarget('file:///C:/work/a.png')).toBe('C:/work/a.png');
    expect(localTarget('./out/chart.png')).toBe('./out/chart.png');
  });

  it('leaves remote addresses and anchors alone', () => {
    expect(localTarget('https://example.test/a.png')).toBeNull();
    expect(localTarget('data:image/png;base64,AAAA')).toBeNull();
    expect(localTarget('#top')).toBeNull();
  });
});

describe('what the viewer walks through', () => {
  it('takes the thread in order: sent pictures, what steps saw, pictures in answers, what turns made', () => {
    const items = [
      {
        kind: 'user',
        id: 'u1',
        text: 'look',
        attachments: [{ kind: 'image', path: 'C:\\in\\sent.png', name: 'sent.png' }],
      },
      toolItem('t1', [ref('C:\\p\\seen.png')]),
      {
        kind: 'text',
        id: 'x1',
        text: `Here: ![chart](<C:\\p\\chart 2.png>) and [the clip](C:%5Cp%5Cclip.mp4), [notes](notes.md), ![remote](https://example.test/r.png)`,
      },
      {
        kind: 'turnEnd',
        id: 'e1',
        summary: { media: [ref('C:\\p\\made.png', { origin: 'made' }), ref('C:\\p\\seen.png')] },
      },
    ] as unknown as Item[];
    expect(threadMedia(items).map((entry) => entry.path)).toEqual([
      'C:\\in\\sent.png',
      'C:\\p\\seen.png',
      'C:\\p\\chart 2.png',
      'C:\\p\\clip.mp4',
      'C:\\p\\made.png',
    ]);
  });

  it('leaves files that cannot be shown out of the walk', () => {
    const items = [
      { kind: 'turnEnd', id: 'e1', summary: { media: [ref('C:\\p\\r.pdf', { kind: 'file' })] } },
    ] as unknown as Item[];
    expect(threadMedia(items)).toEqual([]);
  });
});
