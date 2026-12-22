import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ProviderStatus, Thread } from '../../../shared/sessions';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';
import { IconButton, List, MiddleTruncate, Popover, Row, Tooltip } from '../../ui';
import { useThreadItems } from '../code/items';
import { useCodeData } from '../code/state';
import { openSubagent, panel, type ThreadContext } from '../code/workbench';
import { useSessions } from '../dock/terminal/sessions';
import { usePanelOpen } from '../shell';
import { Counts } from '../ship/Counts';
import { useFolder } from '../ship/store';
import { hasSubagents, type Subagent, subagentsOf } from '../thread/subagent-model';
import {
  AGENTS_SHOWN,
  FILES_SHOWN,
  fileLines,
  fileParts,
  liveAddresses,
  terminalLabel,
  threadTerminals,
} from './model';
import { environmentStrings } from './strings';
import './environment.css';

type Words = (typeof environmentStrings)['en'];

/** The column's width, its distance from the right edge and the air it keeps from the messages. */
const CARD_W = 264;
const EDGE = 20;
const AIR = 16;

/**
 * Whether the free margin at the right of the message column holds the cards. Written by the
 * conversation's own area as it changes size; read by the header's switch.
 */
const fits = createStore(true);

/** The cards never cover the messages: the margin right of the column must hold them. */
function measureFit(stage: HTMLElement): boolean {
  const column = Number.parseFloat(getComputedStyle(stage).getPropertyValue('--column-w')) || 736;
  return (stage.clientWidth - column) / 2 >= CARD_W + EDGE + AIR;
}

/** Inside the popover the cards are sections of its one surface: never glass on glass. */
const Flat = createContext(false);

/**
 * Whether the Environment has anything to say of this thread: files it changed, sub-agents, shells
 * that run. Where it has not, there is no column, no switch and no place kept for them. What the
 * sidebar knows of its changes answers until the folder is read, so the column does not come late.
 */
function useSomethingToSay(context: ThreadContext): boolean {
  const { threadId, repository, cwd } = context;
  const status = useFolder(repository ? cwd : null)?.status ?? null;
  const known = useCodeData().workspaces.get(threadId)?.changes?.files ?? 0;
  const { items } = useThreadItems(threadId);
  const { sessions } = useSessions();
  const agents = useMemo(() => hasSubagents(items), [items]);
  const shells = useMemo(
    () => threadTerminals(sessions, threadId).length > 0,
    [sessions, threadId],
  );
  const changed = repository && (status === null ? known > 0 : status.files.length > 0);
  return changed || agents || shells;
}

/**
 * The switch in the thread's header. While the margin holds the cards it shows and hides them,
 * remembered. While it does not (a narrow window), it shows the same cards in a popover under
 * it, which closes on a press outside. While the side panel is open the Environment is off: the
 * switch does not look on and no card floats, but a press still opens the popover; closing the
 * panel brings back what the person had chosen.
 */
export function EnvironmentToggle({ context }: { readonly context: ThreadContext }) {
  return useSomethingToSay(context) ? <Switch context={context} /> : null;
}

function Switch({ context }: { readonly context: ThreadContext }) {
  const s = useStrings(environmentStrings);
  const on = useSetting('code.environment');
  const wide = useStore(fits);
  const panelOpen = usePanelOpen();
  const floating = wide && !panelOpen;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (floating) setOpen(false);
  }, [floating]);
  const button = <IconButton label={s.environment} icon="environment" pressed={on && !panelOpen} />;
  if (floating) {
    return (
      <IconButton
        label={s.environment}
        icon="environment"
        pressed={on}
        onClick={() => void setSetting('code.environment', !on)}
      />
    );
  }
  return (
    <Popover
      trigger={button}
      title={s.environment}
      hideTitle
      side="bottom"
      align="end"
      open={open}
      onOpenChange={(next) => {
        if (next && !on && !panelOpen) void setSetting('code.environment', true);
        setOpen(next);
      }}
      className="env-pop"
    >
      <Flat value>
        <EnvironmentStack context={context} />
      </Flat>
    </Popover>
  );
}

