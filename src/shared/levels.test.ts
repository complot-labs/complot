import { describe, expect, it } from 'vitest';
import { siteName } from './browser';
import { levelOf, liftedBy, spendingAt } from './levels';
import type { ControlOption, SessionControl } from './sessions';

const option = (id: string, risk: ControlOption['risk'], unavailable: string | null = null) => ({
  id,
  label: id,
  hint: null,
  risk,
  group: null,
  unavailable,
});

/** A tool's own access control, in its own words: three modes, one of which asks nothing. */
const access = (value: string, unavailable: string | null = null): SessionControl => ({
  id: 'permissionMode',
  role: 'access',
  label: 'Permissions',
  options: [
    option('default', 'none'),
    option('acceptEdits', 'elevated'),
    option('bypassPermissions', 'unrestricted', unavailable),
  ],
  value,
  defaultValue: 'default',
  applies: 'nextTurn',
});

describe('the level an agent works at', () => {
  it('is the tool’s own top mode when the person chose it, whatever the app’s level says', () => {
    for (const chosen of ['ask', 'guided', 'free'] as const) {
      const controls = [access('bypassPermissions')];
      expect(levelOf(controls, { permissionMode: 'bypassPermissions' }, chosen)).toBe('free');
      expect(
        liftedBy(controls, { permissionMode: 'bypassPermissions' })?.map((o) => o.label),
      ).toEqual(['bypassPermissions']);
    }
  });

  it('keeps the app’s own level at the tool’s careful and widened modes', () => {
    for (const mode of ['default', 'acceptEdits']) {
      for (const chosen of ['ask', 'guided', 'free'] as const) {
        expect(levelOf([access(mode)], { permissionMode: mode }, chosen)).toBe(chosen);
      }
      expect(liftedBy([access(mode)], { permissionMode: mode })).toBeNull();
    }
  });

  it('needs every access control of the tool at its top: one alone does not lift the level', () => {
    // Two controls in the tool's own words: when it asks, and how far its commands reach.
    const approval = (value: string): SessionControl => ({
      id: 'approvalPolicy',
      role: 'access',
      label: 'Approval',
      options: [
        option('untrusted', 'none'),
        option('on-request', 'elevated'),
        option('never', 'unrestricted'),
      ],
      value,
      defaultValue: 'untrusted',
      applies: 'nextTurn',
    });
    const sandbox = (value: string): SessionControl => ({
      id: 'sandbox',
      role: 'access',
      label: 'Sandbox',
      options: [
        option('read-only', 'none'),
        option('workspace-write', 'none'),
        option('danger-full-access', 'unrestricted'),
      ],
      value,
      defaultValue: 'workspace-write',
      applies: 'nextTurn',
    });
    const both = [approval('untrusted'), sandbox('workspace-write')];
    const at = (a: string, b: string) => ({ approvalPolicy: a, sandbox: b });
    expect(levelOf(both, at('never', 'workspace-write'), 'guided')).toBe('guided');
    expect(levelOf(both, at('untrusted', 'danger-full-access'), 'ask')).toBe('ask');
    expect(levelOf(both, at('never', 'danger-full-access'), 'ask')).toBe('free');
    expect(liftedBy(both, at('never', 'danger-full-access'))?.map((o) => o.label)).toEqual([
      'never',
      'danger-full-access',
    ]);
    expect(liftedBy([], {})).toBeNull();
  });

  it('does not count a top mode the installed tool cannot use', () => {
    const controls = [access('bypassPermissions', 'Not in this version')];
    expect(levelOf(controls, { permissionMode: 'bypassPermissions' }, 'guided')).toBe('guided');
  });

  it('reads the value the agent keeps before the control’s own', () => {
    const controls = [access('default')];
    expect(levelOf(controls, { permissionMode: 'bypassPermissions' }, 'ask')).toBe('free');
    expect(levelOf([access('bypassPermissions')], { permissionMode: 'default' }, 'ask')).toBe(
      'ask',
    );
  });

  it('is the app’s own level for a tool that has no access control at all', () => {
    expect(levelOf([], {}, 'guided')).toBe('guided');
    expect(levelOf([], {}, 'free')).toBe('free');
  });
});

describe('spending at each level', () => {
  // Three choices × full permission or not: "Without asking" only counts with full permission.
  it('buys without a card only with full permission and "Without asking"', () => {
    expect(spendingAt('free', 'without')).toBe('without');
    expect(spendingAt('free', 'ask')).toBe('ask');
    expect(spendingAt('free', 'never')).toBe('never');
    for (const level of ['ask', 'guided'] as const) {
      expect(spendingAt(level, 'without')).toBe('ask');
      expect(spendingAt(level, 'ask')).toBe('ask');
      expect(spendingAt(level, 'never')).toBe('never');
    }
  });
});

describe('how a site is named', () => {
  it('is its host, without the scheme, the port or the page', () => {
    expect(siteName('http://shop.test:58937/checkout')).toBe('shop.test');
    expect(siteName('https://www.shop.example/a?b=1')).toBe('shop.example');
    expect(siteName('https://Shop.Example')).toBe('shop.example');
    expect(siteName('shop.example:8443')).toBe('shop.example');
  });

  it('keeps the port on a local or numeric address, where it tells two sites apart', () => {
    expect(siteName('http://localhost:5173/')).toBe('localhost:5173');
    expect(siteName('http://127.0.0.1:3000/x')).toBe('127.0.0.1:3000');
    expect(siteName('http://[::1]:8080/')).toBe('[::1]:8080');
    expect(siteName('http://192.168.1.4:8000')).toBe('192.168.1.4:8000');
    expect(siteName('http://localhost/')).toBe('localhost');
  });

  it('gives back what is not an address as it came', () => {
    expect(siteName('not an address')).toBe('not an address');
    expect(siteName('')).toBe('');
  });
});
