/**
 * What the conversation layer over the agent's page shows, read from the
 * conversation: the person's messages and the agent's words, latest last, as
 * plain lines (it is read over a page, not as a document). Pure, so it is
 * tested without a screen; `StageLayer.tsx` sends it to main.
 */
import type { AgentStatus } from '../../../../shared/agents';
import { LAYER_MESSAGES, type LayerMessage, type LayerTone } from '../../../../shared/layer';
import type { Item } from '../../../../shared/sessions';
import type { Tone } from '../../../ui/Badge';
import { messageAuthor } from '../model';
import { speaksAside } from '../reading/fold';

/** The most of one message the layer carries; the conversation itself has all of it. */
export const LAYER_TEXT_MAX = 12_000;

/** A heading or quote mark at the start of a line. */
const HEAD_MARK = /^\s*(?:#{1,6}|>)\s+/;
/** A list's mark at the start of a line: read as a bullet; a numbered one keeps its number. */
const LIST_MARK = /^(\s*)[-*+]\s+/;
/** A fence that opens or closes a block of code: its lines stay, the fence goes. */
const FENCE = /^\s*(?:```|~~~)/;

/** A message's words as plain lines: no marks of a document, nothing cut but its length. */
export function plainLines(text: string): string {
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    if (FENCE.test(raw)) continue;
    lines.push(
      raw
        .replace(HEAD_MARK, '')
        .replace(LIST_MARK, '$1• ')
        .replace(/\*\*|__|`/g, ''),
    );
  }
  const plain = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain.length > LAYER_TEXT_MAX ? `${plain.slice(0, LAYER_TEXT_MAX).trimEnd()}…` : plain;
}

/**
 * The layer's messages: every message of the person's (as the conversation says who a message
 * is from: the app's first message for them, a routine's or another agent's is not theirs), and
 * the agent's words
 * as the conversation reads them: an aside said between steps ("Done.") is
 * left out, but the last words of each turn stay, the ones still arriving
 * included, so what it says now is always there. The latest `LAYER_MESSAGES`.
 */
export function layerMessages(items: readonly Item[]): LayerMessage[] {
  const lastOfTurn = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'text' && item.text.trim() !== '') lastOfTurn.set(item.turnId ?? '', item.id);
  }
  const out: LayerMessage[] = [];
  for (const item of items) {
    if (item.kind === 'user') {
      if (messageAuthor(item.origin ?? null) !== 'person') continue;
      const text = item.text.trim();
      if (text !== '') out.push({ id: item.id, who: 'person', text, streaming: false });
      continue;
    }
    if (item.kind !== 'text') continue;
    const text = item.text.trim();
    if (text === '') continue;
    if (speaksAside(text) && lastOfTurn.get(item.turnId ?? '') !== item.id) continue;
    out.push({ id: item.id, who: 'agent', text: plainLines(text), streaming: item.streaming });
  }
  return out.slice(-LAYER_MESSAGES);
}

/** The id of the agent's latest message, the one a person who sees the layer has read. */
export function lastAgentId(messages: readonly LayerMessage[]): string | null {
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message?.who === 'agent') return message.id;
  }
  return null;
}

/**
 * How many of the agent's messages came after `seen` (the latest one read).
 * Read nothing yet (`null`): all of them. `seen` no longer among the latest:
 * all of the agent's ones shown are new.
 */
export function unreadAfter(messages: readonly LayerMessage[], seen: string | null): number {
  let count = 0;
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message === undefined) continue;
    if (seen !== null && message.id === seen) break;
    if (message.who === 'agent') count += 1;
  }
  return count;
}

/** The layer's tone for a badge's: the accent has no state of its own there. */
export function layerTone(tone: Tone): LayerTone {
  return tone === 'accent' ? 'neutral' : tone;
}

/**
 * The agent's pointer is on the page shown: the agent works (or waits on the person's word
 * about what it is doing) and this is the page it uses now. Not while it asks the person to
 * take the page over: then the page is theirs to act on.
 */
export function pointerShown(
  status: Pick<AgentStatus, 'state' | 'waitingFor'> | undefined,
  pageId: string,
  agentPage: string | null,
): boolean {
  if (pageId !== agentPage || status === undefined) return false;
  if (status.state === 'working') return true;
  return status.state === 'waiting' && status.waitingFor !== 'takeOver';
}
