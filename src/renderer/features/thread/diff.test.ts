import { describe, expect, it } from 'vitest';
import { parsePatch } from './diff';

describe('the line numbers of a change', () => {
  const numbers = (patch: string) =>
    parsePatch(patch).flatMap(({ lines }) => lines.map(({ oldNo, newNo }) => [oldNo, newNo]));

  it('are the ones its header says, also of a new file', () => {
    expect(numbers('@@ -4,2 +4,2 @@\n a\n-b\n+c')).toEqual([
      [4, 4],
      [5, null],
      [null, 5],
    ]);
    expect(numbers('@@ -0,0 +1,2 @@\n+a\n+b')).toEqual([
      [null, 1],
      [null, 2],
    ]);
  });

  it('are none where its place in the file is not known', () => {
    expect(numbers('@@ -0,2 +0,2 @@\n a\n-b\n+c')).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
  });
});
