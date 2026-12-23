import { describe, expect, it } from 'vitest';
import { packFrame, readFrame } from './pocket-frame';

const head = { frame: 7, tabId: 'ab12', width: 1280, height: 800 };
const bytes = (view: Uint8Array): ArrayBuffer => new Uint8Array(view).buffer;

describe('a picture on its way to a phone', () => {
  it('arrives as it left', () => {
    const picture = Uint8Array.from([0xff, 0xd8, 1, 2, 3]);
    const read = readFrame(bytes(packFrame(head, picture)));
    expect(read?.head).toEqual(head);
    expect([...(read?.picture ?? [])]).toEqual([...picture]);
  });

  it('is nothing when it is not whole', () => {
    const whole = packFrame(head, Uint8Array.from([1]));
    expect(readFrame(bytes(whole.slice(0, 1)))).toBeNull();
    expect(readFrame(bytes(whole.slice(0, whole.length - 1)))).toBeNull();
    expect(readFrame(bytes(Uint8Array.from([0xff, 0xff, 1, 2, 3])))).toBeNull();
    const broken = Uint8Array.from(whole);
    broken[2] = 0;
    expect(readFrame(bytes(broken))).toBeNull();
    expect(readFrame(bytes(packFrame({ ...head, width: 0 }, Uint8Array.from([1]))))).toBeNull();
  });
});
