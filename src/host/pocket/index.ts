import { join } from 'node:path';
import type { PocketState } from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import type { PeerInfo } from '../../shared/rpc/spec';
import * as v from '../files/validate';
import { type OsBridge, parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { findTailscale, Road, runner, type Served } from './road';
import { PocketService, type Sealer } from './service';
import { PocketStore, pocketMigrations } from './store';

/** The road is looked at this long after the window shows: nobody waits for a phone. */
const START_MS = 3000;

/** Without the system's store (a host outside the app) a secret lasts as long as the process. */
function sealerOf(os: OsBridge | null): Sealer {
  if (os !== null) {
    return { seal: (text) => os.encrypt(text), open: (sealed) => os.decrypt(sealed) };
  }
  const kept = new Map<string, string>();
  return {
    async seal(text) {
      const name = `kept:${kept.size}`;
      kept.set(name, text);
      return name;
    },
    async open(sealed) {
      const text = kept.get(sealed);
      if (text === undefined) throw new Error('Sealed by another process');
      return text;
    },
  };
}

/**
 * Tests and development only, never forwarded to a packaged build: `COMPLOT_TEST_POCKET_ADDRESS`
 * is an address of this computer that stands for the private network's; `COMPLOT_TEST_TAILSCALE`
 * a command line (a JSON list) in place of Tailscale's.
 */
function testAddress(): string | undefined {
  const given = process.env.COMPLOT_TEST_POCKET_ADDRESS;
  return given !== undefined && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(given) ? given : undefined;
}
function command(): readonly string[] | null {
  const given = process.env.COMPLOT_TEST_TAILSCALE;
  if (given !== undefined) return given === '' ? null : (JSON.parse(given) as string[]);
  const found = findTailscale();
  return found === null ? null : [found];
}

/** The way in from the person's phone. Off until they turn it on. */
export default defineDomain('pocket', {
  migrations: pocketMigrations,
  setup(ctx) {
    const store = new PocketStore(ctx.db);
    const os = parentPortBridge();
    const kernel = ctx.service('kernel');
    const address = testAddress();
    const road = new Road({
      run: runner(command),
      found: () => command() !== null,
      log: ctx.log.child('road'),
      open: async (url) => {
        if (os?.openUrl === undefined) throw new Error('The browser cannot be opened here');
        await os.openUrl(url);
      },
      served: () => {
        const kept = store.kept('served');
        return kept === null ? null : (JSON.parse(kept) as Served);
      },
      keepServed: (served) => store.keep('served', served === null ? null : JSON.stringify(served)),
    });
    const service = new PocketService({
      store,
      dataDir: ctx.dataDir,
      // Beside this bundle: `out/main` and `out/pocket`.
      pagesDir: process.env.COMPLOT_TEST_POCKET_PAGES ?? join(import.meta.dirname, '../pocket'),
      log: ctx.log,
      settings: ctx.settings,
      kernel,
      notify: ctx.service('notify'),
      road,
      sealer: sealerOf(os),
      emit: (event, payload) => ctx.emit(event, payload),
      busy: ctx.busy,
      small: async (path, width) => (await os?.small?.(path, width)) ?? null,
      ...(address === undefined ? {} : { address }),
    });
    service.listen();
    ctx.listen('terminal.output', ({ id, seq }) => service.output(id, seq));
    ctx.listen('notify.attentionChanged', ({ needsYou }) =>
      service.waiting(new Set(needsYou.map(({ key }) => key))),
    );
    ctx.afterLaunch(() => service.start(), START_MS);
    ctx.onShutdown(() => service.stop());

    /** The window's alone. A phone has no way here (`gate.ts`); this says it once more. */
    const own = <T>(peer: PeerInfo, answer: () => T): T => {
      if (peer.kind !== 'window' && peer.kind !== 'test') {
        throw new RpcError('pocket.closed', 'Only at the computer');
      }
      return answer();
    };
    const phoneOnly = (): never => {
      throw new RpcError('pocket.closed', 'Only a phone asks this');
    };
    const id = (params: unknown): string => v.nonEmpty(v.record(params).id, 'id', 64);

    return {
      state: (_params, peer) => own(peer, () => service.state()),
      turnOn: (_params, peer) => own(peer, (): Promise<PocketState> => service.turnOn()),
      turnOff: (_params, peer) => own(peer, () => service.turnOff()),
      refresh: (_params, peer) => own(peer, () => service.refresh()),
      openStep: (_params, peer) => own(peer, () => service.openStep()),
      tellPublicName: (_params, peer) => own(peer, () => service.tellPublicName()),
      invite: (_params, peer) => own(peer, () => service.invite()),
      endInvite: (_params, peer) => own(peer, () => service.endInvite()),
      answer: (params, peer) =>
        own(peer, () => service.answer(id(params), v.bool(v.record(params).letIn, 'letIn'))),
      remove: (params, peer) => own(peer, () => service.remove(id(params))),
      awake: () => service.awake(),
      // Answered for a phone by its own visit, before they come here.
      look: phoneOnly,
      watch: phoneOnly,
      file: phoneOnly,
      pushKey: phoneOnly,
      subscribe: phoneOnly,
      unsubscribe: phoneOnly,
    };
  },
});
