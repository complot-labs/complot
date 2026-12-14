/**
 * `#/dev/agents/reading`: how an agent's work reads, case by case, drawn
 * through the real presentation of an agent's room (its timeline, its bubbles,
 * its lines) from recorded items. The case and the width are kept for the
 * window's session under `dev.reading` (`case=<id>&width=320`): the pictures
 * and the tests set it, then load the page. The field at its foot is the room's
 * own (what is sent goes nowhere), so the conversation meets the dock as it does
 * in the room. Text here is for developers.
 */
import '../../agents.css';
import type { AgentStatus } from '../../../../../shared/agents';
import { Composer } from '../../../composer/Composer';
import { AgentFace } from '../../AgentFace';
import { ActivityLine } from '../../AgentRoom';
import { hintWords, useStepNow } from '../../activity';
import '../../chief/chief.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Agent } from '../../../../../shared/agents';
import type { ProviderStatus, ToolCall } from '../../../../../shared/sessions';
import { useLanguage, useStrings } from '../../../../lib/i18n';
import { Button } from '../../../../ui/Button';
import { ThreadStage, Timeline } from '../../../thread';
import { renderBubbleRow } from '../../Bubbles';
import { agentPaint } from '../../colors';
import {
  FacesContext,
  type FacesNow,
  failedTurns,
  type Room,
  RoomContext,
} from '../../room-context';
import { agentsStrings } from '../../strings';
import { callSaid, callWords, refusedCredential } from '../../tool-words';
import { readingCases, SHOP, TICKETS } from '../fixtures';
import { foldQuietRuns, withAsides, withOwnLines, withoutActTwice } from '../fold';
import { answerLifeWith } from '../Lines';
import { appStepOf } from '../words';

const AGENT: Agent = {
  id: 'dev-wren',
  name: 'Wren',
  role: 'Keeps an eye on orders',
  color: 'teal',
  faceSeed: 'wren-7',
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: 'guided',
  spending: 'ask',
  tools: { browser: true, memory: true, routines: true, agents: false, apps: true },
  workspace: 'C:/dev/stand-in/workspace',
  folders: [],
  mainThreadId: 'dev-reading',
  createdBy: null,
  paused: false,
  pinned: false,
  order: 0,
  createdAt: 0,
  updatedAt: 0,
  primary: false,
};

/** The stand-in tool the field writes to: ready, so the field is the room's own. */
const DEMO: ProviderStatus = {
  id: 'demo',
  name: 'Demo',
  state: 'ready',
  reason: null,
  version: null,
  path: null,
  account: null,
  capabilities: [],
  missing: {},
};

const WIDTHS = ['320', '560', 'full'] as const;
type Width = (typeof WIDTHS)[number];

const KEY = 'dev.reading';

function param(name: string): string | null {
  return new URLSearchParams(sessionStorage.getItem(KEY) ?? '').get(name);
}

function keep(caseId: string, width: string): void {
  sessionStorage.setItem(KEY, `case=${caseId}&width=${width}`);
}

/** A stand-in site's icon, drawn in the theme's own colors. */
function drawIcon(letter: string, token: string): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext('2d');
  if (context === null) return null;
  const probe = document.createElement('span');
  document.body.append(probe);
  const color = (name: string): string => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  context.fillStyle = color(token);
  context.beginPath();
  context.roundRect(0, 0, 32, 32, 8);
  context.fill();
  context.fillStyle = color('--bg-window');
  context.font = '700 20px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(letter, 16, 17);
  probe.remove();
  return canvas.toDataURL('image/png');
}

/** The agent's state as the room says it, made up here. */
function statusOf(state: AgentStatus['state'], more: Partial<AgentStatus> = {}): AgentStatus {
  return {
    agentId: AGENT.id,
    state,
    activity: null,
    activityKind: null,
    waitingFor: null,
    threadId: null,
    questionId: null,
    tabId: null,
    failed: state === 'failed',
    error: null,
    resetsAt: null,
    browserInUse: false,
    running: state === 'working' ? 1 : 0,
    abilities: [],
    ...more,
  };
}

const statesIn = (language: string): readonly AgentStatus[] => [
  statusOf('idle'),
  statusOf('working', { activityKind: 'thinking' }),
  statusOf('working', { activityKind: 'browser', activity: SHOP }),
  statusOf('waiting', { waitingFor: 'answer' }),
  statusOf('doneUnread'),
  statusOf('failed', {
    error: language === 'es' ? 'La página no cargó' : 'The page did not load',
  }),
  statusOf('paused'),
];

/** The character in each state, with what its hover says; then the line above the field. */
function States() {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const states = statesIn(language);
  // The step the run above is on: its hover and the line say it in the live row's words.
  const step = useStepNow(AGENT.id);
  // Its role is the person's words: here in the page's language.
  const agent = language === 'es' ? { ...AGENT, role: 'Vigila los pedidos' } : AGENT;
  return (
    <div className="flex flex-col gap-8 p-12">
      <div className="flex flex-wrap items-start justify-center gap-12" data-states="">
        {states.map((status, at) => (
          <figure
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of made-up states
            key={at}
            className="m-0 flex w-80 flex-col items-center gap-4 text-center"
            data-state={status.state}
          >
            <AgentFace agent={agent} status={status} size={32} hint={false} />
            <figcaption className="text-micro text-ink-2">
              {hintWords(agent, status, s, language, true, undefined, step) || agent.role}
            </figcaption>
          </figure>
        ))}
      </div>
      <ActivityLine agent={agent} status={states[2]} working held={false} />
      <ActivityLine agent={agent} status={states[3]} working={false} held={false} waiting />
    </div>
  );
}

