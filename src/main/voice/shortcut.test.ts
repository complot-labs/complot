import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../host/kernel/database';
import { runMigrations } from '../../host/kernel/migrations';
import { silent } from '../../host/sessions/engine/testing';
import { settingsMigrations } from '../../host/settings/migrations';
import { SettingsStore } from '../../host/settings/store';
import type { VoiceShortcutStatus } from '../../shared/bridge';
import { acceleratorFor, GlobalShortcut, type HotKeys } from './shortcut';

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

/** The system's hot keys with several chords: some held by other programs, some by Complot. */
function keyboard(heldElsewhere: readonly string[]) {
  const elsewhere = new Set(heldElsewhere);
  const mine = new Map<string, () => void>();
  const keys: HotKeys = {
    register: (accelerator, run) => {
      if (elsewhere.has(accelerator) || mine.has(accelerator)) return false;
      mine.set(accelerator, run);
      return true;
    },
    unregister: (accelerator) => {
      mine.delete(accelerator);
    },
  };
  return { elsewhere, mine, keys };
}

describe('keys the person chooses', () => {
  it('taken, then other keys chosen: registered at once, the switch untouched', () => {
    const sys = keyboard([CHORD]);
    const reported: VoiceShortcutStatus[] = [];
    const shortcut = new GlobalShortcut({
      keys: sys.keys,
      accelerator: CHORD,
      run: () => undefined,
      onStatus: (status) => reported.push(status),
    });
    shortcut.apply(true);
    expect(shortcut.status).toBe('taken');
    shortcut.rebind('Ctrl+Alt+Shift+F9');
    expect(shortcut.status).toBe('registered');
    expect([...sys.mine.keys()]).toEqual(['Ctrl+Alt+Shift+F9']);
    expect(reported).toEqual(['taken', 'registered']);
  });

  it('lets the old keys go when new ones are chosen', () => {
    const sys = keyboard([]);
    const shortcut = new GlobalShortcut({
      keys: sys.keys,
      accelerator: CHORD,
      run: () => undefined,
      onStatus: () => undefined,
    });
    shortcut.apply(true);
    expect([...sys.mine.keys()]).toEqual([CHORD]);
    shortcut.rebind('Ctrl+Alt+Shift+F10');
    expect([...sys.mine.keys()]).toEqual(['Ctrl+Alt+Shift+F10']);
    // New keys another program holds: the old ones stay free all the same.
    sys.elsewhere.add('Ctrl+Alt+Shift+F11');
    shortcut.rebind('Ctrl+Alt+Shift+F11');
    expect(sys.mine.size).toBe(0);
    expect(shortcut.status).toBe('taken');
  });

  it('only remembers new keys while the shortcut is off, and takes them when turned on', () => {
    const sys = keyboard([]);
    const shortcut = new GlobalShortcut({
      keys: sys.keys,
      accelerator: CHORD,
      run: () => undefined,
      onStatus: () => undefined,
    });
    shortcut.rebind('Ctrl+Alt+Shift+F9');
    expect(sys.mine.size).toBe(0);
    expect(shortcut.status).toBe('off');
    shortcut.apply(true);
    expect([...sys.mine.keys()]).toEqual(['Ctrl+Alt+Shift+F9']);
  });

  it('keys that cannot be registered read as taken', () => {
    const shortcut = new GlobalShortcut({
      keys: {
        register: () => {
          throw new Error('conversion failure');
        },
        unregister: () => undefined,
      },
      accelerator: CHORD,
      run: () => undefined,
      onStatus: () => undefined,
    });
    shortcut.apply(true);
    expect(shortcut.status).toBe('taken');
  });

  it('the keys survive a restart: stored, read back, and asked for first', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, [{ domain: 'settings', migrations: settingsMigrations }], silent);
    new SettingsStore(db, silent).set({ key: 'voice.globalKeys', value: 'Ctrl+Alt+Shift+F9' });
    const again = new SettingsStore(db, silent);
    expect(again.get('voice.globalKeys')).toBe('Ctrl+Alt+Shift+F9');
    const sys = keyboard([]);
    const shortcut = new GlobalShortcut({
      keys: sys.keys,
      accelerator: acceleratorFor(again.get('voice.globalKeys')),
      run: () => undefined,
      onStatus: () => undefined,
    });
    shortcut.apply(true);
    expect([...sys.mine.keys()]).toEqual(['Ctrl+Alt+Shift+F9']);
  });

  it('names the default when the stored keys cannot be registered', () => {
    expect(acceleratorFor('Ctrl+Alt+Space')).toBe('Ctrl+Alt+Space');
    expect(acceleratorFor('Meta+Shift+ArrowUp')).toBe('Shift+Super+Up');
    expect(acceleratorFor('F9')).toBe('Ctrl+Alt+Space');
  });
});
