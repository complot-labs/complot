import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mediaKindOf, mediaUrl, parseMediaUrl, thumbWidth } from '../../../shared/media';
import type { Item, ToolCall } from '../../../shared/sessions';
import { encodePng } from '../drivers/demo/pictures';
import { checkAccess, pathsInText, ThreadReferences } from './access';
import { pictureSize, probeFile } from './probe';
import { madeByCalls, resolveToolMedia, storedName } from './resolve';
import { MediaStore } from './store';

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'complot-media-'));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const red = (): Buffer => encodePng(40, 30, () => [220, 40, 40, 255]);
const blue = (): Buffer => encodePng(12, 9, () => [40, 40, 220, 255]);

function tool(fields: Partial<ToolCall>): ToolCall {
  return {
    name: 'Read',
    category: 'read',
    title: '',
    status: 'done',
    ...fields,
  } as ToolCall;
}

describe('a picture kept by its content', () => {
  it('is named after the call that saw it, numbered after the first, with no path characters', () => {
    expect(storedName({ title: 'Screenshot', name: 'screenshot' }, 1, 'ab12.png')).toBe(
      'Screenshot.png',
    );
    expect(storedName({ title: 'Screenshot', name: 'screenshot' }, 2, 'cd34.png')).toBe(
      'Screenshot 2.png',
    );
    expect(storedName({ title: 'a/b:c', name: 'x' }, 1, 'ef.jpg')).toBe('a b c.jpg');
    expect(storedName({ title: '', name: 'mcp__complot-browser__screenshot' }, 1, 'ef.jpg')).toBe(
      'screenshot.jpg',
    );
  });
});

describe('picture sizes', () => {
  it('reads PNG, GIF, BMP, WebP and JPEG headers', () => {
    expect(pictureSize(red())).toEqual({ width: 40, height: 30 });
    const gif = Buffer.concat([
      Buffer.from('GIF89a', 'latin1'),
      Buffer.from([16, 0, 8, 0]),
      Buffer.alloc(20),
    ]);
    expect(pictureSize(gif)).toEqual({ width: 16, height: 8 });
    const bmp = Buffer.alloc(26);
    bmp.write('BM', 0, 'latin1');
    bmp.writeInt32LE(7, 18);
    bmp.writeInt32LE(-5, 22);
    expect(pictureSize(bmp)).toEqual({ width: 7, height: 5 });
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(99, 24, 3);
    webp.writeUIntLE(49, 27, 3);
    expect(pictureSize(webp)).toEqual({ width: 100, height: 50 });
    // SOI, an APP0 segment, then SOF0 with height 300 and width 500.
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x2c,
      0x01, 0xf4, 0x03, 0x01, 0x11, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(pictureSize(jpeg)).toEqual({ width: 500, height: 300 });
    expect(pictureSize(Buffer.from('not a picture'))).toBeNull();
  });

  it('describes a file on disk, and nothing for a folder or a missing file', () => {
    const path = join(base, 'shot.png');
    writeFileSync(path, red());
    expect(probeFile(path, 'seen')).toMatchObject({
      kind: 'image',
      name: 'shot.png',
      width: 40,
      height: 30,
      origin: 'seen',
    });
    expect(probeFile(join(base, 'gone.png'), 'seen')).toBeNull();
    expect(probeFile(base, 'seen')).toBeNull();
  });
});

describe('media kinds and addresses', () => {
  it('sorts files by kind and keeps text out', () => {
    expect(mediaKindOf('C:\\a\\B.PNG')).toBe('image');
    expect(mediaKindOf('clip.webm')).toBe('video');
    expect(mediaKindOf('voice.mp3')).toBe('audio');
    expect(mediaKindOf('report.pdf')).toBe('file');
    expect(mediaKindOf('main.ts')).toBeNull();
  });

  it('round-trips a path with spaces and backslashes through the address', () => {
    const path = 'C:\\work\\my pictures\\a b#1.png';
    const url = mediaUrl('thread-1', path, 90);
    expect(parseMediaUrl(url)).toEqual({ threadId: 'thread-1', path, width: thumbWidth(90) });
    expect(parseMediaUrl('complot-media://thread/a%2F..%5Cb/x?p=C%3A%5Ca.png')).toBeNull();
    expect(parseMediaUrl('complot-media://thread/t1/x?p=C%3A%5Ca.png&w=97')).toBeNull();
    expect(parseMediaUrl('https://thread/t/x?p=a')).toBeNull();
  });
});