/**
 * Whether the cards have their place beside the conversation now: what they say (its sub-agents
 * among it) is not said again near it.
 */
export function useEnvironmentShown(): boolean {
  const chosen = useSetting('code.environment');
  const panelOpen = usePanelOpen();
  const wide = useStore(fits);
  return chosen && !panelOpen && wide;
}

/**
 * Whether the conversation stands in the middle of the room left of the cards, instead of in the
 * middle of its area. The margin holds the cards either way, so nothing makes it move when they
 * come or go by themselves, in the middle of what is being read: it takes its place when the
 * person does something that moves the view anyway (opens the thread, sends a message) or asks
 * for it (the switch, the side panel), and keeps it until the next time.
 */
function useBeside(threadId: string, place: boolean, shown: boolean): boolean {
  const { items, loaded } = useThreadItems(threadId);
  const sent = useMemo(() => items.findLast((item) => item.kind === 'user')?.id ?? null, [items]);
  const moment = `${threadId} ${place} ${sent ?? ''}`;
  const kept = useRef({ moment: '', settled: false, beside: false });
  if (kept.current.moment !== moment || !kept.current.settled) {
    // Until its conversation is read, what the thread has to say is still coming.
    kept.current = { moment, settled: loaded, beside: shown };
  }
  return kept.current.beside;
}

/**
 * The thread's environment as a short column of separate floating cards over the right margin
 * of the conversation: what it changed, who works in it, what it keeps running. Where it runs is
 * under the message box and how much it changed beside the Git button: neither is said again.
 * They float: the conversation is not pushed or narrowed, and they are drawn only while the
 * margin holds them (the header's switch shows them otherwise). A card with nothing real to show
 * does not exist, and an account's name or address never shows here. Everything is read live.
 */
export function EnvironmentCards({ context }: { readonly context: ThreadContext }) {
  const place = useEnvironmentShown();
  const shown = useSomethingToSay(context) && place;
  const anchor = useRef<HTMLSpanElement>(null);
  const beside = useBeside(context.threadId, place, shown);
  useLayoutEffect(() => {
    const stage = anchor.current?.parentElement;
    if (stage == null) return;
    stage.toggleAttribute('data-env-beside', beside);
    return () => stage.removeAttribute('data-env-beside');
  }, [beside]);
  useLayoutEffect(() => {
    const stage = anchor.current?.parentElement;
    if (stage == null) return;
    let width = stage.clientWidth;
    let still = 0;
    const read = (): void => {
      // The area changed size: the conversation takes its place with the layout, not after it.
      if (stage.clientWidth !== width) {
        width = stage.clientWidth;
        stage.setAttribute('data-env-still', '');
        cancelAnimationFrame(still);
        still = requestAnimationFrame(() => {
          still = requestAnimationFrame(() => stage.removeAttribute('data-env-still'));
        });
      }
      fits.set(measureFit(stage));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(stage);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(still);
      stage.removeAttribute('data-env-still');
    };
  }, []);
  return (
    <>
      <span ref={anchor} hidden />
      {shown && (
        <div className="env-float">
          <EnvironmentStack context={context} />
        </div>
      )}
    </>
  );
}

/** The cards, for the floating column and for the popover alike. */
function EnvironmentStack({ context }: { readonly context: ThreadContext }) {
  const data = useCodeData();
  const thread = data.threads.get(context.threadId);
  if (thread === undefined) return null;
  const provider = data.providers.find((entry) => entry.id === thread.providerId);
  return (
    <>
      {context.repository && context.cwd !== null && <ChangesCard folder={context.cwd} />}
      <WorkingCard thread={thread} provider={provider} />
      <RunningCard threadId={context.threadId} />
    </>
  );
}