export function ReadingDev() {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const cases = useMemo(() => readingCases(language), [language]);
  const [caseId, setCaseId] = useState(() => param('case') ?? 'routine');
  const [width, setWidth] = useState<Width>(() => {
    const asked = param('width');
    return (WIDTHS as readonly string[]).includes(asked ?? '') ? (asked as Width) : 'full';
  });
  const [last, setLast] = useState('');
  const [icons, setIcons] = useState<Readonly<Record<string, string | null>>>({});
  useEffect(() => {
    setIcons({ [SHOP]: drawIcon('S', '--accent'), [TICKETS]: drawIcon('T', '--warn') });
  }, []);
  // The question whether a routine is still wanted is answered here, as the engine will.
  useEffect(() => {
    answerLifeWith(async (subject, answer) => {
      setLast(`answerLife ${subject.kind} ${subject.id} ${answer}`);
    });
    return () => answerLifeWith(null);
  }, []);
  const shown = cases.find((entry) => entry.id === caseId) ?? cases[0];
  const items = useMemo(
    () =>
      shown === undefined
        ? []
        : foldQuietRuns(
            withAsides(
              withOwnLines(withoutActTwice(shown.items), {
                isReminder: (id) => id === 'reminder-rug',
              }),
              shown.running === true,
            ),
          ).items,
    [shown],
  );
  // The face of the run under way follows it (in its browser); a failed turn's is worried.
  const faces = useMemo<FacesNow>(() => {
    const failed = failedTurns(shown?.items ?? []);
    return {
      liveTurn:
        shown?.running === true
          ? (shown.items.findLast((item) => item.turnId !== null)?.turnId ?? null)
          : null,
      live: 'browsing',
      failed: new Set(failed === '' ? [] : failed.split(' ')),
    };
  }, [shown]);
  const room = useMemo<Room>(
    () => ({
      agent: AGENT,
      peer: () => null,
      filesOf: () => [],
      iconOf: (site) => icons[site] ?? null,
      isReminder: (id) => id === 'reminder-rug',
      liveFrom: Number.MAX_SAFE_INTEGER,
    }),
    [icons],
  );
  const toolWords = useCallback(
    (tool: ToolCall) => {
      const named = callWords(tool, s);
      if (named === null) {
        const step = appStepOf(tool, language);
        if (step === null) return null;
        return tool.status === 'failed'
          ? { name: step, target: null, result: null }
          : { name: step, target: null };
      }
      if (refusedCredential(tool)) {
        return { name: s.didRefuseCredential, target: null, said: [], result: null };
      }
      return { ...named, said: callSaid(tool, s) };
    },
    [s, language],
  );
  const pick = (id: string): void => {
    setCaseId(id);
    keep(id, width);
  };
  const resize = (next: Width): void => {
    setWidth(next);
    keep(caseId, next);
  };
  if (shown === undefined) return null;
  return (
    <div className="flex h-full min-h-0 flex-col" data-reading-dev={shown.id}>
      <header className="flex flex-none flex-wrap items-center gap-x-12 gap-y-6 hairline-b px-16 py-8">
        <h1 className="flex-none text-ui font-medium text-ink">Agents · Reading</h1>
        <fieldset className="flex flex-wrap items-center gap-2" aria-label="Case">
          {cases.map((entry) => (
            <Button
              key={entry.id}
              size={24}
              aria-pressed={entry.id === shown.id}
              data-case={entry.id}
              onClick={() => pick(entry.id)}
            >
              {entry.title}
            </Button>
          ))}
        </fieldset>
        <fieldset className="flex items-center gap-2" aria-label="Width">
          {WIDTHS.map((entry) => (
            <Button
              key={entry}
              size={24}
              aria-pressed={entry === width}
              data-width={entry}
              onClick={() => resize(entry)}
            >
              {entry === 'full' ? 'Full' : entry}
            </Button>
          ))}
        </fieldset>
        {last !== '' && (
          <output className="truncate font-code text-micro text-ink-3">{last}</output>
        )}
      </header>
      <div className="flex min-h-0 flex-1 justify-center">
        <div
          className={
            width === 'full'
              ? 'flex min-h-0 w-full flex-col'
              : 'flex min-h-0 flex-col hairline-l hairline-r'
          }
          style={width === 'full' ? undefined : { width: `${width}px` }}
        >
          <div className="ag-room flex min-h-0 flex-1 flex-col" style={agentPaint(AGENT.color)}>
            <RoomContext.Provider value={room}>
              <FacesContext.Provider value={faces}>
                <ThreadStage
                  className="ag-stage"
                  empty={false}
                  composer={
                    <Composer
                      presentation="pill"
                      threadId={`dev-reading-${shown.id}`}
                      providers={[DEMO]}
                      providerId="demo"
                      controls={[]}
                      onControlChange={() => undefined}
                      state={shown.running === true ? 'running' : 'idle'}
                      started
                      onSend={(message) => setLast(`send ${message.text}`)}
                      placeholder={s.messageTo(AGENT.name)}
                    />
                  }
                  status={shown.states === true ? <States /> : undefined}
                >
                  <Timeline
                    key={shown.id}
                    className="ag-thread"
                    threadId={`dev-reading-${shown.id}`}
                    items={items}
                    running={shown.running === true}
                    cwd={AGENT.workspace}
                    renderRow={renderBubbleRow}
                    toolWords={toolWords}
                    onAnswer={(requestId, answer) =>
                      setLast(`onAnswer ${requestId} ${answer.choiceId ?? ''}`)
                    }
                    onRetry={(turnId) => setLast(`onRetry ${turnId}`)}
                  />
                </ThreadStage>
              </FacesContext.Provider>
            </RoomContext.Provider>
          </div>
        </div>
      </div>
    </div>
  );
}
