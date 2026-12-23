import { useEffect, useState } from 'react';
import type { PocketRoad, PocketState } from '../../../shared/pocket';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import {
  Button,
  CopyButton,
  confirm,
  Icon,
  RelativeTime,
  SettingsCard,
  SettingsRow,
  Switch,
} from '../../ui';
import { errorText, useResource } from '../settings/data/resource';
import { ErrorLine, Value } from '../settings/pages/parts';
import { ConnectPhone } from './ConnectPhone';
import { pocket } from './state';
import { phoneStrings } from './strings';
import './phone.css';

const MAX_PHONES = 5;

/** The road read anew in the host; what it finds comes as `pocket.changed` too. */
function look(): void {
  host
    .call('pocket.refresh', undefined, { timeoutMs: 90_000 })
    .then((next) => pocket.set(next))
    .catch(() => undefined);
}

/** Settings › Phone: the way in, what it still lacks, and the phones that have it. */
export function PhonePage() {
  const s = useStrings(phoneStrings);
  const { value: state, error } = useResource(pocket);
  const [connecting, setConnecting] = useState(false);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  // Read again each time the page opens, and while a step is missing each time the person comes back
  // to the window: it is finished outside the app.
  const lacks = state?.on === true && state.road?.step !== 'ready';
  useEffect(() => {
    void pocket.refresh().then(look);
  }, []);
  useEffect(() => {
    if (!lacks) return;
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [lacks]);

  if (state === undefined) {
    return error === null ? null : (
      <SettingsCard label={s.way}>
        <div className="settings-block">
          <ErrorLine text={s.didNotWork} reason={error} onRetry={() => pocket.refresh()} />
        </div>
      </SettingsCard>
    );
  }

  const run = async (method: 'pocket.turnOn' | 'pocket.turnOff' | 'pocket.refresh') => {
    setWorking(true);
    setFailed(null);
    try {
      pocket.set(await host.call(method, undefined, { timeoutMs: 120_000 }));
    } catch (reason) {
      setFailed(errorText(reason));
      void pocket.refresh();
    } finally {
      setWorking(false);
    }
  };

  const turn = async (on: boolean): Promise<void> => {
    if (!on) return run('pocket.turnOff');
    if (!state.toldPublicName) {
      const yes = await confirm({ title: s.askOn, body: s.askOnBody, confirmLabel: s.turnOn });
      if (!yes) return;
      pocket.set(await host.call('pocket.tellPublicName'));
    }
    return run('pocket.turnOn');
  };

  const ready = state.on && state.road?.step === 'ready';
  return (
    <>
      <SettingsCard label={s.way}>
        <SettingsRow label={s.use} tip={s.useTip} helper={s.useNeeds}>
          {(labelId) => (
            <Switch
              checked={state.on}
              onCheckedChange={(on) => void turn(on)}
              labelledBy={labelId}
            />
          )}
        </SettingsRow>
        {state.on && (
          <RoadRow
            road={state.road}
            working={working}
            onAgain={() => void run('pocket.refresh')}
            onFailed={setFailed}
          />
        )}
        {failed !== null && (
          <p className="settings-block settings-note" data-tone="bad" role="alert">
            {failed}
          </p>
        )}
      </SettingsCard>
      {(ready || state.phones.length > 0) && (
        <Phones state={state} ready={ready} onConnect={() => setConnecting(true)} />
      )}
      <ConnectPhone
        open={(connecting || state.asking !== null) && ready}
        state={state}
        onClose={() => setConnecting(false)}
      />
    </>
  );
}

/** What a missing step says, the press it needs, and a line where there is none to give. */
interface Step {
  readonly label: string;
  readonly act?: string;
  readonly line?: string | null;
}

interface RoadRowProps {
  readonly road: PocketRoad | null;
  readonly working: boolean;
  readonly onAgain: () => void;
  readonly onFailed: (reason: string) => void;
}

/** The one step the way still lacks, with the press it needs; its address once it lacks none. */
function RoadRow({ road, working, onAgain, onFailed }: RoadRowProps) {
  const s = useStrings(phoneStrings);
  if (road === null) return <SettingsRow label={s.looking} />;
  if (road.step === 'ready') {
    const address = road.address ?? '';
    return (
      <SettingsRow label={s.address}>
        <Value mono>{address.replace('https://', '')}</Value>
        <CopyButton text={address} />
      </SettingsRow>
    );
  }
  const { label, act, line }: Step = {
    install: { label: s.install, act: s.installAct },
    closed: { label: s.closed, line: s.closedLine },
    otherUser: { label: s.otherUser, line: s.otherUserLine },
    signIn: { label: s.signIn, act: s.signInAct },
    approve: { label: s.approve, act: s.approveAct },
    start: { label: s.start, act: s.turnOn },
    https: { label: s.https, act: s.httpsAct },
    busy: { label: s.busy, line: s.busyLine },
    public: { label: s.open, line: s.openLine },
    // In its own words, as they are: whoever reads them knows more than we do.
    failed: { label: s.failed, line: road.detail },
  }[road.step];
  // The button turns until the page is open: Tailscale may take a moment to give it.
  const open = (): Promise<void> =>
    host
      .call('pocket.openStep', undefined, { timeoutMs: 90_000 })
      .catch((error: unknown) => onFailed(errorText(error)));
  return (
    <SettingsRow
      label={label}
      leading={<Icon name="triangle-alert" size={16} className="phone-lacks" />}
      {...(line == null ? {} : { helper: line })}
    >
      <Button size={28} loading={working} onClick={onAgain}>
        {s.again}
      </Button>
      {act !== undefined && (
        <Button size={28} variant="outline" onClick={open}>
          {act}
        </Button>
      )}
    </SettingsRow>
  );
}

interface PhonesProps {
  readonly state: PocketState;
  readonly ready: boolean;
  readonly onConnect: () => void;
}

function Phones({ state, ready, onConnect }: PhonesProps) {
  const s = useStrings(phoneStrings);
  const remove = (id: string): void => {
    host
      .call('pocket.remove', { id })
      .then((next) => pocket.set(next))
      .catch(() => void pocket.refresh());
  };
  return (
    <SettingsCard
      label={s.phones}
      {...(ready && state.phones.length < MAX_PHONES
        ? {
            trailing: (
              <Button size={28} variant="outline" onClick={onConnect}>
                {s.connect}
              </Button>
            ),
          }
        : {})}
    >
      {state.phones.length === 0 && <p className="settings-block settings-note">{s.none}</p>}
      {state.phones.map((phone) => (
        <SettingsRow
          key={phone.id}
          label={phone.name}
          leading={<Icon name="smartphone" size={16} />}
          detail={phone.here ? s.here : <RelativeTime date={phone.seenAt} />}
        >
          <Button
            size={28}
            variant="outline"
            aria-label={s.removeOne(phone.name)}
            onClick={() => remove(phone.id)}
          >
            {s.remove}
          </Button>
        </SettingsRow>
      ))}
      <p className="settings-block settings-note">{s.power}</p>
    </SettingsCard>
  );
}
