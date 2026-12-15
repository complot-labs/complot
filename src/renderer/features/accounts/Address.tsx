/**
 * An account's address, half hidden: the first letters and the domain, more of them when another
 * address of the person's begins the same way. One small control shows it whole and hides it
 * again; the whole address is in the page only while it is shown, and never after the window
 * went to the tray or was minimized. A name that is not an address is shown as it is.
 */

import { accountKey, isAddress, maskAddress } from '../../../shared/accounts';
import { useStrings } from '../../lib/i18n';
import { IconButton } from '../../ui';
import { setShown, useShown } from './store';
import { accountsStrings } from './strings';
import './accounts.css';

export function Address({
  providerId,
  text,
  others = [],
}: {
  readonly providerId: string;
  readonly text: string;
  /** The person's other addresses: enough is shown to tell this one from them. */
  readonly others?: readonly string[];
}) {
  const s = useStrings(accountsStrings);
  const key = accountKey(providerId, text);
  const shown = useShown(key);
  if (!isAddress(text)) return <span className="acc-address">{text}</span>;
  return (
    <span className="acc-address" data-address={shown ? 'shown' : 'masked'}>
      <span className="acc-address-text">{shown ? text : maskAddress(text, others)}</span>
      <IconButton
        icon={shown ? 'eye-off' : 'eye'}
        label={shown ? s.hideAddress : s.showAddress}
        size={24}
        tooltipSide="top"
        className="acc-address-toggle"
        onClick={() => setShown(key, !shown)}
      />
    </span>
  );
}
