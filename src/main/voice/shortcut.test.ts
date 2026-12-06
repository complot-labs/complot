import { describe, expect, it } from 'vitest';
import type { VoiceShortcutStatus } from '../../shared/bridge';
import { GlobalShortcut, type HotKeys } from './shortcut';

const CHORD = 'Ctrl+Alt+Space';

/** The system's hot keys: one chord, which another program may hold. */
function system(heldElsewhere: boolean) {
  const state = {
    heldElsewhere,
    mine: null as (() => void) | null,
    asked: 0,
  };
  const keys: HotKeys = {
    register: (accelerator, run) => {
      state.asked++;
      if (accelerator !== CHORD || state.heldElsewhere || state.mine !== null) return false;
      state.mine = run;
      return true;
    },
    unregister: () => {
      state.mine = null;
    },
  };
  return { state, keys };
}

function make(heldElsewhere: boolean) {
  const sys = system(heldElsewhere);
  const reported: VoiceShortcutStatus[] = [];
  let presses = 0;
  const shortcut = new GlobalShortcut({
    keys: sys.keys,
    accelerator: CHORD,
    run: () => presses++,
    onStatus: (status) => reported.push(status),
  });
  return { ...sys, shortcut, reported, presses: () => presses };
}

describe('the system-wide dictation shortcut', () => {
  it('holds a free chord while wanted and lets it go when not', () => {
    const t = make(false);
    t.shortcut.apply(true);
    expect(t.shortcut.status).toBe('registered');
    t.state.mine?.();
    expect(t.presses()).toBe(1);
    t.shortcut.apply(false);
    expect(t.shortcut.status).toBe('off');
    expect(t.state.mine).toBeNull();
    expect(t.reported).toEqual(['registered', 'off']);
  });

  it('says taken while another program holds the chord', () => {
    const t = make(true);
    t.shortcut.apply(true);
    expect(t.shortcut.status).toBe('taken');
    expect(t.state.mine).toBeNull();
  });

  it('takes the chord once the other program lets go, when asked again', () => {
    const t = make(true);
    t.shortcut.apply(true);
    t.shortcut.retry();
    expect(t.shortcut.status).toBe('taken');
    t.state.heldElsewhere = false;
    t.shortcut.retry();
    expect(t.shortcut.status).toBe('registered');
    t.state.mine?.();
    expect(t.presses()).toBe(1);
    // Each change is said once, however often it is asked.
    expect(t.reported).toEqual(['taken', 'registered']);
  });

  it('asks for nothing on a retry while off or already holding it', () => {
    const t = make(false);
    t.shortcut.retry();
    expect(t.state.asked).toBe(0);
    t.shortcut.apply(true);
    t.shortcut.retry();
    expect(t.state.asked).toBe(1);
    expect(t.shortcut.status).toBe('registered');
  });

  it('turning it off while taken asks nothing of the system', () => {
    const t = make(true);
    t.shortcut.apply(true);
    t.shortcut.apply(false);
    expect(t.shortcut.status).toBe('off');
    t.shortcut.retry();
    expect(t.state.asked).toBe(1);
  });

  it('lets the chord go on dispose', () => {
    const t = make(false);
    t.shortcut.apply(true);
    t.shortcut.dispose();
    expect(t.state.mine).toBeNull();
    expect(t.shortcut.status).toBe('off');
  });
});
