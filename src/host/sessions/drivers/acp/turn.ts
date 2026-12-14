/**
 * One turn's stream, from the agent's session updates to driver events.
 * Text and reasoning arrive as chunks; a block ends when something else
 * arrives (a tool call, the other kind of text, a new message id) or the turn
 * ends, and every block that started is closed with its full text.
 */

import type { PlanStep } from '../../../../shared/sessions.ts';
import type { DriverEvent } from '../../driver.ts';
import { isRecord, type PlanEntry, type SessionUpdate, type ToolCallFields } from './protocol.ts';
import { denyTool, type ToolHooks, type ToolState, toolContentMedia, toToolCall } from './tools.ts';

type Emit = (event: DriverEvent) => void;

interface OpenBlock {
  readonly kind: 'text' | 'reasoning';
  readonly id: string;
  readonly messageId: string | null;
  text: string;
}

function planStatus(status: string): PlanStep['status'] {
  if (status === 'completed') return 'done';
  if (status === 'in_progress') return 'active';
  return 'pending';
}

export function planSteps(entries: readonly PlanEntry[]): PlanStep[] {
  return entries
    .filter((entry) => typeof entry.content === 'string')
    .map((entry) => ({ text: entry.content, status: planStatus(entry.status) }));
}

function chunkText(update: Record<string, unknown>): string | null {
  const content = update.content;
  if (!isRecord(content)) return null;
  return content.type === 'text' && typeof content.text === 'string' ? content.text : null;
}

export class TurnStream {
  private block: OpenBlock | null = null;
  private blocks = 0;
  private readonly tools = new Map<string, ToolState>();
  private readonly emit: Emit;
  private readonly hooks: ToolHooks;
  private readonly prefix: string;
  private readonly now: () => number;
  /** Whether any answer text arrived; a turn without one has nothing to show but its tools. */
  sawText = false;

  constructor(prefix: string, emit: Emit, hooks: ToolHooks, now: () => number = Date.now) {
    this.prefix = prefix;
    this.emit = emit;
    this.hooks = hooks;
    this.now = now;
  }

  /** Handles one update; returns false when it is not part of a turn's stream. */
  update(update: SessionUpdate): boolean {
    const record = update as unknown as Record<string, unknown>;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const text = chunkText(record);
        if (text === null || text === '') return true;
        const kind = update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'reasoning';
        const messageId = typeof record.messageId === 'string' ? record.messageId : null;
        this.append(kind, messageId, text);
        return true;
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.closeBlock();
        this.tool(record as unknown as ToolCallFields);
        return true;
      }
      case 'plan': {
        const entries = Array.isArray(record.entries) ? (record.entries as PlanEntry[]) : [];
        this.closeBlock();
        this.emit({ type: 'plan', steps: planSteps(entries) });
        return true;
      }
      default:
        return false;
    }
  }

  /** Merges a tool call (from an update or a permission request) and reports it. */
  tool(fields: ToolCallFields): ToolState | null {
    if (typeof fields.toolCallId !== 'string' || fields.toolCallId === '') return null;
    const previous = this.tools.get(fields.toolCallId) ?? null;
    const next = toToolCall(fields, previous, this.hooks, this.now());
    this.tools.set(fields.toolCallId, next);
    const media = toolContentMedia(fields.content, next.call.category);
    this.emit({
      type: 'tool',
      id: fields.toolCallId,
      tool: next.call,
      ...(media.length > 0 ? { media } : {}),
    });
    return next;
  }

  /** Whether a call it reported still runs (a long command or a build is not silence). */
  inFlight(): boolean {
    for (const state of this.tools.values()) {
      if (state.call.status === 'running') return true;
    }
    return false;
  }

  /** The person refused this call. */
  deny(toolCallId: string): void {
    const state = this.tools.get(toolCallId);
    if (!state) return;
    const next = denyTool(state, this.now());
    this.tools.set(toolCallId, next);
    this.emit({ type: 'tool', id: toolCallId, tool: next.call });
  }

  /** Closes open blocks; calls still running end with the turn. */
  finish(status: 'completed' | 'interrupted' | 'failed'): void {
    this.closeBlock();
    const now = this.now();
    for (const [id, state] of this.tools) {
      if (state.call.status !== 'running') continue;
      const call = {
        ...state.call,
        status: status === 'completed' ? 'done' : 'failed',
        endedAt: now,
      } as const;
      this.tools.set(id, { ...state, call });
      this.emit({ type: 'tool', id, tool: call });
    }
  }

  closeBlock(): void {
    const block = this.block;
    if (!block) return;
    this.block = null;
    if (block.kind === 'text') this.emit({ type: 'textDone', id: block.id, text: block.text });
    else this.emit({ type: 'reasoningDone', id: block.id, text: block.text });
  }

  private append(kind: OpenBlock['kind'], messageId: string | null, text: string): void {
    const open = this.block;
    if (
      !open ||
      open.kind !== kind ||
      (messageId !== null && open.messageId !== null && messageId !== open.messageId)
    ) {
      this.closeBlock();
      this.blocks++;
      this.block = {
        kind,
        id: `${this.prefix}:${kind === 'text' ? 't' : 'r'}${this.blocks}`,
        messageId,
        text: '',
      };
    }
    const block = this.block as OpenBlock;
    block.text += text;
    if (kind === 'text') {
      this.sawText = true;
      this.emit({ type: 'text', id: block.id, delta: text });
    } else this.emit({ type: 'reasoning', id: block.id, delta: text });
  }
}
