import { describe, expect, it } from 'vitest';
import type { Item } from '../../../../shared/sessions';
import {
  LAYER_TEXT_MAX,
  lastAgentId,
  layerMessages,
  layerTone,
  plainLines,
  pointerShown,
  unreadAfter,
} from './layer-model';

let seq = 0;
function user(text: string, turnId: string | null = null): Item {
  seq += 1;
  return { id: `u${seq}`, seq, turnId, at: seq, kind: 'user', text, attachments: [] };
}
function said(text: string, turnId: string, streaming = false): Item {
  seq += 1;
  return { id: `t${seq}`, seq, turnId, at: seq, kind: 'text', text, streaming };
}
function ended(turnId: string): Item {
  seq += 1;
  return {
    id: `e${seq}`,
    seq,
    turnId,
    at: seq,
    kind: 'turnEnd',
    summary: { status: 'completed' },
  } as unknown as Item;
}

const LONG =
  'This is a long answer that tells the person what the agent found on the page. '.repeat(3);

describe('layerMessages', () => {
  it('keeps the person’s messages and the agent’s words, an aside only as the turn’s last', () => {
    const items = [
      user('Find the cheapest flight'),
      said('Looking.', 'a'),
      said(LONG, 'a'),
      said('Done.', 'a'),
      ended('a'),
    ];
    const lines = layerMessages(items);
    expect(lines.map((m) => [m.who, m.text])).toEqual([
      ['person', 'Find the cheapest flight'],
      ['agent', LONG.trim()],
      ['agent', 'Done.'],
    ]);
  });

  it('draws as the person’s only what the conversation says is theirs', () => {
    const greeting = { ...user('Hello. Introduce yourself'), origin: { kind: 'greeting' } } as Item;
    const lines = layerMessages([
      greeting,
      said('Hello. What should I start with?', 'g'),
      user('Go'),
    ]);
    expect(lines.map((m) => [m.who, m.text])).toEqual([
      ['agent', 'Hello. What should I start with?'],
      ['person', 'Go'],
    ]);
  });

  it('shows the words still arriving, short as they are', () => {
    const lines = layerMessages([user('Hi'), said('Let me', 'b', true)]);
    expect(lines.at(-1)).toMatchObject({ who: 'agent', text: 'Let me', streaming: true });
  });

  it('holds only the latest messages', () => {
    const items = Array.from({ length: 60 }, (_, at) => user(`message ${at}`));
    const lines = layerMessages(items);
    expect(lines).toHaveLength(40);
    expect(lines.at(-1)?.text).toBe('message 59');
  });
});

describe('plainLines', () => {
  it('reads a document as plain lines, code kept without its fences', () => {
    const text = '## Result\n\n- **one**\n- `two`\n\n```ts\nconst a = 1;\n```';
    expect(plainLines(text)).toBe('Result\n\n• one\n• two\n\nconst a = 1;');
  });

  it('cuts what is past the most the layer carries', () => {
    const text = 'a'.repeat(LAYER_TEXT_MAX + 50);
    const plain = plainLines(text);
    expect(plain.length).toBe(LAYER_TEXT_MAX + 1);
    expect(plain.endsWith('…')).toBe(true);
  });
});

describe('unread', () => {
  const lines = layerMessages([
    user('Go'),
    said(LONG, 'c'),
    ended('c'),
    user('Next'),
    said(`${LONG} again`, 'd'),
    said('All set.', 'd'),
  ]);

  it('counts the agent’s messages after the one read', () => {
    const first = lines.find((m) => m.who === 'agent')?.id ?? null;
    expect(unreadAfter(lines, first)).toBe(2);
    expect(unreadAfter(lines, lastAgentId(lines))).toBe(0);
  });

  it('counts all of them when none was read', () => {
    expect(unreadAfter(lines, null)).toBe(3);
  });

  it('gives the accent no tone of its own', () => {
    expect(layerTone('accent')).toBe('neutral');
    expect(layerTone('busy')).toBe('busy');
  });
});

describe('pointerShown', () => {
  it('is on the page the agent uses while it works or waits on the person about it', () => {
    expect(pointerShown({ state: 'working', waitingFor: null }, 'p1', 'p1')).toBe(true);
    expect(pointerShown({ state: 'waiting', waitingFor: 'review' }, 'p1', 'p1')).toBe(true);
  });

  it('is not on another page, at rest, or when the page is handed to the person', () => {
    expect(pointerShown({ state: 'working', waitingFor: null }, 'p2', 'p1')).toBe(false);
    expect(pointerShown({ state: 'idle', waitingFor: null }, 'p1', 'p1')).toBe(false);
    expect(pointerShown({ state: 'waiting', waitingFor: 'takeOver' }, 'p1', 'p1')).toBe(false);
    expect(pointerShown(undefined, 'p1', 'p1')).toBe(false);
  });
});
