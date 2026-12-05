import { useState } from 'react';
import { StatusLine, ThreadStage, Timeline } from '../../features/thread';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { Switch } from '../../ui/Switch';
import { Bar, MockComposer, Stage, useActionLog, useStageWidth } from './parts';
import { useStreamSim } from './sim';

const RATES = [60, 150, 300, 900] as const;

/**
 * A turn arriving live, at a chosen speed: thinking, actions, an answer with
 * code, a table and lists. The field in the bar is there to type in while it
 * streams: it must stay instant.
 */
export function ThreadStream() {
  const [width, setWidth] = useStageWidth();
  const [rate, setRate] = useState<number>(300);
  const [bursty, setBursty] = useState(false);
  const [typed, setTyped] = useState('');
  const { actions, last } = useActionLog();
  const sim = useStreamSim(rate, bursty);
  const { state } = sim;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Bar title="Thread · Streaming" width={width} onWidth={setWidth} note={last}>
        <fieldset className="flex flex-none items-center gap-2" aria-label="Characters a second">
          {RATES.map((value) => (
            <Button
              key={value}
              size={24}
              aria-pressed={rate === value}
              data-rate={value}
              onClick={() => setRate(value)}
            >
              {value}/s
            </Button>
          ))}
        </fieldset>
        <span className="flex flex-none items-center gap-6 text-meta text-ink-3">
          <Switch checked={bursty} onCheckedChange={setBursty} label="In bursts" />
          In bursts
        </span>
        <span className="flex flex-none items-center gap-2">
          <Button
            size={24}
            variant="outline"
            data-sim={sim.playing ? 'pause' : 'start'}
            disabled={state.finished}
            onClick={sim.playing ? sim.pause : sim.start}
          >
            {sim.playing ? 'Pause' : state.items.length === 0 ? 'Start' : 'Resume'}
          </Button>
          <Button size={24} data-sim="reset" onClick={sim.reset}>
            Reset
          </Button>
        </span>
        <Input
          size={28}
          fieldClassName="w-[180px] flex-none"
          value={typed}
          placeholder="Type here while it streams"
          aria-label="Type here while it streams"
          data-sibling=""
          onChange={(event) => setTyped(event.currentTarget.value)}
        />
      </Bar>
      <Stage width={width} fill>
        <ThreadStage
          empty={false}
          composer={<MockComposer onSend={() => undefined} />}
          status={
            <StatusLine
              state={state.running ? 'running' : 'idle'}
              since={state.since}
              activity={state.activity}
              onStop={sim.pause}
            />
          }
        >
          <Timeline
            threadId="stream"
            items={state.items}
            running={state.running}
            activity={state.activity}
            {...actions}
          />
        </ThreadStage>
      </Stage>
    </div>
  );
}
