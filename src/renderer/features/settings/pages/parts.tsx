import { type ReactNode, useEffect, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Button, Tooltip } from '../../../ui';
import { isEmail, maskEmail } from '../data/usage-model';
import { settingsStrings } from '../strings';

/** The time now, refreshed while something on screen counts from it. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export interface ErrorLineProps {
  /** What failed, in a few words. */
  readonly text: string;
  /** Why, as the host or the tool said it: on hover. */
  readonly reason?: string | null;
  readonly onRetry?: () => void;
}

/** A failure, in one line: what, a way to try again, and the reason on hover. */
export function ErrorLine({ text, reason, onRetry }: ErrorLineProps) {
  const s = useStrings(settingsStrings);
  const line = <span tabIndex={reason ? 0 : undefined}>{text}</span>;
  return (
    <span className="settings-error" role="alert">
      {reason ? (
        <Tooltip label={reason} side="top">
          {line}
        </Tooltip>
      ) : (
        line
      )}
      {onRetry !== undefined && (
        <Button size={24} variant="outline" onClick={onRetry}>
          {s.retry}
        </Button>
      )}
    </span>
  );
}

/**
 * An account label. An email shows as `a…@example.com` until the pointer or
 * the focus is on it, so it is never read over a shoulder or caught in a
 * screenshot.
 */
export function Masked({ text }: { readonly text: string }) {
  if (!isEmail(text)) return <span className="settings-value">{text}</span>;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: focus reveals the address, as hover does
    <span className="settings-masked settings-value" tabIndex={0}>
      <span data-part="mask">{maskEmail(text)}</span>
      <span data-part="full">{text}</span>
    </span>
  );
}

/** A value that is only shown. */
export function Value({
  children,
  mono,
}: {
  readonly children: ReactNode;
  readonly mono?: boolean;
}) {
  return <span className={mono ? 'settings-value font-code' : 'settings-value'}>{children}</span>;
}