function Card({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const flat = useContext(Flat);
  return (
    <section
      className={flat ? 'env-card' : 'env-card ui-glass'}
      data-weight={flat ? undefined : 'thick'}
      data-flat={flat ? '' : undefined}
      aria-label={label}
    >
      <List label={label}>{children}</List>
    </section>
  );
}

function Value({ children }: { readonly children: ReactNode }) {
  return <span className="env-value">{children}</span>;
}

// -------------------------------------------------------------- changes

/** A file by its name, which is how it is known; its folder follows, quieter, and gives way first. */
function FileName({ path }: { readonly path: string }) {
  const { name, folder } = fileParts(path);
  return (
    <Tooltip label={path} side="left">
      <span className="env-file">
        <span className="env-file-name">{name}</span>
        {folder !== '' && <span className="env-file-folder">{folder}</span>}
      </span>
    </Tooltip>
  );
}

function ChangesCard({ folder }: { readonly folder: string }) {
  const s = useStrings(environmentStrings);
  const status = useFolder(folder)?.status ?? null;
  if (status === null || status.files.length === 0) return null;
  const count = Math.max(status.totals.files, status.files.length);
  const shown = status.files.slice(0, FILES_SHOWN);
  const rest = count - shown.length;
  return (
    <Card label={s.changes}>
      {shown.map((file) => {
        const lines = fileLines(file);
        return (
          <Row
            key={file.path}
            icon="file"
            title={<FileName path={file.path} />}
            trailing={<Counts added={lines.added} removed={lines.removed} />}
            onClick={() => panel.open({ kind: 'changes', scope: 'uncommitted', path: file.path })}
          />
        );
      })}
      {rest > 0 && (
        <Row
          icon="file-diff"
          title={s.more(rest)}
          onClick={() => panel.open({ kind: 'changes', scope: 'uncommitted' })}
        />
      )}
    </Card>
  );
}

// -------------------------------------------------------------- working

function stateWord(agent: Subagent, s: Words): string {
  switch (agent.state) {
    case 'running':
      return s.agentRunning;
    case 'done':
      return s.agentDone;
    case 'failed':
      return s.agentFailed;
    case 'stopped':
      return s.agentStopped;
  }
}

function WorkingCard({
  thread,
  provider,
}: {
  readonly thread: Thread;
  readonly provider: ProviderStatus | undefined;
}) {
  const s = useStrings(environmentStrings);
  const items = useThreadItems(thread.id).items;
  const agents = useMemo(() => subagentsOf(items).slice(-AGENTS_SHOWN), [items]);
  // Alone, the tool is what the message box says already. Beside its sub-agents it says how it
  // stands, as they do.
  if (agents.length === 0) return null;
  const working = thread.state === 'running';
  return (
    <Card label={s.working}>
      {provider !== undefined && (
        <Row
          leading={<ProviderMark id={provider.id} />}
          title={provider.name}
          trailing={working ? <Value>{s.agentRunning}</Value> : undefined}
        />
      )}
      {agents.map((agent) => (
        <Row
          key={agent.id}
          icon="sub-agent"
          title={agent.name}
          trailing={<Value>{stateWord(agent, s)}</Value>}
          onClick={() => openSubagent(thread.id, agent.id)}
        />
      ))}
    </Card>
  );
}

// -------------------------------------------------------------- running

function RunningCard({ threadId }: { readonly threadId: string }) {
  const s = useStrings(environmentStrings);
  const { sessions } = useSessions();
  const terminals = useMemo(() => threadTerminals(sessions, threadId), [sessions, threadId]);
  const addresses = useMemo(() => liveAddresses(terminals), [terminals]);
  if (terminals.length === 0) return null;
  return (
    <Card label={s.running}>
      {terminals.map((info) => (
        <Row
          key={info.id}
          icon="terminal"
          title={<MiddleTruncate text={terminalLabel(info)} words />}
          onClick={() => panel.open({ kind: 'terminal', sessionId: info.id })}
        />
      ))}
      {addresses.map((address) => (
        <Row
          key={address.label}
          icon="globe"
          title={<MiddleTruncate text={address.label} />}
          onClick={() => panel.open({ kind: 'browser', url: address.url })}
        />
      ))}
    </Card>
  );
}
