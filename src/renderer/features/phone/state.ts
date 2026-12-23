import type { PocketState } from '../../../shared/pocket';
import { host } from '../../lib/host';
import { createResource } from '../settings/data/resource';

/** How the way in from a phone stands, as the host has it. */
export const pocket = createResource<PocketState>(() => host.call('pocket.state'));

host.on('pocket.changed', (state) => pocket.set(state));
