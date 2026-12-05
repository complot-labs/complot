/**
 * A turn that plays itself: thinking, a few actions, an answer that arrives a
 * few characters at a time. It changes the items the way the engine does (one
 * new object for the item that changed, the rest untouched, about thirty
 * batches a second), so the gallery shows what a live session costs.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item, ToolCall, ToolDetail } from '../../../shared/sessions';
import {
  ANSWER_CAUSE,
  ANSWER_CONFIG,
  ANSWER_FIX,
  CWD,
  PATCH_GREET,
  REASONING_1,
  T0,
  TEST_PASS,
} from './fixtures';

/** The engine sends changes in batches, about this often. */
const BATCH_MS = 33;

type Step =
  | { readonly kind: 'user'; readonly text: string }
  | { readonly kind: 'reasoning'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'tool';
      readonly tool: Pick<ToolCall, 'name' | 'category' | 'title'>;
      readonly detail: ToolDetail;
      readonly ms: number;
      readonly activity: string;
    }
  | { readonly kind: 'end' };

const TABLE_AND_LIST = `

## What to check by hand

- Open the home page signed out: the greeting should read "Hello, there!".
- Sign in as a user with a name: the greeting uses it, trimmed.
- Change \`fallbackName\` in demo.config.json and reload: the new word shows.

| File | What changed | Lines |
| --- | --- | --- |
| src/greet.ts | takes the config, no constant | +4 −5 |
| src/config.ts | \`fallbackName\` and \`DEFAULTS\` | +8 −1 |
| src/greet.test.ts | passes a config | +6 −2 |

That is everything. Nothing outside \`src/\` was touched, and the build output is the same size as before.`;

const STEPS: readonly Step[] = [
  { kind: 'user', text: 'Make the fallback name a setting, then tell me what to check by hand.' },
  { kind: 'reasoning', text: `${REASONING_1} The config already has a place for words like this.` },
  {
    kind: 'tool',
    tool: { name: 'Read', category: 'read', title: 'src/greet.ts' },
    detail: { type: 'read', path: 'src/greet.ts' },
    ms: 500,
    activity: 'Reading src/greet.ts',
  },
  {
    kind: 'tool',
    tool: { name: 'Grep', category: 'search', title: 'greet(' },
    detail: { type: 'search', query: 'greet(', matches: 3 },
    ms: 700,
    activity: 'Searching for greet(',
  },
  { kind: 'text', text: ANSWER_CAUSE },
  {
    kind: 'tool',
    tool: { name: 'Edit', category: 'edit', title: 'src/greet.ts' },
    detail: { type: 'edit', path: 'src/greet.ts', added: 5, removed: 2, patch: PATCH_GREET },
    ms: 600,
    activity: 'Editing src/greet.ts',
  },
  {
    kind: 'tool',
    tool: { name: 'Bash', category: 'command', title: 'npm test' },
    detail: {
      type: 'command',
      command: 'npm test',
      cwd: CWD,
      output: TEST_PASS,
      truncated: false,
      exitCode: 0,
    },
    ms: 2200,
    activity: 'Running npm test',
  },
  { kind: 'text', text: `${ANSWER_CONFIG}\n\n${ANSWER_FIX}${TABLE_AND_LIST}` },
  { kind: 'end' },
];

export interface SimState {
  readonly items: readonly Item[];
  readonly running: boolean;
  readonly activity: string | null;
  /** When the turn began. */
  readonly since: number | null;
  readonly finished: boolean;
}

const IDLE: SimState = { items: [], running: false, activity: null, since: null, finished: false };

interface Cursor {
  step: number;
  /** Characters of the current step already sent. */
  sent: number;
  /** When the current tool started. */
  toolAt: number;
  /** Characters owed but not sent yet (fractions, and bursts that are held back). */
  owed: number;
  hold: number;
  seed: number;
  startedAt: number;
}

const freshCursor = (): Cursor => ({
  step: 0,
  sent: 0,
  toolAt: 0,
  owed: 0,
  hold: 0,
  seed: 7,
  startedAt: 0,
});

export interface Sim {
  readonly state: SimState;
  readonly playing: boolean;
  readonly start: () => void;
  readonly pause: () => void;
  readonly reset: () => void;
}

