import { useEffect } from 'react';
import { useStrings } from '../../renderer/lib/i18n';
import { createStore, useStore } from '../../renderer/lib/store';
import { Icon } from '../../renderer/ui/Icon';
import type { UpdateState } from '../../shared/updates';
import { host } from '../host';
import { question } from '../parts/Question';
import { sayWhy } from '../parts/toast';
import { useRoad } from '../road/road';
import { pocketStrings } from '../strings';

/** The computer looks every four hours by itself: an opening asks it again after this long. */
const LOOK_MS = 10 * 60_000;

const update = createStore<UpdateState>({ kind: 'none' });
host.on('updates.changed', (state) => update.set(state));

/**
 * A newer Complot waits on the computer: one line on the first screen, and its press. The question
 * is asked here, as nobody may be there to answer it.
 */
export function Update() {
  const s = useStrings(pocketStrings);
  const open = useRoad().status === 'open';
  const state = useStore(update);
  useEffect(() => {
    if (!open) return;
    host
      .call('updates.state')
      .then((now) => {
        update.set(now);
        const old = now.kind === 'idle' && Date.now() - (now.checkedAt ?? 0) > LOOK_MS;
        return old ? host.call('updates.check') : undefined;
      })
      .catch(() => undefined);
  }, [open]);
  if (state.kind !== 'ready' && state.kind !== 'restarting') return null;
  const install = async (): Promise<void> => {
    const yes = await question({
      title: s.updateQuestion(state.version),
      body: s.updateBody,
      choices: [{ id: 'yes', label: s.update, main: true }],
    });
    if (yes !== null) await host.call('updates.install').catch(sayWhy);
  };
  return (
    <div className="pk-hint" data-update={state.kind}>
      <Icon name="download" size={20} />
      <p>{state.kind === 'ready' ? s.updateReady(state.version) : s.updating}</p>
      {state.kind === 'ready' && (
        <button type="button" className="pk-hint-act" data-last="" onClick={() => void install()}>
          {s.update}
        </button>
      )}
    </div>
  );
}
