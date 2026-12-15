import { describe, expect, it } from 'vitest';
import { accountKey, OWN_HOME, type SignIn } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import {
  accountName,
  addressesOf,
  canRename,
  failureLine,
  nameOf,
  offersTerminal,
  wayOf,
} from './model';
import { accountsStrings } from './strings';

const s = accountsStrings.en;

function tool(id: string, label: string | null): ProviderStatus {
  return {
    id,
    name: id,
    state: 'ready',
    reason: null,
    version: '1.0.0',
    path: null,
    account: label === null ? null : { label, plan: null },
    capabilities: [],
    missing: {},
  };
}

function failed(failure: SignIn['failure']): SignIn {
  return {
    providerId: 'codex',
    homeId: 'own',
    phase: 'failed',
    startedAt: 1,
    url: null,
    code: null,
    question: null,
    failure,
    detail: null,
    exitCode: null,
  };
}

describe('account names', () => {
  it('are read by tool and account, whatever the case of the address', () => {
    const labels = [
      { providerId: 'codex', key: accountKey('codex', 'ana.lopez@example.com'), label: 'Main' },
      { providerId: 'claude', key: accountKey('claude', 'ana.lopez@example.com'), label: 'Work' },
      { providerId: 'grok', key: 'home', label: 'Main 2' },
    ];
    expect(nameOf(labels, 'codex', 'Ana.Lopez@example.com')).toBe('Main');
    expect(nameOf(labels, 'claude', 'ana.lopez@example.com')).toBe('Work');
    expect(nameOf(labels, 'codex', 'otro@example.com')).toBeNull();
    // A tool that names no address keeps one name for its one account.
    expect(nameOf(labels, 'grok', '')).toBe('Main 2');
    expect(nameOf(labels, 'codex', null)).toBeNull();
  });

  it('are given to added accounts only: a tool’s own account reads as the account it is', () => {
    const labels = [
      // Kept from 0.2.1 / 0.2.2, when the own account could be renamed: stored, never shown.
      { providerId: 'codex', key: accountKey('codex', 'own@example.com'), label: 'a' },
      { providerId: 'opencode', key: 'home', label: 'Mine' },
      { providerId: 'codex', key: accountKey('codex', 'two@example.com', 'h2'), label: 'a2' },
      { providerId: 'grok', key: accountKey('grok', null, 'h3'), label: 'Side' },
    ];
    expect(accountName(labels, 'codex', OWN_HOME, 'own@example.com')).toBeNull();
    expect(accountName(labels, 'opencode', OWN_HOME, null)).toBeNull();
    expect(accountName(labels, 'codex', 'h2', 'two@example.com')).toBe('a2');
    // An added account the tool names no address for is named by its home.
    expect(accountName(labels, 'grok', 'h3', null)).toBe('Side');
    expect(accountName(labels, 'codex', 'h9', 'nine@example.com')).toBeNull();
    expect(canRename(OWN_HOME)).toBe(false);
    expect(canRename('h2')).toBe(true);
  });

  it('half hide an address apart from the person’s other ones', () => {
    expect(
      addressesOf([
        tool('codex', 'julian.work@example.com'),
        tool('claude', 'Acme'),
        tool('grok', null),
        tool('cursor', 'julian.home@example.com'),
      ]),
    ).toEqual(['julian.work@example.com', 'julian.home@example.com']);
  });
});

describe('a sign-in that went wrong', () => {
  it('says how, in the app’s words, and offers the terminal only where it mends it', () => {
    expect(failureLine(failed('exit'), 'Codex', 'codex login', s)).toBe('The Codex sign-in failed');
    expect(failureLine(failed('notSignedIn'), 'Codex', 'codex login', s)).toBe(
      'Codex still has nobody signed in',
    );
    expect(failureLine(failed('timeout'), 'Codex', 'codex login', s)).toBe(s.failedTimeout);
    expect(failureLine(failed('notStarted'), 'Codex', 'codex login', s)).toBe(
      'Could not start codex login',
    );
    expect(failureLine(failed('terminal'), 'Codex', 'codex login', s)).toBe(
      'Codex asks for this in a terminal',
    );
    expect(offersTerminal(failed('terminal'))).toBe(true);
    expect(offersTerminal(failed('notStarted'))).toBe(true);
    expect(offersTerminal(failed('exit'))).toBe(false);
    expect(offersTerminal(failed('timeout'))).toBe(false);
  });

  it('finds the way a tool signs in', () => {
    const ways = [
      {
        providerId: 'codex',
        kind: 'app' as const,
        why: null,
        command: 'codex login',
        signOut: 'codex logout',
      },
    ];
    expect(wayOf(ways, 'codex')?.command).toBe('codex login');
    expect(wayOf(ways, 'grok')).toBeNull();
  });
});
