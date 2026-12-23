import { describe, expect, it, vi } from 'vitest';

const nothing = (): undefined => undefined;
/** Main's side of the window: whatever is asked of it answers nothing. */
const bridge: unknown = new Proxy(nothing, { get: () => bridge });
vi.stubGlobal('window', {
  complot: bridge,
  location: { hash: '', origin: '' },
  addEventListener: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing }),
});
vi.stubGlobal('document', { documentElement: { dataset: {} }, addEventListener: nothing });

const { shortcuts } = await import('./shortcuts');
const { conflictsOf, entriesOf } = await import('../features/settings/pages/shortcuts-model');

describe('the keys as they come', () => {
  it('no two that can be on screen at once share theirs, but the ones that step aside', () => {
    expect([...conflictsOf(entriesOf(shortcuts, {})).keys()]).toEqual([]);
  });
});
