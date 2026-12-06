import { describe, expect, it } from 'vitest';
import { parseUpdateState } from './updates';

describe('an update state from across a process boundary', () => {
  it('keeps where the installer of a failed update is', () => {
    const installer = 'https://updates.example.test/win/Complot-Setup-0.4.0.exe';
    expect(
      parseUpdateState({ kind: 'error', message: 'Checksum', checkedAt: 1, installer }),
    ).toEqual({ kind: 'error', message: 'Checksum', checkedAt: 1, installer });
  });

  it('keeps a failure the updater gave no reason for, and no installer when none is known', () => {
    expect(
      parseUpdateState({ kind: 'error', message: '', checkedAt: null, installer: null }),
    ).toEqual({ kind: 'error', message: '', checkedAt: null, installer: null });
    // From a sender that does not say: nothing is known.
    expect(parseUpdateState({ kind: 'error', message: 'x', checkedAt: null })).toEqual({
      kind: 'error',
      message: 'x',
      checkedAt: null,
      installer: null,
    });
  });

  it('never passes on an installer address that is not a web address', () => {
    for (const installer of ['file:///C:/x.exe', 'javascript:alert(1)', 'not a url', 42]) {
      expect(
        parseUpdateState({ kind: 'error', message: 'x', checkedAt: null, installer }),
      ).toBeUndefined();
    }
  });
});
