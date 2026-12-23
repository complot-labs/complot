import { useEffect, useState } from 'react';
import { useCodeData } from '../../renderer/features/code/state';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import type { ProviderLimits } from '../../shared/sessions';
import { host } from '../host';
import { Wide } from '../parts/bits';
import { question } from '../parts/Question';
import { sayWhy } from '../parts/toast';
import { pocketStrings } from '../strings';
import { letGoOfAll } from './home';
import { road, useRoad } from './road';

/** The computer this phone is connected to: how much is left there, its notices, and the way out. */
export function Computer() {
  const s = useStrings(pocketStrings);
  const { name, status, push } = useRoad();
  const { providers } = useCodeData();
  const [limits, setLimits] = useState<readonly ProviderLimits[]>([]);
  useEffect(() => {
    host
      .call('sessions.limits')
      .then(setLimits)
      .catch(() => undefined);
  }, []);
  const used = limits.flatMap((one) => {
    const most = Math.max(...one.windows.map((window) => window.usedPercent));
    const tool = providers.find((provider) => provider.id === one.providerId);
    return one.windows.length === 0 || tool === undefined
      ? []
      : [{ id: tool.id, name: tool.name, percent: Math.round(most) }];
  });

  const toggle = (): void => {
    (push === 'on' ? road.push.stop() : road.push.ask()).catch(sayWhy);
  };
  const forget = async (): Promise<void> => {
    const yes = await question({
      title: s.forgetQuestion,
      body: s.forgetBody,
      choices: [{ id: 'yes', label: s.forget, main: true }],
    });
    if (yes === null) return;
    await road.forget().catch(() => undefined);
    await letGoOfAll();
    location.replace('/');
  };

  return (
    <div className="pk-computer">
      <div className="pk-computer-top">
        <Icon name="laptop" size={24} />
        <span className="pk-words">
          <b>{name ?? s.yourComputer}</b>
          <small>{status === 'open' ? s.connected : s.connecting}</small>
        </span>
      </div>
      <div className="pk-settings">
        {push !== 'unsupported' && (
          <button
            type="button"
            className="pk-set"
            role="switch"
            aria-checked={push === 'on'}
            disabled={push === 'blocked'}
            onClick={toggle}
          >
            <span>
              {s.notifications}
              {push === 'blocked' && <small>{s.notificationsBlocked}</small>}
            </span>
            {push !== 'blocked' && (
              <i className="pk-switch" data-on={push === 'on' ? '' : undefined} />
            )}
          </button>
        )}
        {used.map((one) => (
          <div className="pk-set" key={one.id}>
            {one.name}
            <span>{s.used(one.percent)}</span>
          </div>
        ))}
      </div>
      <Wide onPress={() => void forget()}>{s.forget}</Wide>
    </div>
  );
}
