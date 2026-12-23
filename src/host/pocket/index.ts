import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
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
import { type PocketTestHooks, pocketTestHooks } from './test-hooks';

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
      const name = randomUUID();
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

/** `out/pocket`, from wherever in `out/main` the build put this. */
function ownPages(from: string): string {
  const near = join(from, '../pocket');
  return existsSync(join(near, 'index.html')) ? near : join(from, '../../pocket');
}

function tailscale(): readonly string[] | null {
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
    const browser = ctx.service('browser');
    // Compiled out of the release build, with everything it reads.
    const hooks: Partial<PocketTestHooks> =
      import.meta.env.MODE === 'package' ? {} : pocketTestHooks();
    const { address } = hooks;
    const command = hooks.command ?? tailscale;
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
      pagesDir: hooks.pages ?? ownPages(import.meta.dirname),
      log: ctx.log,
      settings: ctx.settings,
      kernel,
      notify: ctx.service('notify'),
      road,
      sealer: sealerOf(os),
      emit: (event, payload) => ctx.emit(event, payload),
      busy: ctx.busy,
      browser: () => browser.screens,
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
      screenLook: phoneOnly,
      screenTake: phoneOnly,
      screenGive: phoneOnly,
      screenTap: phoneOnly,
      screenScroll: phoneOnly,
      screenType: phoneOnly,
      screenKey: phoneOnly,
      screenChoose: phoneOnly,
      screenGo: phoneOnly,
      screenOpen: phoneOnly,
    };
  },
});
