import { useEffect, useRef, useState } from 'react';
import type { PocketInvite, PocketState } from '../../../shared/pocket';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button, Dialog, Icon } from '../../ui';
import { errorText } from '../settings/data/resource';
import { QrCode } from './QrCode';
import { pocket } from './state';
import { phoneStrings } from './strings';

/** Where a phone gets Tailscale: its maker's page sends each to its own store. */
const APP_PAGE = 'https://tailscale.com/download';

type Code =
  | { readonly state: 'making' }
  | { readonly state: 'ready'; readonly invite: PocketInvite }
  | { readonly state: 'over' }
  | { readonly state: 'failed'; readonly reason: string };

export interface ConnectPhoneProps {
  readonly open: boolean;
  readonly state: PocketState;
  readonly onClose: () => void;
}

/**
 * The box that lets a phone in: a code to scan, a new one each time it opens, then the phone that
 * asks with the number it shows, then its name. Closing it throws the code away.
 */
export function ConnectPhone({ open, state, onClose }: ConnectPhoneProps) {
  const s = useStrings(phoneStrings);
  const [code, setCode] = useState<Code>({ state: 'making' });
  const [app, setApp] = useState(false);
  /** The phones that were there when it opened: another one is the one just let in. */
  const [before, setBefore] = useState<ReadonlySet<string>>(new Set());
  const deny = useRef<HTMLButtonElement>(null);
  const asking = state.asking;
  const fresh = state.phones.find((phone) => !before.has(phone.id));

  const make = (): void => {
    setCode({ state: 'making' });
    host
      .call('pocket.invite')
      .then((invite) => setCode({ state: 'ready', invite }))
      .catch((error: unknown) => setCode({ state: 'failed', reason: errorText(error) }));
  };

  // Opening it makes a code; closing it, however it closes, ends that one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only opening and closing count.
  useEffect(() => {
    if (!open) return;
    setApp(false);
    setBefore(new Set(state.phones.map((phone) => phone.id)));
    make();
    return () => {
      host.call('pocket.endInvite').catch(() => undefined);
    };
  }, [open]);

  useEffect(() => {
    if (code.state !== 'ready') return;
    const left = code.invite.expiresAt - Date.now();
    const timer = setTimeout(() => setCode({ state: 'over' }), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [code]);

  // A phone that was turned down, or gave up: the code it used is gone with it.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && asking === null && fresh === undefined) setCode({ state: 'over' });
    asked.current = asking !== null;
  }, [asking, fresh]);

  const answer = (letIn: boolean): void => {
    if (asking === null) return;
    host
      .call('pocket.answer', { id: asking.id, letIn })
      .then((next) => pocket.set(next))
      .catch(() => void pocket.refresh());
    if (!letIn) onClose();
  };

  // The question is the person's to read first: Enter does not let anyone in.
  useEffect(() => {
    if (asking !== null) deny.current?.focus();
  }, [asking]);

  if (asking !== null) {
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={s.wants(asking.name)}
        description={s.compare}
        initialFocus={deny}
        actions={
          <>
            <Button ref={deny} variant="outline" onClick={() => answer(false)}>
              {s.deny}
            </Button>
            <Button variant="outline" onClick={() => answer(true)}>
              {s.allow}
            </Button>
          </>
        }
      >
        <div className="phone-ask">
          <strong className="phone-number">{asking.number}</strong>
          <p className="phone-line">{s.grants}</p>
        </div>
      </Dialog>
    );
  }

  if (fresh !== undefined) {
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={s.connected(fresh.name)}
        actions={
          <Button variant="primary" onClick={onClose}>
            {s.done}
          </Button>
        }
      >
        <div className="phone-ask">
          <Icon name="smartphone" size={20} />
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={s.connect}
      description={app ? s.getAppScan : s.scan}
      initialFocus="panel"
      actions={
        <>
          <Button onClick={() => setApp(!app)}>{app ? s.installed : s.getApp}</Button>
          <Button variant="outline" onClick={onClose}>
            {s.close}
          </Button>
        </>
      }
    >
      <div className="phone-code">
        {app ? (
          <QrCode text={APP_PAGE} label={s.code} />
        ) : code.state === 'ready' ? (
          <QrCode text={code.invite.url} label={s.code} />
        ) : (
          <div className="phone-qr-none" role="status">
            {code.state === 'over' && <p>{s.expired}</p>}
            {code.state === 'failed' && <p>{code.reason}</p>}
            {code.state !== 'making' && (
              <Button variant="outline" size={28} onClick={make}>
                {s.newCode}
              </Button>
            )}
          </div>
        )}
        {!app && <p className="phone-line">{s.first}</p>}
      </div>
    </Dialog>
  );
}
