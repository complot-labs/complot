import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownStatusOf, type ProviderStatus } from '../../../shared/sessions';
import type { DriverContext, ProviderProbe } from '../driver';
import { sessionStrings } from '../strings';
import { ProviderRegistry } from './providers';
import { ManualDriver, silent } from './testing';

/** A tool whose own account is signed out or in, as a test sets it. */
class OwnDriver extends ManualDriver {
  state: ProviderProbe['state'] = 'signedOut';

  override async probe(): Promise<ProviderProbe> {
    const probe = await super.probe();
    return this.state === 'ready'
      ? probe
      : { ...probe, state: this.state, reason: 'Signed out of its own account' };
  }
}

async function setup() {
  const driver = new OwnDriver('tool', 'Tool');
  const changes: (readonly ProviderStatus[])[] = [];
  const providers = new ProviderRegistry({
    loaders: { tool: async () => ({ default: () => driver }) },
    context: (id): DriverContext => ({
      cacheDir: join('C:/nowhere', id),
      log: silent,
      executableOverride: null,
    }),
    log: silent,
    strings: () => sessionStrings.en,
    onChange: (statuses) => changes.push(statuses),
    retryDelaysMs: [],
  });
  await providers.load();
  await providers.probe();
  changes.length = 0;
  return { driver, providers, changes };
}

describe('a tool signed in through its account in use', () => {
  it('counts as signed in everywhere while an added account in use is, its own state kept', async () => {
    const { driver, providers, changes } = await setup();
    expect(providers.status('tool')?.state).toBe('signedOut');

    providers.signedInElsewhere('tool', true);
    const status = providers.status('tool');
    expect(status).toMatchObject({
      state: 'ready',
      reason: null,
      own: { state: 'signedOut', reason: 'Signed out of its own account' },
      capabilities: driver.capabilities,
    });
    expect(providers.statuses()[0]?.state).toBe('ready');
    expect(changes).toHaveLength(1);
    expect(changes[0]?.[0]?.state).toBe('ready');
    // Where the own account itself is shown, it is still signed out.
    if (status === undefined) throw new Error('no status');
    expect(ownStatusOf(status)).toMatchObject({ state: 'signedOut' });
    expect(ownStatusOf(status).own).toBeUndefined();

    // Said again: nothing new is announced.
    providers.signedInElsewhere('tool', true);
    expect(changes).toHaveLength(1);

    // A probe again keeps the answer; the own account signs in: it speaks for itself.
    await providers.probe();
    expect(providers.status('tool')?.state).toBe('ready');
    driver.state = 'ready';
    await providers.probe();
    expect(providers.status('tool')?.own).toBeUndefined();

    // The added account signs out, and the own one too: signed out again.
    driver.state = 'signedOut';
    await providers.probe();
    providers.signedInElsewhere('tool', false);
    expect(providers.status('tool')).toMatchObject({ state: 'signedOut' });
    expect(providers.status('tool')?.own).toBeUndefined();
  });

  it('never makes a tool ready that is not installed or failed to answer', async () => {
    const { driver, providers, changes } = await setup();
    driver.state = 'error';
    await providers.probe();
    changes.length = 0;
    providers.signedInElsewhere('tool', true);
    expect(providers.status('tool')?.state).toBe('error');
    expect(changes).toHaveLength(0);
  });
});
