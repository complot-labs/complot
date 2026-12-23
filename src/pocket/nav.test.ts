import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: { readonly state: unknown }) => void;

/** The phone's history as the page sees it: `go` and `back` land a moment later, as real ones do. */
class Phone {
  entries: unknown[] = [null];
  at = 0;
  listeners: Listener[] = [];
  get length(): number {
    return this.entries.length;
  }
  get state(): unknown {
    return this.entries[this.at];
  }
  pushState(state: unknown): void {
    this.entries = [...this.entries.slice(0, this.at + 1), structuredClone(state)];
    this.at++;
  }
  replaceState(state: unknown): void {
    this.entries[this.at] = structuredClone(state);
  }
  go(by: number): void {
    setTimeout(() => {
      const to = this.at + by;
      if (to < 0 || to >= this.entries.length) return;
      this.at = to;
      for (const listener of this.listeners) listener({ state: this.state });
    }, 1);
  }
}

let phone: Phone;
let nav: typeof import('./nav');
const settle = (): void => {
  vi.advanceTimersByTime(50);
};
const where = (): string =>
  nav.nav
    .get()
    .stack.map((screen) => `${screen.at} ${screen.id}`)
    .join(' > ');

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  phone = new Phone();
  vi.stubGlobal('history', phone);
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('window', {
    addEventListener: (_: string, listener: Listener) => phone.listeners.push(listener),
  });
  nav = await import('./nav');
  nav.followHistory();
});

const thread = (id: string) => ({ at: 'thread', id }) as const;

describe('going about', () => {
  it('goes in and out with the history beside it', () => {
    nav.open(thread('a'));
    nav.open({ at: 'changes', id: 'a' });
    expect([where(), phone.at]).toEqual(['thread a > changes a', 2]);
    nav.back();
    // The page is there before the browser is.
    expect([where(), phone.at]).toEqual(['thread a', 2]);
    settle();
    expect([where(), phone.at]).toEqual(['thread a', 1]);
  });

  it('follows the phone’s own way back', () => {
    nav.open(thread('a'));
    nav.open({ at: 'changes', id: 'a' });
    phone.go(-1);
    settle();
    expect(where()).toBe('thread a');
    expect(nav.nav.get().leaving).toEqual({ at: 'changes', id: 'a' });
    phone.go(-1);
    settle();
    expect(where()).toBe('');
  });

  it('two steps back in one moment are two in the history', () => {
    nav.open(thread('a'));
    nav.open({ at: 'changes', id: 'a' });
    nav.back();
    nav.back();
    settle();
    expect([where(), phone.at]).toEqual(['', 0]);
  });

  it('a screen opened right after a step back takes its step', () => {
    nav.open(thread('a'));
    nav.back();
    nav.open(thread('b'));
    settle();
    expect([where(), phone.at]).toEqual(['thread b', 1]);
    nav.back();
    settle();
    expect([where(), phone.at]).toEqual(['', 0]);
  });

  it('leaves what is gone, and what was over it', () => {
    nav.open(thread('a'));
    nav.open({ at: 'changes', id: 'a' });
    nav.leave('a');
    settle();
    expect([where(), phone.at]).toEqual(['', 0]);
  });

  it('is where it was when the phone reads the page again', async () => {
    nav.open(thread('a'));
    vi.resetModules();
    const again = await import('./nav');
    again.followHistory();
    expect(again.nav.get().stack).toEqual([thread('a')]);
    again.back();
    settle();
    expect(phone.at).toBe(0);
  });
});

describe('what stands over a screen', () => {
  it('closes by the phone’s way back, the last one first', () => {
    const closed: string[] = [];
    nav.standOver(() => closed.push('under'));
    nav.standOver(() => closed.push('over'));
    phone.go(-1);
    settle();
    expect(closed).toEqual(['over']);
    phone.go(-1);
    settle();
    expect(closed).toEqual(['over', 'under']);
    expect(phone.at).toBe(0);
  });

  it('gives its step back when it closes by itself', () => {
    const gone = nav.standOver(() => undefined);
    gone();
    settle();
    expect(phone.at).toBe(0);
    // Said twice (it closed as its screen left), it is one step.
    gone();
    settle();
    expect(phone.at).toBe(0);
  });

  it('is closed by a screen that opens from it, in one step', () => {
    let open = true;
    nav.standOver(() => {
      open = false;
    });
    nav.open(thread('new'));
    settle();
    expect([open, where(), phone.at]).toEqual([false, 'thread new', 1]);
  });
});

describe('a step of the history', () => {
  it('reads nothing it does not know', () => {
    expect(
      nav.readStep({ stack: [{ at: 'thread', id: 'a' }, { at: 'moon', id: 'b' }, 7] }),
    ).toEqual({
      pocket: true,
      stack: [{ at: 'thread', id: 'a' }],
      depth: 0,
    });
    expect(nav.readStep('x').stack).toEqual([]);
  });
});
