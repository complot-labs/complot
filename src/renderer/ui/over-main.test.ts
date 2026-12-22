import { describe, expect, it } from 'vitest';
import { FORM_WIDTH, QUESTION_WIDTH, withRoom } from './over-main';

/** Where a dialog of this width ends, with the 24 px it keeps at each side. */
const edges = (window: number, sides: { left: number; right: number }, width: number) => {
  const given = withRoom(sides, window, width);
  const room = window - given.left - given.right - 48;
  const own = Math.min(width, window - 48, room);
  const from = given.left + 24 + (room - own) / 2;
  return { ...given, own, from, to: from + own };
};

describe('a dialog over the main area', () => {
  const docked = { left: 264, right: 6 };

  it('stands over the middle of it while it has the room', () => {
    expect(withRoom(docked, 1280, FORM_WIDTH)).toEqual(docked);
    expect(withRoom(docked, 720, QUESTION_WIDTH)).toEqual(docked);
  });

  it('goes over the sidebar as far as it needs in a narrow window, and stays whole', () => {
    const form = edges(720, docked, FORM_WIDTH);
    expect(form).toMatchObject({ left: 106, right: 6, own: FORM_WIDTH });
    expect(form.from).toBeGreaterThanOrEqual(24);
    expect(form.to).toBeLessThanOrEqual(720 - 24);
  });

  it('takes the window when even that is narrower than it', () => {
    expect(edges(420, { left: 264, right: 6 }, FORM_WIDTH)).toMatchObject({
      left: 0,
      right: 0,
      own: 372,
      from: 24,
      to: 396,
    });
  });
});
