/**
 * The composer's warning line: once a plan window of the thread's tool passes
 * the warning share (Settings › Accounts, 90 % unless changed), one quiet line
 * above the message says which window, how full, and when it resets. Beside a
 * notice that already writes that reset it keeps the meter and leaves the
 * hour to the notice.
 */
import './usage.css';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Icon } from '../../ui';
import { useThreadLimits } from '../accounts/store';
import { clockText, percentText } from '../settings/data/usage-model';
import { limitName, resetToWrite, warningWindow } from './model';
import { useUsage } from './store';
import { usageStrings } from './strings';

interface Warning {
  readonly text: string;
  /** Which window and how full: the part in the state's colour. */
  readonly head: string;
  /** When it resets, in the quiet ink: it carries no state. */
  readonly reset: string | null;
  /** The window is full, not only close to it. */
  readonly full: boolean;
}

function useWarning(
  providerId: string | null,
  said: number | null,
  threadId: string | null | undefined,
): Warning | null {
  const s = useStrings(usageStrings);
  const language = useLanguage();
  const warnAt = useSetting('limits.warnAt');
  // Keyed by account: a thread in an added account reads that account's figure.
  const limits = useThreadLimits(threadId, useUsage().limits);
  if (providerId === null) return null;
  const window = warningWindow(
    limits?.find((entry) => entry.providerId === providerId),
    warnAt,
  );
  if (window === null) return null;
  const now = Date.now();
  const name = limitName(window, s);
  const percent = percentText(window.usedPercent);
  const full = window.usedPercent >= 100;
  // A full window is said as the card and the popover say it.
  const head = full ? s.reachedOf(name) : s.warning(name, percent);
  const resets = resetToWrite(window, said, now);
  const reset = resets === null ? null : s.lineResets(clockText(resets, now, language));
  const text = reset === null ? head : `${head} · ${reset}`;
  return { text, head, reset, full };
}

/** The line's words, or `null` when nothing is near its limit. */
export function useUsageWarning(
  providerId: string | null,
  threadId?: string | null,
): string | null {
  return useWarning(providerId, null, threadId)?.text ?? null;
}

export interface UsageWarningProps {
  readonly providerId: string | null;
  /** A reset the thread already writes in a notice of its last turn (`resetSaid`): not said again. */
  readonly said?: number | null;
  /** The thread on screen: one in an added account warns of that account's figure. */
  readonly threadId?: string | null;
}

export function UsageWarning({ providerId, said = null, threadId }: UsageWarningProps) {
  const warning = useWarning(providerId, said, threadId);
  if (warning === null) return null;
  return (
    <p className="usage-warning" role="status" data-tone={warning.full ? 'bad' : 'warn'}>
      <Icon name="gauge" size={14} />
      <span data-numeric="">
        {warning.head}
        {warning.reset !== null && (
          <span className="usage-warning-reset">
            {'\u00a0· '}
            {warning.reset}
          </span>
        )}
      </span>
    </p>
  );
}
