import { useEffect, useRef, useState } from 'react';
import type { Item } from '../../../shared/sessions';
import { StatusLine, ThreadStage, type ThreadSuggestion, Timeline } from '../../features/thread';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import { Bar, MockComposer, Stage, useActionLog, useStageWidth } from './parts';

const SUGGESTIONS: readonly ThreadSuggestion[] = [
  { id: 'bug', text: 'Find out why the greeting says "Hello, undefined!"', icon: 'bug' },
  { id: 'tests', text: 'Add tests for the config loader', icon: 'flask' },
  { id: 'tour', text: 'Walk me through how this project is laid out', icon: 'folder-tree' },
];

const REPLY =
  'I will start with `src/greet.ts`, since that is where the greeting is built, and then look at who calls it.';

/** A quiet pattern behind the empty thread, to show the slot. It is made of tokens only. */
function Backdrop() {
  return (
    <div
      className="size-full"
      style={{
        backgroundImage:
          'radial-gradient(circle, var(--fill-3) var(--hair), transparent var(--hair))',
        backgroundSize: 'var(--space-24) var(--space-24)',
        maskImage: 'radial-gradient(ellipse at 50% 38%, black, transparent 70%)',
      }}
    />
  );
}

/** A thread before its first message. Send one and the composer travels to where it stays. */
export function ThreadEmpty() {
  const [width, setWidth] = useStageWidth();
  const [items, setItems] = useState<readonly Item[]>([]);
  const [running, setRunning] = useState(false);
  const [backdrop, setBackdrop] = useState(false);
  const [since, setSince] = useState<number | null>(null);
  const { actions, last, say } = useActionLog();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);

  const send = (text: string): void => {
    const now = Date.now();
    const turnId = `turn-${items.length}`;
    const seq = items.length;
    setItems((list) => [
      ...list,
      { id: `e${seq}`, seq, turnId, at: now, kind: 'user', text, attachments: [] },
    ]);
    setRunning(true);
    setSince(now);
    let sent = 0;
    clearInterval(timer.current);
    timer.current = setInterval(() => {
      sent = Math.min(REPLY.length, sent + 4);
      const done = sent >= REPLY.length;
      const answer: Item = {
        id: `e${seq + 1}`,
        seq: seq + 1,
        turnId,
        at: now + 600,
        kind: 'text',
        text: REPLY.slice(0, sent),
        streaming: !done,
      };
      setItems((list) => {
        const rest = list.filter((entry) => entry.id !== answer.id && entry.id !== `e${seq + 2}`);
        if (!done) return [...rest, answer];
        return [
          ...rest,
          answer,
          {
            id: `e${seq + 2}`,
            seq: seq + 2,
            turnId,
            at: Date.now(),
            kind: 'turnEnd',
            summary: {
              status: 'completed',
              durationMs: Date.now() - now,
              model: 'Demo Swift',
              filesChanged: 0,
              added: 0,
              removed: 0,
              error: null,
            },
          },
        ];
      });
      if (done) {
        clearInterval(timer.current);
        setRunning(false);
        setSince(null);
      }
    }, 33);
  };

  const reset = (): void => {
    clearInterval(timer.current);
    setItems([]);
    setRunning(false);
    setSince(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Bar title="Thread · Empty" width={width} onWidth={setWidth} note={last}>
        <Button size={24} data-empty-reset="" onClick={reset}>
          Reset
        </Button>
        <span className="flex flex-none items-center gap-6 text-meta text-ink-3">
          <Switch checked={backdrop} onCheckedChange={setBackdrop} label="Background" />
          Background
        </span>
      </Bar>
      <Stage width={width} fill>
        <ThreadStage
          empty={items.length === 0}
          composer={<MockComposer onSend={send} />}
          status={<StatusLine state={running ? 'running' : 'idle'} since={since} onStop={reset} />}
          suggestions={SUGGESTIONS}
          onSuggestion={(suggestion) => {
            say(`onSuggestion ${suggestion.id}`);
            send(suggestion.text);
          }}
          {...(backdrop ? { background: <Backdrop /> } : {})}
        >
          <Timeline threadId="empty" items={items} running={running} {...actions} />
        </ThreadStage>
      </Stage>
    </div>
  );
}
