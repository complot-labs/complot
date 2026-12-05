import { describe, expect, it } from 'vitest';
import { quarterHour, skyAt, wallDots, wallPaths } from './sky';

describe('the sky of the wallpaper', () => {
  it('is light through the day and dark at night', () => {
    expect(skyAt(13).day).toBe(1);
    expect(skyAt(2).day).toBe(0);
    expect(skyAt(23.5).day).toBe(0);
  });

  it('gets lighter through the morning and darker through the evening', () => {
    const morning = [5.5, 6.5, 7.5, 8.5, 9].map((hour) => skyAt(hour).day);
    expect([...morning].sort((a, b) => a - b)).toEqual(morning);
    expect(morning[0]).toBe(0);
    expect(morning.at(-1)).toBe(1);
    const evening = [17, 18, 19, 20, 20.5].map((hour) => skyAt(hour).day);
    expect([...evening].sort((a, b) => b - a)).toEqual(evening);
    expect(evening.at(-1)).toBe(0);
  });

  it('is warm at sunrise and sunset only', () => {
    expect(skyAt(6.5).warm).toBe(1);
    expect(skyAt(19.5).warm).toBe(1);
    expect(skyAt(13).warm).toBe(0);
    expect(skyAt(1).warm).toBe(0);
  });

  it('shows the sun by day and the moon by night, highest in the middle', () => {
    expect(skyAt(13).body.kind).toBe('sun');
    expect(skyAt(13).body.up).toBeCloseTo(1, 5);
    expect(skyAt(7).body.up).toBeLessThan(skyAt(10).body.up);
    expect(skyAt(1).body.kind).toBe('moon');
    expect(skyAt(6.5).body.up).toBeCloseTo(0, 5);
    for (let hour = 0; hour < 24; hour += 0.25) {
      const { body, day, warm } = skyAt(hour);
      expect(body.across).toBeGreaterThanOrEqual(0.14);
      expect(body.across).toBeLessThanOrEqual(0.86);
      expect(body.up).toBeGreaterThanOrEqual(0);
      expect(day).toBeGreaterThanOrEqual(0);
      expect(day).toBeLessThanOrEqual(1);
      expect(warm).toBeLessThanOrEqual(1);
    }
  });

  it('names the part of the day', () => {
    expect(skyAt(8).part).toBe('morning');
    expect(skyAt(14).part).toBe('day');
    expect(skyAt(19).part).toBe('evening');
    expect(skyAt(23).part).toBe('night');
    expect(skyAt(3).part).toBe('night');
    expect(skyAt(27).part).toBe(skyAt(3).part);
  });

  it('reads the hour to the quarter', () => {
    expect(quarterHour(new Date(2026, 0, 1, 7, 44))).toBe(7.5);
    expect(quarterHour(new Date(2026, 0, 1, 23, 59))).toBe(23.75);
  });
});

describe('the picture of the wallpaper', () => {
  it('is the same for the same hour, size and agent, and differs between agents', () => {
    const one = wallDots(40, 50, skyAt(9), 'agent-a');
    expect(wallDots(40, 50, skyAt(9), 'agent-a')).toEqual(one);
    expect(wallDots(40, 50, skyAt(9), 'agent-b')).not.toEqual(one);
  });

  it('has stars only when it is dark, and a body in the sky at any hour', () => {
    const night = wallDots(40, 50, skyAt(1), 'agent-a');
    const noon = wallDots(40, 50, skyAt(13), 'agent-a');
    expect(night.some((dot) => dot.ink === 'star')).toBe(true);
    expect(noon.some((dot) => dot.ink === 'star')).toBe(false);
    expect(night.some((dot) => dot.ink === 'shine')).toBe(true);
    expect(noon.some((dot) => dot.ink === 'shine')).toBe(true);
  });

  it('keeps every dot inside its cell and puts the hills at the bottom', () => {
    const dots = wallDots(36, 48, skyAt(16), 'agent-a');
    for (const dot of dots) {
      expect(dot.r).toBeGreaterThan(0);
      expect(dot.r).toBeLessThanOrEqual(0.42);
    }
    const lastRow = dots.filter((dot) => dot.row === 47);
    expect(lastRow).toHaveLength(36);
    expect(lastRow.every((dot) => dot.ink === 'near')).toBe(true);
    expect(dots.filter((dot) => dot.row === 0).every((dot) => dot.ink !== 'near')).toBe(true);
  });

  it('draws nothing for no room, and one path per ink otherwise', () => {
    expect(wallDots(0, 10, skyAt(9), 'x')).toEqual([]);
    const paths = wallPaths(wallDots(20, 24, skyAt(1), 'agent-a'));
    expect(Object.keys(paths).sort()).toEqual(['far', 'halo', 'haze', 'near', 'shine', 'star']);
    expect(paths.near.startsWith('M')).toBe(true);
  });
});
