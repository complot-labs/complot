import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { fitScale, MOST_DRAWN, phoneById } from '../../../../shared/device';
import { useStrings } from '../../../lib/i18n';
import { EmptyState } from '../../../ui/EmptyState';
import { views } from '../../browser/views';
import type { ThreadContext } from '../../code/workbench';
import { AIR } from '../../desk/grid/fit';
import type { DockTabProps } from '../kinds';
import { useTravels } from '../parts/travels';
import { Loading } from '../parts/Waiting';
import { useExpoApp } from './app';
import { Phone, PhoneBody } from './Phone';
import { useDevicePage } from './page';
import { useProject } from './projects';
import type { PhoneState } from './sources';
import { deviceStrings } from './strings';
import './device-tab.css';

/** How long its place keeps its size before the page is told it (a window that is being sized). */
const SETTLE_MS = 160;

/** The phone as it is drawn: what its place takes the shape of. */
export type OnDrawn = (model: string, orientation: PhoneState['orientation']) => void;

export interface PhonePlaceProps {
  readonly tabId: string;
  readonly state: PhoneState;
  /** The project's own, with the folder whose app the phone shows. */
  readonly context: ThreadContext;
  readonly remember: DockTabProps['remember'];
  /** On the page on screen. While false nothing is drawn, and its page sleeps. */
  readonly shown: boolean;
  /** The person pressed in its page, which only the page knows. */
  readonly onPress: () => void;
  readonly onDrawn: OnDrawn;
  /** It is drawn no more: off the screen, or its server is gone. */
  readonly onGone: () => void;
}

/**
 * One phone in a place of its own among the terminals, as large as the place, which has the
 * phone's shape (`desk/grid/fit.ts`): the app of its folder on it, or, without its server, one
 * line and what starts it. The page goes with the place as a panel's tab does there: its picture
 * while the place is on its way, the page itself from where it arrives.
 */
export function PhonePlace(props: PhonePlaceProps) {
  const { state, shown, onPress } = props;
  const root = useRef<HTMLDivElement>(null);
  const travels = useTravels(root);
  const pressed = useRef(onPress);
  pressed.current = onPress;
  useEffect(
    () =>
      views.onFocused((pageId) => {
        if (pageId !== state.tabId) return;
        // The window's own keys are of this place too, wherever they were before.
        root.current?.focus({ preventScroll: true });
        pressed.current();
      }),
    [state.tabId],
  );
  return (
    <div ref={root} className="dv-place" data-desk-keys="" data-phone={state.model} tabIndex={-1}>
      {shown && travels !== null && <OfProject {...props} root={root} moving={travels} />}
    </div>
  );
}

interface InsideProps extends PhonePlaceProps {
  readonly root: RefObject<HTMLDivElement | null>;
  readonly moving: boolean;
}

function OfProject(props: InsideProps) {
  const s = useStrings(deviceStrings);
  const project = useProject(props.context.cwd);
  if (project === undefined) return <Loading label={s.device} />;
  if (project === null) return <EmptyState line={s.looksFor} />;
  return <OfApp {...props} project={project} />;
}

function OfApp({
  tabId,
  state,
  context,
  project,
  remember,
  root,
  moving,
  onDrawn,
  onGone,
}: InsideProps & { readonly project: NonNullable<ReturnType<typeof useProject>> }) {
  const app = useExpoApp({ tabId, sessionId: state.sessionId, context, project, remember });
  const page = useDevicePage(state.tabId, 'tabId', app.url !== null, remember);
  const { room, steady } = usePlace(root);
  const model = phoneById(state.model);
  const { orientation, appearance } = state;
  const drawn = app.waits === null;
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!drawn) return;
    return () => gone.current();
  }, [drawn]);
  // Asked for the first time it answers in a moment: the place is there, and says nothing yet.
  if (app.waits !== null) return app.known ? app.waits : null;
  if (room === null) return null;
  const scale = fitScale(
    model,
    orientation,
    room.width - 2 * AIR,
    room.height - 2 * AIR,
    MOST_DRAWN,
  );
  // Its place has the phone in it from the first picture; the page comes on the glass.
  if (page === null) return <PhoneBody spec={{ model: model.id, orientation, scale }} />;
  return (
    <Phone
      pageId={page}
      threadId={context.threadId}
      url={app.url ?? ''}
      model={model}
      orientation={orientation}
      appearance={appearance}
      scale={scale}
      steady={steady}
      moving={moving}
      onDrawn={onDrawn}
    />
  );
}

/**
 * The size of its place, read in the frame that gives it a new one, before that frame is drawn;
 * and whether it has kept it for a moment.
 */
function usePlace(root: RefObject<HTMLElement | null>): {
  readonly room: { readonly width: number; readonly height: number } | null;
  readonly steady: boolean;
} {
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [steady, setSteady] = useState(true);
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    let timer = 0;
    let had = { width: 0, height: 0 };
    const read = (): boolean => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width <= 0 || height <= 0) return false;
      if (width === had.width && height === had.height) return false;
      had = { width, height };
      setRoom(had);
      return true;
    };
    read();
    const watch = new ResizeObserver(() =>
      flushSync(() => {
        if (!read()) return;
        setSteady(false);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setSteady(true), SETTLE_MS);
      }),
    );
    watch.observe(element);
    return () => {
      watch.disconnect();
      window.clearTimeout(timer);
    };
  }, [root]);
  return { room, steady };
}
