import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item, QueuedMessage, RequestAnswer } from '../../../shared/sessions';
import { StatusLine, ThreadStage, Timeline } from '../../features/thread';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { conversation, type Ending, longThread, QUEUED } from './fixtures';
import { Bar, MockComposer, Stage, useActionLog, useStageWidth } from './parts';

type Mode = 'session' | 'long' | 'paged';

const LONG = 3000;
const PAGE = 400;

/** Moves every time in a thread so that it ends `ago` milliseconds before `now`. */
function endAt(items: readonly Item[], now: number, ago: number): Item[] {
  const last = items.at(-1);
  if (last === undefined) return [];
  const end = last.kind === 'tool' ? last.tool.startedAt : last.at;
  const by = now - ago - end;
  return items.map((item) => {
    if (item.kind !== 'tool') return { ...item, at: item.at + by };
    const { tool } = item;
    return {
      ...item,
      at: item.at + by,
      tool: {
        ...tool,
        startedAt: tool.startedAt + by,
        endedAt: tool.endedAt === null ? null : tool.endedAt + by,
      },
    };
  });
}

/** One thread on the whole stage: a session of every kind of turn, or a very long one. */
export function ThreadConversation() {
  const [width, setWidth] = useStageWidth();
  const [mode, setMode] = useState<Mode>('session');
  const [ending, setEnding] = useState<Ending>('done');
  const [reasoning, setReasoning] = useState(true);
  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({});
  const [said, setSaid] = useState<readonly Item[]>([]);
  const [replying, setReplying] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(PAGE);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [queued, setQueued] = useState<readonly QueuedMessage[]>(QUEUED);
  const [stopped, setStopped] = useState(false);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);
  const later = (ms: number, run: () => void): void => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  };

  const { actions, last } = useActionLog({
    onAnswer: (requestId: string, answer: RequestAnswer) =>
      setAnswers((current) => ({ ...current, [requestId]: answer.choiceId ?? 'answered' })),
  });

  const [started] = useState(() => Date.now());
  const base = useMemo(() => {
    if (mode !== 'session') return longThread(LONG);
    const items = conversation(ending);
    return ending === 'done' ? items : endAt(items, started, 8000);
  }, [mode, ending, started]);

  const items = useMemo(() => {
    const shown = mode === 'paged' ? base.slice(Math.max(0, base.length - loaded)) : base;
    const settled = shown.map((item) => {
      if (item.kind !== 'request') return item;
      const answer = answers[item.request.id];
      if (answer === undefined || item.request.state !== 'pending') return item;
      return {
        ...item,
        request: { ...item.request, state: 'answered' as const, answeredWith: answer },
      };
    });
    return said.length === 0 ? settled : [...settled, ...said];
  }, [base, mode, loaded, answers, said]);

  const waits = items.some((item) => item.kind === 'request' && item.request.state === 'pending');
  const running =
    replying !== null || (mode === 'session' && !stopped && ending !== 'done' && said.length === 0);
  const state = waits ? 'waiting' : running ? 'running' : 'idle';
  const since = replying ?? started - 8000;

  const send = (text: string): void => {
    const seq = (items.at(-1)?.seq ?? 0) + 1;
    const now = Date.now();
    const turnId = `said-${seq}`;
    setSaid((current) => [
      ...current,
      { id: `said-${seq}`, seq, turnId, at: now, kind: 'user', text, attachments: [] },
    ]);
    setReplying(now);
    later(1600, () => {
      setSaid((current) => [
        ...current,
        {
          id: `said-${seq + 1}`,
          seq: seq + 1,
          turnId,
          at: Date.now(),
          kind: 'text',
          text: 'This is the gallery: nothing is connected here, so this answer is canned.',
          streaming: false,
        },
        {
          id: `said-${seq + 2}`,
          seq: seq + 2,
          turnId,
          at: Date.now(),
          kind: 'turnEnd',
          summary: {
            status: 'completed',
            durationMs: 1600,
            model: 'Demo Swift',
            filesChanged: 0,
            added: 0,
            removed: 0,
            error: null,
          },
        },
      ]);
      setReplying(null);
    });
  };

  const change = (next: Mode): void => {
    setMode(next);
    setSaid([]);
    setLoaded(PAGE);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Bar title="Thread" width={width} onWidth={setWidth} note={last}>
        <Segmented
          label="Thread"
          value={mode}
          onValueChange={change}
          options={[
            { value: 'session', label: 'Session' },
            { value: 'long', label: '3,000 items' },
            { value: 'paged', label: 'Paged' },
          ]}
        />
        {mode === 'session' && (
          <Segmented
            label="Ending"
            value={ending}
            onValueChange={(next) => {
              setEnding(next);
              setSaid([]);
              setAnswers({});
              setStopped(false);
            }}
            options={[
              { value: 'done', label: 'Done' },
              { value: 'running', label: 'Running' },
              { value: 'waiting', label: 'Waiting' },
            ]}
          />
        )}
        <span className="flex flex-none items-center gap-6 text-meta text-ink-3">
          <Switch checked={reasoning} onCheckedChange={setReasoning} label="Reasoning text" />
          Reasoning text
        </span>
      </Bar>
      <Stage width={width} fill>
        <ThreadStage
          empty={false}
          composer={<MockComposer onSend={send} />}
          status={
            <StatusLine
              state={state}
              since={since}
              activity={state === 'running' && replying === null ? 'Opening the page' : null}
              queued={state === 'idle' ? [] : queued}
              onStop={() => {
                setStopped(true);
                setReplying(null);
              }}
              onEditQueued={(id, text) =>
                setQueued((list) =>
                  list.map((entry) => (entry.id === id ? { ...entry, text } : entry)),
                )
              }
              onRemoveQueued={(id) => setQueued((list) => list.filter((entry) => entry.id !== id))}
              onSendQueuedNow={(id) => setQueued((list) => list.filter((entry) => entry.id !== id))}
            />
          }
        >
          <Timeline
            threadId={`${mode}-${ending}`}
            items={items}
            running={running}
            activity={state === 'running' && replying === null ? 'Opening the page' : null}
            showReasoning={reasoning}
            hasOlder={mode === 'paged' && loaded < base.length}
            loadingOlder={loadingOlder}
            onLoadOlder={() => {
              setLoadingOlder(true);
              later(350, () => {
                setLoaded((count) => Math.min(base.length, count + PAGE));
                setLoadingOlder(false);
              });
            }}
            {...actions}
          />
        </ThreadStage>
      </Stage>
    </div>
  );
}
