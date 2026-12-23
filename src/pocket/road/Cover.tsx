import { type ReactNode, useState } from 'react';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { AppMark } from '../../renderer/features/motif/mark/AppMark';
import { useLanguage, useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { clockTime, type Language } from '../../shared/i18n';
import { Wide } from '../parts/bits';
import { type PocketStrings, pocketStrings } from '../strings';
import { letGoOfAll } from './home';
import { road, useRoad } from './road';

const DAY = 86_400_000;
const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** "Today at 2:02 pm", "Tuesday at 9:15 am", "December 3 at 9:15 am". */
export function whenSeen(at: number, now: number, language: Language, s: PocketStrings): string {
  const clock = clockTime(at, language);
  const days = Math.round((dayOf(now) - dayOf(at)) / DAY);
  if (days <= 0) return s.todayAt(clock);
  if (days === 1) return s.yesterdayAt(clock);
  const day = new Intl.DateTimeFormat(
    language,
    days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' },
  ).format(at);
  return s.dayAt(day, clock);
}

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
        <Whole mark={<AppMark size={48} />} title={s.scanTitle} body={s.scanBody} />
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
