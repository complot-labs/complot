import { useEffect, useRef, useState } from 'react';
import { useAgents } from '../renderer/features/agents/store';
import { useCodeData } from '../renderer/features/code/state';
import { useDeskData } from '../renderer/features/desk/state';
import { useStrings } from '../renderer/lib/i18n';
import { useAppearance } from '../renderer/styles/theme';
import { Icon, type IconName } from '../renderer/ui/Icon';
import type { NotifyTarget } from '../shared/notify';
import { AgentScreen } from './agents/Agent';
import { Agents } from './agents/Agents';
import { ChangesScreen } from './code/Changes';
import { Code } from './code/Code';
import { New } from './code/New';
import { TerminalScreen } from './code/Terminal';
import { ThreadScreen } from './code/Thread';
import { goTab, goTo, leave, type Screen, type TabName, useNav } from './nav';
import { Now, useNow } from './now/Now';
import { Layers } from './parts/Layers';
import { QuestionSheet } from './parts/Question';
import { Sheet } from './parts/Sheet';
import { Toast } from './parts/toast';
import { Computer } from './road/Computer';
import { useCover } from './road/Cover';
import { road, useRoad } from './road/road';
import { BrowserScreen } from './screen/Browser';
import { pocketStrings } from './strings';

const TABS: readonly { readonly name: TabName; readonly icon: IconName }[] = [
  { name: 'now', icon: 'inbox' },
  { name: 'code', icon: 'code' },
  { name: 'agents', icon: 'bot' },
];

const draw = (screen: Screen) => {
  switch (screen.at) {
    case 'thread':
      return <ThreadScreen id={screen.id} />;
    case 'changes':
      return <ChangesScreen id={screen.id} />;
    case 'terminal':
      return <TerminalScreen id={screen.id} />;
    case 'agent':
      return <AgentScreen id={screen.id} />;
    case 'browser':
      return <BrowserScreen id={screen.id} />;
  }
};

/** What a notification opens. */
export function follow(target: NotifyTarget): void {
  switch (target.kind) {
    case 'thread':
      goTo('now', { at: 'thread', id: target.threadId });
      return;
    case 'agent':
      goTo('now', { at: 'agent', id: target.agentId });
      return;
    case 'desk':
      goTo('now', { at: 'terminal', id: target.id });
      return;
    case 'pullRequest':
      goTo('now', { at: 'changes', id: target.threadId });
      return;
  }
}

export function App() {
  useAppearance();
  const cover = useCover();
  const { status } = useRoad();
  // The computer went away for a moment: what was on the screen is still there when it is back.
  const seen = useRef(false);
  if (cover === null) seen.current = true;
  const here = seen.current && status === 'away';
  useEffect(() => road.onTarget(follow), []);
  useGone();
  return (
    <div className="pk">
      {(cover === null || here) && <Page />}
      {cover !== null && <div className="pk-away">{cover}</div>}
      <QuestionSheet />
      <Toast />
    </div>
  );
}

function Page() {
  const [sheet, setSheet] = useState<'new' | 'computer' | null>(null);
  const s = useStrings(pocketStrings);
  return (
    <>
      <Layers
        tabs={<Tabs onNew={() => setSheet('new')} onComputer={() => setSheet('computer')} />}
        draw={draw}
      />
      <Sheet open={sheet === 'new'} onClose={() => setSheet(null)} label={s.startNew}>
        <New />
      </Sheet>
      <Sheet open={sheet === 'computer'} onClose={() => setSheet(null)} label={s.connected}>
        <Computer />
      </Sheet>
    </>
  );
}

function Tabs({
  onNew,
  onComputer,
}: {
  readonly onNew: () => void;
  readonly onComputer: () => void;
}) {
  const s = useStrings(pocketStrings);
  const { tab } = useNav();
  const data = useNow();
  const { name, status } = useRoad();
  const waits = data.ready ? data.lists.needs.length : 0;
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={scroller} className="pk-scroll pk-tabbed" key={tab}>
        <header className="pk-large">
          <h1>{s[tab]}</h1>
          <button type="button" className="pk-pc" onClick={onComputer}>
            <Icon name="laptop" size={16} />
            <span>{name ?? s.yourComputer}</span>
            <i data-on={status === 'open' ? '' : undefined} />
          </button>
        </header>
        {tab === 'now' ? <Now data={data} /> : tab === 'code' ? <Code /> : <Agents />}
      </div>
      <nav className="pk-nav" aria-label={s.sections}>
        <div>
          {TABS.map(({ name: one, icon }) => (
            <button
              type="button"
              key={one}
              aria-current={tab === one ? 'page' : undefined}
              onClick={() => {
                // Pressed where one is already: back to its top, as the phone's own apps do.
                if (tab === one) scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });
                else goTab(one);
              }}
            >
              <Icon name={icon} size={20} filled={tab === one} />
              {s[one]}
              {one === 'now' && waits > 0 && <em>{waits}</em>}
            </button>
          ))}
        </div>
        <button type="button" className="pk-new" aria-label={s.startNew} onClick={onNew}>
          <Icon name="plus" size={24} />
        </button>
      </nav>
    </>
  );
}

/** A screen whose subject is gone on the computer closes by itself. */
function useGone(): void {
  const { stack } = useNav();
  const code = useCodeData();
  const desk = useDeskData();
  const agents = useAgents();
  useEffect(() => {
    for (const screen of stack) {
      const there =
        screen.at === 'terminal'
          ? !desk.ready || desk.terminals.has(screen.id)
          : screen.at === 'agent' || screen.at === 'browser'
            ? agents.phase !== 'ready' || agents.agents.some((agent) => agent.id === screen.id)
            : !code.ready || code.threads.has(screen.id);
      if (!there) {
        leave(screen.id);
        return;
      }
    }
  }, [stack, code, desk, agents]);
}
