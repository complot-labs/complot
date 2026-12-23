import { type ReactNode, useState } from 'react';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { AppMark } from '../../renderer/features/motif/mark/AppMark';
import { useLanguage, useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { Wide } from '../parts/bits';
import { pocketStrings } from '../strings';
import { isIcon, letGoOfAll } from './home';
import { road, useRoad } from './road';
import { whenSeen } from './when';

/** One sentence and one action over the whole screen: a state of the road that is not "open". */
function Whole({
  mark,
  title,
  body,
  children,
}: {
  readonly mark: ReactNode;
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <main className="pk-cover">
      {mark}
      <h1>{title}</h1>
      <p>{body}</p>
      {children}
    </main>
  );
}

/** Starts this phone again as one the computer never knew. */
const startOver = (): void => {
  void letGoOfAll().finally(() => location.replace('/'));
};

/** What stands in front of the page while the road is not open. Null: nothing does. */
export function useCover(): ReactNode {
  const s = useStrings(pocketStrings);
  const language = useLanguage();
  const { status, number, lastSeen, name } = useRoad();
  const [trying, setTrying] = useState(false);
  const computer = name ?? s.yourComputer;
  switch (status) {
    case 'pairing':
      return number === null ? (
        <Whole
          mark={<AppMark size={48} />}
          title={s.scanTitle}
          body={isIcon ? s.scanFromIcon : s.scanBody}
        />
      ) : (
        <Whole mark={<AppMark size={48} />} title={s.connectTo(computer)} body={s.connectBody}>
          <strong>{number}</strong>
          <small role="status">
            <WorkingIndicator size={14} pattern="think" /> {s.waitingFor(computer)}
          </small>
        </Whole>
      );
    case 'refused':
      return <Whole mark={<AppMark size={48} />} title={s.refusedTitle} body={s.refusedBody} />;
    case 'removed':
      return (
        <Whole
          mark={<Far icon="smartphone" />}
          title={s.removedTitle}
          body={s.removedBody(computer)}
        >
          <Wide main onPress={startOver}>
            {s.connectAgain}
          </Wide>
        </Whole>
      );
    case 'away':
      return (
        <Whole mark={<Far icon="unplug" />} title={s.awayTitle(computer)} body={s.awayBody}>
          <Wide
            main
            busy={trying}
            onPress={() => {
              setTrying(true);
              setTimeout(() => setTrying(false), 1600);
              road.retry();
            }}
          >
            {s.tryAgain}
          </Wide>
          {lastSeen !== null && (
            <small>{s.lastSeen(whenSeen(lastSeen, Date.now(), language, s))}</small>
          )}
        </Whole>
      );
    case 'connecting':
      // This phone never saw the computer yet: there is nothing of it to show meanwhile.
      return lastSeen === null ? (
        <Whole mark={<AppMark size={48} />} title={s.connectTo(computer)} body={s.connecting}>
          <small>
            <WorkingIndicator size={14} pattern="think" />
          </small>
        </Whole>
      ) : null;
    default:
      return null;
  }
}

function Far({ icon }: { readonly icon: 'unplug' | 'smartphone' }) {
  return (
    <span className="pk-far">
      <Icon name={icon} size={40} />
    </span>
  );
}
