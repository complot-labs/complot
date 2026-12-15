import { isRpcErrorShape, type RpcErrorShape } from './errors';

/**
 * The wire protocol. Every frame is one of these plain objects, so any transport
 * that can move structured-clone or JSON data can carry it.
 */
export type WireMessage =
  | {
      readonly kind: 'request';
      readonly id: number;
      readonly method: string;
      readonly params: unknown;
    }
  | { readonly kind: 'result'; readonly id: number; readonly result: unknown }
  | { readonly kind: 'error'; readonly id: number; readonly error: RpcErrorShape }
  | { readonly kind: 'subscribe'; readonly topic: string }
  | { readonly kind: 'unsubscribe'; readonly topic: string }
  | { readonly kind: 'event'; readonly topic: string; readonly payload: unknown }
  /** The server took the connection and answers from now on (sent once, first). */
  | { readonly kind: 'ready' };

const hasNumberId = (v: Record<string, unknown>): boolean =>
  typeof v.id === 'number' && Number.isSafeInteger(v.id);

/** Validates an incoming frame. Anything that fails is dropped by the receiver. */
export function parseWireMessage(value: unknown): WireMessage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  switch (v.kind) {
    case 'request':
      return hasNumberId(v) && typeof v.method === 'string' ? (v as WireMessage) : undefined;
    case 'result':
      return hasNumberId(v) ? (v as WireMessage) : undefined;
    case 'error':
      return hasNumberId(v) && isRpcErrorShape(v.error) ? (v as WireMessage) : undefined;
    case 'subscribe':
    case 'unsubscribe':
      return typeof v.topic === 'string' ? (v as WireMessage) : undefined;
    case 'event':
      return typeof v.topic === 'string' ? (v as WireMessage) : undefined;
    case 'ready':
      return { kind: 'ready' };
    default:
      return undefined;
  }
}
