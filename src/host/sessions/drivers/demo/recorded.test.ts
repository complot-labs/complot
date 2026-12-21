import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { recordedStream } from './recorded';

const folder = mkdtempSync(join(tmpdir(), 'complot-recorded-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('a recorded stream named by a prompt', () => {
  it('reads the blocks of the named file, with the moments of its pieces', () => {
    writeFileSync(
      join(folder, 'long-answer.json'),
      JSON.stringify({
        blocks: [
          { kind: 'reasoning', deltas: [[0, 'Thinking.']] },
          {
            kind: 'text',
            deltas: [
              [0, 'One '],
              [41.5, 'two'],
              [-3, '.'],
            ],
          },
        ],
      }),
    );
    expect(recordedStream('Explain it\nstream long-answer', folder)).toEqual([
      { kind: 'reasoning', deltas: [[0, 'Thinking.']] },
      {
        kind: 'text',
        deltas: [
          [0, 'One '],
          [41.5, 'two'],
          [0, '.'],
        ],
      },
    ]);
  });

  it('plays nothing recorded without the folder, the line, the file or a sound file', () => {
    expect(recordedStream('stream long-answer', undefined)).toBeNull();
    expect(recordedStream('a stream of words', folder)).toBeNull();
    expect(recordedStream('stream missing', folder)).toBeNull();
    writeFileSync(join(folder, 'broken.json'), JSON.stringify({ blocks: [{ kind: 'text' }] }));
    expect(recordedStream('stream broken', folder)).toBeNull();
    writeFileSync(
      join(folder, 'odd.json'),
      JSON.stringify({ blocks: [{ kind: 'text', deltas: [['soon', 'x']] }] }),
    );
    expect(recordedStream('stream odd', folder)).toBeNull();
  });
});
