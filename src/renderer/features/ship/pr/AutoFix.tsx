import { useEffect, useId, useState } from 'react';
import type { PullRequestDetail } from '../../../../shared/hosting';
import type { ThreadWatch, WatchMode } from '../../../../shared/ship';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button, RelativeTime, Switch, Tooltip } from '../../../ui';
import type { ShipWords } from '../strings';
import { wakeSaid } from './next';

export interface AutoFixProps {
  readonly detail: PullRequestDetail;
  readonly watch: ThreadWatch;
  readonly words: ShipWords;
  /** Null: the thread follows the setting again. */
  readonly onMode: (mode: WatchMode | null) => void;
}

/**
 * The foot of the pull request's card: whether what fails goes to the agent by
 * itself. It starts turns on its own, so it is off until the person turns it
 * on, keeps the limit of times in a row, and says when it last woke the agent
 * and what for, until that passed. The first pull request a person opens asks; after that it is a
 * switch. The setting is what new pull requests start with.
 */
export function AutoFix({ detail, watch, words: s, onMode }: AutoFixProps) {
  const id = useId();
  const byDefault = useSetting('ship.watch');
  const offered = useSetting('ship.autofixOffered');
  const on = watch.effective === 'wake';
  // Asked on this visit, however the setting changes meanwhile; seen once, it is a switch.
  const [asking, setAsking] = useState(!offered && !on);
  useEffect(() => {
    if (!asking) return;
    return () => void setSetting('ship.autofixOffered', true);
  }, [asking]);

  const turn = (next: boolean): void => {
    setAsking(false);
    // Where the setting already says so, the thread goes on following it.
    if (next) onMode(byDefault === 'wake' ? null : 'wake');
    else onMode(byDefault === 'wake' ? 'notify' : null);
  };

  const { lastWake } = watch;
  const says = wakeSaid(detail, watch);
  const said =
    lastWake === null || says === null
      ? null
      : lastWake.what === ''
        ? s.woke
        : lastWake.kind === 'checksFailed'
          ? s.wokeForChecks(lastWake.what)
          : s.wokeForReview(lastWake.what);

  return (
    <div className="ship-auto" data-ship="auto-fix" data-asking={asking ? '' : undefined}>
      <div className="ship-auto-text">
        <Tooltip label={s.autoFixTip(watch.limit)} side="top">
          <span id={id} className="ship-auto-name">
            {s.autoFix}
          </span>
        </Tooltip>
        {says === 'limit' ? (
          <span className="ship-auto-said" data-tone="warn" data-ship="auto-fix-spent">
            {s.watchLimit(watch.limit)}
          </span>
        ) : (
          said !== null &&
          lastWake !== null && (
            <span className="ship-auto-said" data-ship="auto-fix-said">
              <span className="ship-auto-what">{said}</span>
              {' · '}
              <RelativeTime date={lastWake.at} />
            </span>
          )
        )}
      </div>
      {asking ? (
        <span className="ship-auto-acts">
          <Button size={28} data-ship="auto-fix-later" onClick={() => setAsking(false)}>
            {s.notNow}
          </Button>
          <Button
            size={28}
            variant="outline"
            data-ship="auto-fix-on"
            aria-describedby={id}
            onClick={() => turn(true)}
          >
            {s.turnOn}
          </Button>
        </span>
      ) : (
        <Switch checked={on} onCheckedChange={turn} labelledBy={id} />
      )}
    </div>
  );
}