describe('the store of pictures that arrive as bytes', () => {
  it('writes a picture once, by its content, and names it in the entry', () => {
    const store = new MediaStore({ root: base });
    const data = red().toString('base64');
    const first = store.put('t1', 'image/png', data, 'seen');
    const again = store.put('t1', 'image/png', data, 'seen');
    expect(first).toMatchObject({ kind: 'image', width: 40, height: 30, stored: true });
    expect(again?.path).toBe(first?.path);
    expect(readdirSync(store.dirOf('t1'))).toHaveLength(1);
    expect(existsSync(first?.path ?? '')).toBe(true);
  });

  it('keeps only picture types it can show', () => {
    const store = new MediaStore({ root: base });
    expect(store.put('t1', 'image/svg+xml', 'PHN2Zz48L3N2Zz4=', 'seen')).toBeNull();
    expect(store.put('t1', 'text/html', 'PGI+', 'seen')).toBeNull();
    expect(existsSync(store.dirOf('t1'))).toBe(false);
  });

  it('does not keep a picture over the cap, and says so through a missing file', () => {
    const store = new MediaStore({ root: base, pictureCap: 100 });
    const ref = store.put('t1', 'image/png', red().toString('base64'), 'seen');
    expect(ref?.stored).toBe(true);
    expect(existsSync(ref?.path ?? '')).toBe(false);
  });

  it('lets the oldest pictures go when the thread passes its cap', () => {
    let clock = 1_000_000;
    const size = red().length + blue().length;
    const store = new MediaStore({ root: base, threadCap: size + 10, now: () => clock });
    const a = store.put('t1', 'image/png', red().toString('base64'), 'seen');
    clock += 1000;
    const b = store.put('t1', 'image/png', blue().toString('base64'), 'seen');
    clock += 1000;
    const c = store.put(
      't1',
      'image/png',
      encodePng(20, 20, () => [0, 0, 0, 255]).toString('base64'),
      'seen',
    );
    expect(existsSync(a?.path ?? '')).toBe(false);
    expect(existsSync(b?.path ?? '')).toBe(true);
    expect(existsSync(c?.path ?? '')).toBe(true);
    expect(store.usage('t1')).toBeLessThanOrEqual(size + 10);
  });

  it('counts what an earlier run left in the folder', () => {
    const first = new MediaStore({ root: base });
    const kept = first.put('t1', 'image/png', red().toString('base64'), 'seen');
    utimesSync(kept?.path ?? '', new Date(1000), new Date(1000));
    const second = new MediaStore({ root: base, threadCap: red().length + 1 });
    second.put('t1', 'image/png', blue().toString('base64'), 'seen');
    expect(existsSync(kept?.path ?? '')).toBe(false);
  });

  it('goes with the thread, and comes along with a fork', () => {
    const store = new MediaStore({ root: base });
    const ref = store.put('t1', 'image/png', red().toString('base64'), 'seen');
    store.copyThread('t1', 't2');
    expect(readdirSync(store.dirOf('t2'))).toHaveLength(1);
    store.removeThread('t1');
    expect(existsSync(store.dirOf('t1'))).toBe(false);
    expect(existsSync(ref?.path ?? '')).toBe(false);
    expect(existsSync(store.dirOf('t2'))).toBe(true);
  });

  it('refuses a thread id that is not one', () => {
    const store = new MediaStore({ root: base });
    expect(() => store.dirOf('..\\outside')).toThrow();
  });
});

describe('the media of a tool call', () => {
  it('shows a picture a call read from the file itself, not from the bytes it returned', () => {
    const store = new MediaStore({ root: join(base, 'store') });
    writeFileSync(join(base, 'shot.png'), red());
    const media = resolveToolMedia({
      threadId: 't1',
      cwd: base,
      tool: tool({ detail: { type: 'read', path: 'shot.png' } as ToolCall['detail'] }),
      given: [{ type: 'inline', mime: 'image/png', data: blue().toString('base64') }],
      known: [],
      store,
    });
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ path: join(base, 'shot.png'), origin: 'seen' });
    expect(existsSync(store.dirOf('t1'))).toBe(false);
  });

  it('keeps a screenshot a tool returned as bytes', () => {
    const store = new MediaStore({ root: join(base, 'store') });
    const media = resolveToolMedia({
      threadId: 't1',
      cwd: base,
      tool: tool({ name: 'screenshot', category: 'browser', title: 'Screenshot' }),
      given: [
        {
          type: 'inline',
          mime: 'image/jpeg',
          data: Buffer.from([0xff, 0xd8, 1]).toString('base64'),
        },
      ],
      known: [],
      store,
    });
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ kind: 'image', origin: 'seen', stored: true });
  });

  it('marks a picture, a document and a sound a call wrote as made, and not a source file', () => {
    const store = new MediaStore({ root: join(base, 'store') });
    writeFileSync(join(base, 'chart.png'), red());
    writeFileSync(join(base, 'notes.ts'), 'export {}');
    const made = (path: string, status: ToolCall['status'] = 'done') =>
      resolveToolMedia({
        threadId: 't1',
        cwd: base,
        tool: tool({
          name: 'Write',
          category: 'edit',
          status,
          detail: { type: 'edit', path } as ToolCall['detail'],
        }),
        given: [],
        known: [],
        store,
      });
    expect(made('chart.png')[0]).toMatchObject({ origin: 'made', kind: 'image' });
    expect(made('notes.ts')).toEqual([]);
    expect(made('chart.png', 'running')).toEqual([]);
  });

  it('lists the files a turn made once each, in order', () => {
    writeFileSync(join(base, 'a.png'), red());
    const ref = probeFile(join(base, 'a.png'), 'made');
    const seen = probeFile(join(base, 'a.png'), 'seen');
    if (ref === null || seen === null) throw new Error('no file');
    expect(
      madeByCalls([tool({ media: [seen] }), tool({ media: [ref] }), tool({ media: [ref] })]),
    ).toEqual([ref]);
  });
});

