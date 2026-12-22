import { describe, expect, it } from 'vitest';
import { createAsked } from './asked';

function line() {
  const waits: { rest: (() => void) | null; release: (() => void) | null } = {
    rest: null,
    release: null,
  };
  let made = 0;
  const asked = createAsked({
    make: () => {
      made += 1;
    },
    rested: (run) => {
      waits.rest = run;
      return () => {
        waits.rest = null;
      };
    },
    released: (run) => {
      waits.release = run;
      return () => {
        waits.release = null;
      };
    },
  });
  return { asked, waits, made: () => made };
}

describe('controls made when they are asked for', () => {
  it('are made once the pointer rests on the line, not as it passes over', () => {
    const { asked, waits, made } = line();
    asked.enter();
    asked.leave();
    expect(waits.rest).toBeNull();
    expect(made()).toBe(0);
    asked.enter();
    waits.rest?.();
    expect(made()).toBe(1);
    asked.enter();
    asked.focus();
    asked.press();
    expect(waits.release).toBeNull();
    expect(made()).toBe(1);
  });

  it('are made at once when the keys come to the line', () => {
    const { asked, made } = line();
    asked.focus();
    expect(made()).toBe(1);
  });

  it('never change under a press: it is over first, and the focus it brings waits too', () => {
    const { asked, waits, made } = line();
    asked.enter();
    // Pressed before the pointer had rested: the rest is called off.
    asked.press();
    expect(waits.rest).toBeNull();
    asked.focus();
    asked.enter();
    // It ends elsewhere: it is waited for all the same.
    asked.leave();
    expect(made()).toBe(0);
    waits.release?.();
    expect(made()).toBe(1);
  });

  it('leave nothing waiting when the line goes', () => {
    const { asked, waits, made } = line();
    asked.enter();
    asked.dispose();
    expect(waits.rest).toBeNull();
    asked.press();
    asked.dispose();
    expect(waits.release).toBeNull();
    expect(made()).toBe(0);
  });
});
