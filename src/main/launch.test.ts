import { describe, expect, it } from 'vitest';
import type { LogFields, Logger } from '../node/log';
import { parseStorageAction } from '../shared/storage';
import { LaunchTimes, parseMarks } from './launch';

function recording() {
  const lines: { message: string; fields: LogFields | undefined }[] = [];
  const keep = (message: string, fields?: LogFields) => void lines.push({ message, fields });
  const log: Logger = { debug: keep, info: keep, warn: keep, error: keep, child: () => log };
  return { log, lines };
}

describe('the line about a launch', () => {
  it('is written once, as the window shows, with each milestone’s first time', () => {
    const { log, lines } = recording();
    let now = 0;
    const launch = new LaunchTimes(log, () => now);
    for (const [step, at] of [
      ['electron', 200],
      ['window', 300],
      ['page', 350],
      ['script', 900],
      ['script', 950],
      ['host', 1000],
    ] as const) {
      now = at;
      launch.mark(step);
    }
    launch.page({ script: 500, whole: 1100 });
    now = 1500;
    launch.mark('shown');
    // The window shown again, or a page read again, is no launch.
    now = 90_000;
    launch.mark('shown');
    launch.mark('picture');
    expect(lines).toEqual([
      {
        message: 'launch',
        fields: {
          electron: 200,
          window: 300,
          script: 900,
          host: 1000,
          shown: 1500,
          page: { at: 350, script: 500, whole: 1100 },
        },
      },
    ]);
  });

  it('takes only names and times from the page', () => {
    expect(parseMarks({ script: 12.6, 'not a name!': 1, late: Number.NaN, words: 'x' })).toEqual({
      script: 13,
    });
    expect(parseMarks('script')).toEqual({});
    expect(parseMarks(null)).toEqual({});
  });
});

describe('what the window may ask about a database that does not open', () => {
  it('is another try, its folder, or a copy by name', () => {
    expect(parseStorageAction({ type: 'again', copy: 'x' })).toEqual({ type: 'again' });
    expect(parseStorageAction({ type: 'folder' })).toEqual({ type: 'folder' });
    expect(parseStorageAction({ type: 'restore', copy: 'a.db' })).toEqual({
      type: 'restore',
      copy: 'a.db',
    });
    for (const value of [null, 'again', { type: 'delete' }, { type: 'restore' }]) {
      expect(parseStorageAction(value)).toBeNull();
    }
  });
});
