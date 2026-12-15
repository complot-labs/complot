import { type ReactNode, useEffect, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Button, Tooltip } from '../../../ui';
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
  /** Try again. A promise it returns keeps the button busy until it settles. */
  readonly onRetry?: () => unknown;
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
