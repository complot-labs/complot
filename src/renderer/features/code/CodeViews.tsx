import {
  type ReactNode,
  Suspense,
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CODE_VIEWS, type CodeViewId } from '../../../shared/code';
import { useStrings } from '../../lib/i18n';
import { lazyPart } from '../../lib/parts';
import { getSetting, useSetting } from '../../lib/settings';
import { MOTION } from '../../styles/motion';
import { Segmented } from '../../ui/Segmented';
import '../desk/commands';
import { openTerminal } from '../desk/actions';
import { followDesk, loadLayout } from '../desk/state';
import { deskStrings } from '../desk/strings';
import { DeskCrumb, DeskFoot, DeskTools } from '../desk/title';
import { registerDock } from '../dock';
import { registerOpener } from '../notify';
import { shell, usePlace } from '../shell';
import { afterFirstPicture, FirstPictureHold } from '../shell/first-picture';
import { followWork } from './board/store';
import { CodeBreadcrumb } from './CodeBreadcrumb';
import { CodeMain } from './CodeMain';
import { CodeSidebar } from './CodeSidebar';
import { followGroups } from './compare/store';
import { CodeFoot, useCodeOpeners } from './services';
import { followHost } from './state';
import { followViews, showView } from './views';
import './views.css';

/*
 * The section Code: two views of the same projects, Chat and Terminals. The one Code was left on
 * is drawn first; the other is made behind it once the window has shown and rests, and from then
 * on both stay, the one that is not on screen put away as a section is: the change between them
 * finds its screen made. The Terminals view and the terminal library are read apart (`lib/parts`):
 * Chat starts without them.
 */

const DeskMain = lazyPart(() => import('../desk/DeskMain'));
const DeskSidebar = lazyPart(() => import('../desk/DeskSidebar'));

function Crumb() {
  return usePlace() === 'terminals' ? <DeskCrumb /> : <CodeBreadcrumb />;
}
function Foot() {
  return useSetting('code.view') === 'terminals' ? <DeskFoot /> : <CodeFoot />;
}
function Tools() {
  return usePlace() === 'terminals' ? <DeskTools /> : null;
}

followViews();
shell.registerSection({
  id: 'code',
  breadcrumb: Crumb,
  sidebarFoot: Foot,
  titleTools: Tools,
});

/** Which views are made: the one on screen, and, once the window rests, both. */
function useMade(): (view: CodeViewId) => boolean {
  const view = useSetting('code.view');
  const seen = useRef(new Set<CodeViewId>());
  seen.current.add(view);
  const [all, setAll] = useState(false);
  useEffect(() => afterFirstPicture(() => startTransition(() => setAll(true))), []);
  return (one) => all || seen.current.has(one);
}

/** The two views in one place: the one on screen, and the other put away behind it. */
function Views({ chat, terminals }: { readonly chat: ReactNode; readonly terminals: ReactNode }) {
  const view = useSetting('code.view');
  const made = useMade();
  const shown = useRef<HTMLDivElement>(null);
  const launched = useRef<CodeViewId | null>(view);
  // Shown again, a conversation's rows are drawn in its first frame, as behind a section (thread.css).
  // biome-ignore lint/correctness/useExhaustiveDependencies: another view is another element
  useLayoutEffect(() => {
    const element = shown.current;
    if (element === null || launched.current === view) return;
    launched.current = null;
    element.setAttribute('data-fresh', '');
    const done = (): void => element.removeAttribute('data-fresh');
    const timer = setTimeout(done, MOTION.swap);
    return () => {
      clearTimeout(timer);
      done();
    };
  }, [view]);
  return (
    <>
      {CODE_VIEWS.map(
        (one) =>
          made(one) && (
            <div
              key={one}
              ref={one === view ? shown : undefined}
              className="code-view"
              data-view={one}
              data-away={one === view ? undefined : ''}
            >
              {one === 'chat' ? chat : terminals}
            </div>
          ),
      )}
    </>
  );
}

/** Chat | Terminals, on top of the sidebar of Code. */
function ViewSwitch() {
  const s = useStrings(deskStrings);
  const view = useSetting('code.view');
  return (
    <div className="code-views">
      <Segmented
        block
        semantics="tabs"
        label={s.view}
        value={view}
        onValueChange={showView}
        options={[
          { value: 'chat', label: s.chat },
          { value: 'terminals', label: s.terminals },
        ]}
      />
    </div>
  );
}

export function CodeViewsSidebar() {
  const chat = useMemo(() => <CodeSidebar />, []);
  const terminals = useMemo(
    () => (
      <Suspense fallback={<FirstPictureHold />}>
        <DeskSidebar />
      </Suspense>
    ),
    [],
  );
  return (
    <>
      <ViewSwitch />
      <div className="code-views-body">
        <Views chat={chat} terminals={terminals} />
      </div>
    </>
  );
}

export function CodeViewsMain() {
  followHost();
  followGroups();
  followWork();
  // Launched on Terminals: what it shows is asked for while the view itself is still read.
  useState(() => {
    if (getSetting('code.view') !== 'terminals') return;
    followDesk();
    const place = getSetting('code.deskPlace');
    if (place !== '') void loadLayout(place);
  });
  useCodeOpeners();
  useEffect(() => registerOpener('desk', ({ id }) => openTerminal(id)), []);
  // The side panel's tabs belong to both views.
  useEffect(registerDock, []);
  const chat = useMemo(() => <CodeMain />, []);
  const terminals = useMemo(
    () => (
      <Suspense fallback={<FirstPictureHold />}>
        <DeskMain />
      </Suspense>
    ),
    [],
  );
  return <Views chat={chat} terminals={terminals} />;
}
