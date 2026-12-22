import { describe, expect, it, vi } from 'vitest';
import { bezelAt, frameOf, PHONES, phoneById } from '../../../../shared/device';
import { phonesOf } from './sources';
import { READABLE, type Room, standOf } from './stand';

vi.mock('../../../lib/host', () => ({ host: {} }));

const room = (width: number, height: number): Room => ({ width, height, around: 54, gap: 8 });
const pair = [phoneById('iphone-18-pro'), phoneById('pixel-10')];

describe('how the phones stand', () => {
  it('side by side in the panel as it opens, one above the other where that shows them larger', () => {
    expect(standOf(pair, 'portrait', room(694, 900), 0).way).toBe('row');
    expect(standOf(pair, 'landscape', room(694, 900), 0).way).toBe('column');
  });

  it('one at a time where neither way can be read, as large as it goes', () => {
    const narrow = standOf(pair, 'portrait', room(308, 900), 1);
    expect(narrow.way).toBe('one');
    expect(narrow.scale).toBeGreaterThan(READABLE);
    expect(narrow.scale).toBe(
      standOf([phoneById('pixel-10')], 'portrait', room(308, 900), 0).scale,
    );
  });

  it('whole at any size of the room, any two of them, either way they are held', () => {
    for (const first of PHONES) {
      for (const second of PHONES) {
        for (const orientation of ['portrait', 'landscape'] as const) {
          for (const width of [308, 420, 560, 694, 1100, 1800]) {
            for (const height of [320, 520, 900, 1300]) {
              const area = room(width, height);
              const { way, scale } = standOf([first, second], orientation, area, 0);
              const across = way === 'row' ? (width - area.gap) / 2 : width;
              const down = (way === 'column' ? (height - area.gap) / 2 : height) - area.around;
              for (const model of way === 'one' ? [first] : [first, second]) {
                const frame = frameOf(model, orientation);
                const border = bezelAt(model, scale) * 2;
                expect(Math.round(frame.width * scale) + border).toBeLessThanOrEqual(across + 1);
                expect(Math.round(frame.height * scale) + border).toBeLessThanOrEqual(down + 1);
              }
            }
          }
        }
      }
    }
  });
});

describe('the phones a tab draws', () => {
  it('are the project’s; before any pick the tab’s own, else the first of the list', () => {
    const none = { model: null, secondModel: null };
    expect(phonesOf(null, none)).toEqual(['iphone-18-pro']);
    expect(phonesOf(null, { model: 'pixel-10', secondModel: 'iphone-air' })).toEqual([
      'pixel-10',
      'iphone-air',
    ]);
    expect(phonesOf(['iphone-17e'], { model: 'pixel-10', secondModel: 'iphone-air' })).toEqual([
      'iphone-17e',
    ]);
  });
});
