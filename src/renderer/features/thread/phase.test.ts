import { describe, expect, it } from 'vitest';
import type { Item, ToolCategory } from '../../../shared/sessions';
import { calmLeft } from './calm';
import { elapsedRoom, formatElapsed } from './format';
import { signOf } from './phase';

const item = (value: object): Item => ({ id: 'i', turnId: 't', seq: 0, at: 0, ...value }) as Item;
const tool = (category: ToolCategory): Item => item({ kind: 'tool', tool: { category } });

describe('what a running turn is doing', () => {
  it('thinks between its steps and while it reasons', () => {
    expect(signOf(null)).toBe('think');
    expect(signOf(item({ kind: 'reasoning', text: '', streaming: true }))).toBe('think');
  });

  it('works on a step, writes an answer, and is several at once while a helper works', () => {
    expect(signOf(tool('command'))).toBe('work');
    expect(signOf(tool('agent'))).toBe('team');
    expect(signOf(item({ kind: 'text', text: 'Hello', streaming: true }))).toBe('write');
  });
});

describe('words that change by themselves', () => {
  it('stand for their moment before the next may take their place', () => {
    expect(calmLeft(1000, 1100, 400)).toBe(300);
    expect(calmLeft(1000, 1400, 400)).toBe(0);
    expect(calmLeft(1000, 9000, 400)).toBe(0);
  });
});

describe('the clock of a turn', () => {
  it('has the room of the widest reading of the unit it is in', () => {
    for (const seconds of [0, 9, 10, 59, 60, 61, 599, 600, 3599, 3600, 40_000]) {
      const ms = seconds * 1000;
      expect(elapsedRoom(ms).length).toBeGreaterThanOrEqual(formatElapsed(ms).length);
    }
  });

  it('changes its room only when the unit or the tens of minutes do', () => {
    const rooms = Array.from({ length: 3600 }, (_, second) => elapsedRoom(second * 1000));
    expect(new Set(rooms).size).toBe(3);
  });
});