describe('which files a thread may show', () => {
  function threadOf(cwd: string, items: readonly Item[], folders: readonly string[] = []) {
    const references = new ThreadReferences();
    for (const item of items) references.add(item, cwd);
    return { cwd, folders, names: (path: string) => references.has(path) };
  }

  const answer = (text: string): Item =>
    ({ kind: 'text', id: 'i1', seq: 1, threadId: 't1', turnId: 'u1', text }) as unknown as Item;

  it('serves a picture inside the thread folder', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'a.png'), red());
    const found = checkAccess(threadOf(cwd, []), join(cwd, 'a.png'), true);
    // Its width from its header decides whether a thumbnail is scaled down.
    expect(found).toMatchObject({ mime: 'image/png', kind: 'image', width: 40 });
  });

  it('refuses a picture outside the folder that no item names', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    writeFileSync(join(base, 'secret.png'), red());
    expect(checkAccess(threadOf(cwd, []), join(base, 'secret.png'), true)).toBeNull();
    expect(checkAccess(threadOf(cwd, []), join(cwd, '..', 'secret.png'), true)).toBeNull();
  });

  it('serves a picture outside the folder once an answer names it, spaces and all', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    const outside = join(base, 'my pictures');
    mkdirSync(outside);
    writeFileSync(join(outside, 'plot 1.png'), red());
    const path = join(outside, 'plot 1.png');
    const items = [answer(`Here it is: ![plot](<${path}>)`)];
    expect(checkAccess(threadOf(cwd, items), path, true)).not.toBeNull();
    const encoded = [answer(`![plot](${encodeURI(path)})`)];
    expect(checkAccess(threadOf(cwd, encoded), path, true)).not.toBeNull();
  });

  it('serves only what the window can draw or play, but opens any named file', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'report.pdf'), '%PDF-1.4');
    writeFileSync(join(cwd, 'page.html'), '<script>1</script>');
    expect(checkAccess(threadOf(cwd, []), join(cwd, 'report.pdf'), true)).toBeNull();
    expect(checkAccess(threadOf(cwd, []), join(cwd, 'page.html'), true)).toBeNull();
    expect(checkAccess(threadOf(cwd, []), join(cwd, 'report.pdf'), false)).toMatchObject({
      kind: 'file',
    });
  });

  it('refuses a link inside the folder that leads out of it', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    const outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'x.png'), red());
    symlinkSync(outside, join(cwd, 'door'), 'junction');
    expect(checkAccess(threadOf(cwd, []), join(cwd, 'door', 'x.png'), true)).toBeNull();
  });

  it('refuses a network path even when an answer names it', () => {
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    const path = '\\\\server\\share\\x.png';
    expect(pathsInText(`![x](<${path}>)`)).toEqual([path]);
    expect(checkAccess(threadOf(cwd, [answer(`![x](<${path}>)`)]), path, true)).toBeNull();
  });

  it('serves a kept picture of the thread from its store folder', () => {
    const store = new MediaStore({ root: join(base, 'store') });
    const ref = store.put('t1', 'image/png', red().toString('base64'), 'seen');
    const cwd = join(base, 'project');
    mkdirSync(cwd);
    const thread = threadOf(cwd, [], [store.dirOf('t1')]);
    expect(checkAccess(thread, ref?.path ?? '', true)).not.toBeNull();
    expect(checkAccess(threadOf(cwd, []), ref?.path ?? '', true)).toBeNull();
  });
});
