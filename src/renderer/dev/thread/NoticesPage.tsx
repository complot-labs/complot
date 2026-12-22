import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import type { Notice, QueuedMessage } from '../../../shared/sessions';
import type { NoticeChoice } from '../../features/thread';
import {
  NoticeGroup,
  NoticeLine,
  StatusLine,
  ThreadScope,
  TurnFooter,
} from '../../features/thread';
import { NOTICES, QUEUED, T0 } from './fixtures';
import { Bar, Stage, useActionLog, useStageWidth } from './parts';

type NoticeInput = Omit<Notice, 'resetsAt'> & { readonly resetsAt?: number | null };

const item = (id: string, notice: NoticeInput) => ({
  id,
  seq: 0,
  turnId: null,
  at: T0,
  kind: 'notice' as const,
  notice: { resetsAt: null, ...notice },
});

const OPENING = [
  item('n-config', NOTICES.config),
  item('n-tier', NOTICES.tier),
  item('n-sandbox', NOTICES.sandbox),
];

function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-column flex-col gap-8">
      <h2 className="text-meta text-ink-3">{title}</h2>
      <div className="flex min-w-0 flex-col">{children}</div>
    </section>
  );
}

/** Notices, turn footers and the status line: every state of the quiet lines around a turn. */
export function ThreadNotices() {
  const [width, setWidth] = useStageWidth();
  const [queued, setQueued] = useState<readonly QueuedMessage[]>(QUEUED);
  // What the caller offers when a limit is reached. The line it logs goes through a ref,
  // because the log is what this hook returns.
  const log = useRef<(text: string) => void>(() => undefined);
  const choices = useCallback(
    (code: string): readonly NoticeChoice[] =>
      code === 'limitReached'
        ? [
            {
              id: 'switch',
              label: 'Switch to Demo Swift',
              onSelect: () => log.current('switch model'),
            },
            { id: 'usage', label: 'See usage', onSelect: () => log.current('see usage') },
          ]
        : [],
    [],
  );
  const { actions, last, say } = useActionLog({ choices });
  log.current = say;
  const [now] = useState(() => Date.now());
  const reached = useMemo(
    () =>
      item('n-reached', { ...NOTICES.limitReached, resetsAt: now + 2 * 3_600_000 + 40 * 60_000 }),
    [now],
  );

  return (
    <div className="flex min-h-full flex-col">
      <Bar title="Thread · Notices and errors" width={width} onWidth={setWidth} note={last} />
      <Stage width={width}>
        <ThreadScope {...actions} className="flex flex-col gap-32 px-24 py-24 @max-compact:px-16">
          <Block title="A session that opens with several notices: one line that opens">
            <NoticeGroup items={OPENING} groupKey="notices-closed" />
          </Block>
          <Block title="A notice with a fix the tool names">
            <NoticeLine item={item('n-sandbox-2', NOTICES.sandbox)} />
          </Block>
          <Block title="A limit: a warning, then reached (the caller passes the actions)">
            <NoticeLine item={item('n-warning', NOTICES.limitWarning)} />
            <NoticeLine item={reached} />
          </Block>
          <Block title="Compaction, model changed, process exited">
            <NoticeLine item={item('n-compacted', NOTICES.compacted)} />
            <NoticeLine item={item('n-model', NOTICES.model)} />
            <NoticeLine item={item('n-exited', NOTICES.exited)} />
          </Block>
          <Block title="Turn footers">
            <div className="flex flex-col gap-8">
              <TurnFooter
                summary={{
                  status: 'completed',
                  durationMs: 48_000,
                  model: 'Demo Deep',
                  filesChanged: 3,
                  added: 18,
                  removed: 8,
                  error: null,
                }}
                turnId="turn-1"
                answer={() => 'The answer'}
                latest
              />
              <TurnFooter
                summary={{
                  status: 'completed',
                  durationMs: 6200,
                  model: 'Demo Swift',
                  filesChanged: 0,
                  added: 0,
                  removed: 0,
                  error: null,
                }}
                turnId="turn-2"
                answer={() => 'The answer'}
                latest
              />
              <TurnFooter
                summary={{
                  status: 'completed',
                  durationMs: 2600,
                  model: 'Demo Swift',
                  filesChanged: 0,
                  added: 0,
                  removed: 0,
                  error: null,
                }}
                turnId="turn-5"
                answer={() => 'I could not run the command.'}
                partly
                latest
              />
              <TurnFooter
                summary={{
                  status: 'interrupted',
                  durationMs: 23_000,
                  model: 'Demo Swift',
                  filesChanged: 1,
                  added: 4,
                  removed: 0,
                  error: null,
                }}
                turnId="turn-3"
                reason="You stopped this turn."
                latest
              />
              <TurnFooter
                summary={{
                  status: 'failed',
                  durationMs: 3100,
                  model: 'Demo Swift',
                  filesChanged: 0,
                  added: 0,
                  removed: 0,
                  error: 'The connection to the demo tool was lost while it was answering.',
                }}
                turnId="turn-4"
                latest
              />
            </div>
          </Block>
          <Block title="Status line: working, waiting, queued (hidden when idle)">
            <div className="flex flex-col gap-12">
              <StatusLine
                state="running"
                since={now - 72_000}
                activity="Running npm test"
                onStop={() => say('onStop')}
              />
              <StatusLine state="waiting" since={now - 15_000} onStop={() => say('onStop')} />
              <StatusLine
                state="running"
                since={now - 9000}
                queued={queued}
                onStop={() => say('onStop')}
                onEditQueued={(message) => say(`onEditQueued ${message.id}`)}
                onRemoveQueued={(id) =>
                  setQueued((list) => list.filter((entry) => entry.id !== id))
                }
                onSendQueuedNow={(id) => say(`onSendQueuedNow ${id}`)}
              />
              <StatusLine state="idle" />
            </div>
          </Block>
        </ThreadScope>
      </Stage>
    </div>
  );
}