/**
 * Plays the scripted turn at `rate` characters a second. `bursty` holds text
 * back and releases it in clumps, the way a network does.
 */
export function useStreamSim(rate: number, bursty: boolean): Sim {
  const [state, setState] = useState<SimState>(IDLE);
  const [playing, setPlaying] = useState(false);
  const cursor = useRef<Cursor>(freshCursor());
  const latest = useRef<SimState>(IDLE);
  const speed = useRef({ rate, bursty });
  speed.current = { rate, bursty };

  const tick = useCallback((): void => {
    const at = cursor.current;
    const now = Date.now();
    const previous = latest.current;
    const next = ((): SimState => {
      const step = STEPS[at.step];
      if (step === undefined) return previous;
      const items = [...previous.items];
      const turnId = 'sim-turn';
      const id = `sim-${at.step}`;
      const base = { id, seq: at.step, turnId, at: now };
      const advance = (): void => {
        at.step++;
        at.sent = 0;
      };
      switch (step.kind) {
        case 'user':
          at.startedAt = now;
          items.push({ ...base, at: T0, kind: 'user', text: step.text, attachments: [] });
          advance();
          return { items, running: true, activity: null, since: now, finished: false };
        case 'reasoning':
        case 'text': {
          at.owed += (speed.current.rate * BATCH_MS) / 1000;
          if (speed.current.bursty) {
            if (at.hold > 0) {
              at.hold--;
              return previous;
            }
            at.seed = (at.seed * 1103515245 + 12345) % 2147483648;
            at.hold = at.seed % 9;
          }
          const take = Math.floor(at.owed);
          if (take < 1) return previous;
          at.owed -= take;
          at.sent = Math.min(step.text.length, at.sent + take);
          const done = at.sent >= step.text.length;
          const text = step.text.slice(0, at.sent);
          const index = items.findIndex((item) => item.id === id);
          const item: Item =
            step.kind === 'text'
              ? { ...base, kind: 'text', text, streaming: !done }
              : {
                  ...base,
                  kind: 'reasoning',
                  text,
                  streaming: !done,
                  durationMs: done ? now - at.toolAt : null,
                };
          if (index === -1) {
            at.toolAt = now;
            items.push(item);
          } else {
            items[index] = { ...item, at: (items[index] as Item).at };
          }
          if (done) advance();
          return { ...previous, items, activity: null };
        }
        case 'tool': {
          const index = items.findIndex((item) => item.id === id);
          if (index === -1) {
            at.toolAt = now;
            items.push({
              ...base,
              kind: 'tool',
              tool: {
                ...step.tool,
                status: 'running',
                detail:
                  step.detail.type === 'command'
                    ? { ...step.detail, output: '', exitCode: null }
                    : step.detail,
                startedAt: now,
                endedAt: null,
                parentItemId: null,
              },
            });
            return { ...previous, items, activity: step.activity };
          }
          if (now - at.toolAt < step.ms) return previous;
          const running = items[index] as Extract<Item, { kind: 'tool' }>;
          items[index] = {
            ...running,
            tool: { ...running.tool, status: 'done', detail: step.detail, endedAt: now },
          };
          advance();
          return { ...previous, items, activity: null };
        }
        case 'end':
          items.push({
            ...base,
            kind: 'turnEnd',
            summary: {
              status: 'completed',
              durationMs: now - at.startedAt,
              model: 'Demo Deep',
              filesChanged: 1,
              added: 5,
              removed: 2,
              error: null,
            },
          });
          advance();
          return { items, running: false, activity: null, since: null, finished: true };
      }
    })();
    if (next !== previous) {
      latest.current = next;
      setState(next);
    }
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(tick, BATCH_MS);
    return () => clearInterval(timer);
  }, [playing, tick]);

  // The turn is over: nothing keeps ticking.
  useEffect(() => {
    if (state.finished) setPlaying(false);
  }, [state.finished]);

  const start = useCallback(() => setPlaying(true), []);
  const pause = useCallback(() => setPlaying(false), []);
  const reset = useCallback(() => {
    setPlaying(false);
    cursor.current = freshCursor();
    latest.current = IDLE;
    setState(IDLE);
  }, []);

  return { state, playing, start, pause, reset };
}
