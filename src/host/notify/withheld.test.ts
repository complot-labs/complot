import { describe, expect, it } from 'vitest';
import type { NotifyRequest, Presence } from '../../shared/notify';
import { fromNotification } from './index';
import { decide, Pace, type RuleInput } from './rules';
import { HELD_MS, stillDue, Withheld } from './withheld';

const NOW = 1_800_000_000_000;

const ask: NotifyRequest = {
  kind: 'needsYou',
  title: 'Scout',
  body: 'Open shop.test?',
  target: { kind: 'agent', agentId: 'a1', threadId: 't1' },
};

/** The person looks at Scout's conversation in the focused window, having just sent it a line. */
const looking: Presence = {
  focused: true,
  visible: true,
  threadId: null,
  agentId: 'a1',
  typedAt: NOW - 50,
};
const inTray: Presence = { ...looking, focused: false, visible: false };

const input = (presence: Presence, now: number): RuleInput => ({
  request: ask,
  choice: 'desktop',
  presence,
  sounds: true,
  taskbar: true,
  quiet: false,
  now,
});

const always = () => true;

describe('an ask held back because it was in sight', () => {
  it('was never said when the window went to the tray as it came: decided on the last report', () => {
    // The window is already in the tray, but its report has not reached the host: the ask is
    // decided as seen, and an ask raises one notification only.
    const outcome = decide(input(looking, NOW), new Pace());
    expect(outcome.delivery).toBeNull();
    expect(outcome.reason).toBe('onScreen');
  });

  it('is said once when the next report, a moment later, says its target left the screen', () => {
    const held = new Withheld();
    held.hold(ask, NOW);
    const due = held.release(inTray, NOW + 30, always);
    expect(due).toEqual([ask]);
    // Said with what the window says now: on the desktop.
    expect(decide(input(inTray, NOW + 30), new Pace()).delivery).toBe('desktop');
    expect(held.release(inTray, NOW + 60, always)).toEqual([]);
  });

  it('is held back as typing too when the window was not focused', () => {
    const typing = { ...looking, focused: false };
    expect(decide(input(typing, NOW), new Pace()).reason).toBe('typing');
    const held = new Withheld();
    held.hold(ask, NOW);
    expect(held.release(typing, NOW + 30, always)).toEqual([]);
    expect(held.release({ ...typing, visible: false }, NOW + 40, always)).toEqual([ask]);
  });

  it('stays quiet while its target is still in sight, and once answered', () => {
    const held = new Withheld();
    held.hold(ask, NOW);
    expect(held.release({ ...looking, typedAt: NOW + 10 }, NOW + 20, always)).toEqual([]);
    // The person looked at another agent, but the ask was answered meanwhile.
    expect(held.release({ ...looking, agentId: 'a2' }, NOW + 40, () => false)).toEqual([]);
    expect(held.release(inTray, NOW + 60, always)).toEqual([]);
  });

  it('is let go after a moment: the person had it in front of them', () => {
    const held = new Withheld();
    held.hold(ask, NOW);
    expect(held.release(inTray, NOW + HELD_MS + 1, always)).toEqual([]);
    expect(held.release(inTray, NOW + HELD_MS + 2, always)).toEqual([]);
  });

  it('keeps asks only: a finished turn on screen was seen as it came', () => {
    const held = new Withheld();
    held.hold({ ...ask, kind: 'done', body: 'Done' }, NOW);
    expect(held.release(inTray, NOW + 30, always)).toEqual([]);
  });
});

describe('a stopped watch held back because it was in sight', () => {
  // As the agents domain raises it: needs the person, about that watch and that stop.
  const stopped = fromNotification({
    title: 'Scout',
    body: 'Score stopped: signed out. Sign in on Scout’s computer to start it again.',
    agentId: 'a1',
    threadId: 't1',
    urgency: 'high',
    about: { kind: 'watch', id: 'w1', stoppedAt: NOW - 5 },
  });
  /** Scout waits for nothing (a stop is no ask); the watch is stopped since `at`, or runs. */
  const there = (at: number | null) => ({
    waits: () => false,
    watchStopped: (id: string) => (id === 'w1' ? at : null),
  });

  it('is said once when the window leaves the screen and the watch is still stopped', () => {
    const held = new Withheld();
    held.hold(stopped, NOW);
    const due = (request: NotifyRequest) => stillDue(request, there(NOW - 5));
    expect(held.release(inTray, NOW + 30, due)).toEqual([stopped]);
    expect(held.release(inTray, NOW + 60, due)).toEqual([]);
  });

  it('is not said once the watch runs again or stopped anew (that stop says itself)', () => {
    for (const at of [null, NOW + 10]) {
      const held = new Withheld();
      held.hold(stopped, NOW);
      expect(held.release(inTray, NOW + 30, (request) => stillDue(request, there(at)))).toEqual([]);
    }
  });

  it('is kept apart from an ask of the same agent held at the same moment', () => {
    const held = new Withheld();
    held.hold(stopped, NOW);
    held.hold(ask, NOW + 5);
    const due = (request: NotifyRequest) =>
      stillDue(request, { ...there(NOW - 5), waits: () => true });
    expect(held.release(inTray, NOW + 30, due)).toEqual([stopped, ask]);
  });
});
