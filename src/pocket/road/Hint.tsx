import { useState } from 'react';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { Sheet } from '../parts/Sheet';
import { sayWhy } from '../parts/toast';
import { pocketStrings } from '../strings';
import { askInstall, atHome, isApple, isSafari, useInstall } from './home';
import { road, useRoad } from './road';

const DISMISSED = 'complot.hint';
const dismissed = (what: string): boolean => {
  try {
    return (localStorage.getItem(DISMISSED) ?? '').split(' ').includes(what);
  } catch {
    return false;
  }
};

/**
 * One line on the first screen, at most, for what the phone can still do: stand on the Home Screen,
 * then tell the person when something needs them. Each is asked by a press, once, and let go for
 * good.
 */
export function Hint() {
  const s = useStrings(pocketStrings);
  const { push } = useRoad();
  const install = useInstall();
  const [, draw] = useState(0);
  const [steps, setSteps] = useState(false);
  const what =
    !atHome && (install !== null || isApple)
      ? 'home'
      : (push === 'ask' || push === 'off') && (atHome || !isApple)
        ? 'notices'
        : null;
  if (what === null || dismissed(what)) return null;
  const drop = (): void => {
    try {
      localStorage.setItem(DISMISSED, `${localStorage.getItem(DISMISSED) ?? ''} ${what}`.trim());
    } catch {
      // It is said again at the next opening.
    }
    draw((count) => count + 1);
  };
  const go = (): void => {
    if (what === 'notices') road.push.ask().catch(sayWhy);
    else if (install !== null) askInstall();
    else setSteps(true);
  };
  return (
    <div className="pk-hint">
      <Icon name={what === 'home' ? 'smartphone' : 'bell'} size={20} />
      <p>{what === 'home' ? s.homeHint : s.noticeHint}</p>
      <button type="button" className="pk-hint-act" onClick={go}>
        {what === 'home' ? s.add : s.turnOn}
      </button>
      <button type="button" aria-label={s.dismiss} onClick={drop}>
        <Icon name="x" size={16} />
      </button>
      <Sheet open={steps} onClose={() => setSteps(false)} label={s.homeTitle}>
        <HomeSteps />
      </Sheet>
    </div>
  );
}

/** Safari has no question of its own for this: its two presses, shown. */
function HomeSteps() {
  const s = useStrings(pocketStrings);
  if (!isSafari) {
    return (
      <div className="pk-steps">
        <h2>{s.homeTitle}</h2>
        <p>{s.homeSafari}</p>
      </div>
    );
  }
  return (
    <div className="pk-steps">
      <h2>{s.homeTitle}</h2>
      <ol>
        <li>
          <span className="pk-step">
            <Icon name="upload" size={20} />
          </span>
          <span>
            {s.homeShare}
            <small>{s.homeShareWhere}</small>
          </span>
        </li>
        <li>
          <span className="pk-step">
            <Icon name="plus" size={20} />
          </span>
          <span>
            {s.homeAdd}
            <small>{s.homeAddWhere}</small>
          </span>
        </li>
      </ol>
    </div>
  );
}
