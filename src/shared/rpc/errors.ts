/**
 * Errors that cross a process boundary. They travel as plain {@link RpcErrorShape}
 * objects and are rebuilt into {@link RpcError} on the receiving side.
 *
 * Core codes are listed in {@link CoreErrorCode}. A domain adds its own codes
 * prefixed with its name, e.g. `settings.unknown_key`.
 */

export type CoreErrorCode =
  /** No response arrived in time. */
  | 'timeout'
  /** The connection dropped before a response arrived (e.g. the host restarted). */
  | 'disconnected'
  /** The method does not exist on the other side. */
  | 'unknown_method'
  /** The params did not pass validation. */
  | 'invalid_params'
  /** An unexpected failure inside a handler. */
  | 'internal';

export type ErrorCode = CoreErrorCode | `${string}.${string}`;

export interface RpcErrorShape {
  readonly code: ErrorCode;
  readonly message: string;
  /** Optional structured detail. Must be JSON-safe and never contain secrets. */
  readonly data?: unknown;
}

export class RpcError extends Error {
  override readonly name = 'RpcError';
  readonly code: ErrorCode;
  readonly data: unknown;

  constructor(code: ErrorCode, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }

  toShape(): RpcErrorShape {
    return this.data === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, data: this.data };
  }

  static fromShape(shape: RpcErrorShape): RpcError {
    return new RpcError(shape.code, shape.message, shape.data);
  }

  /** Converts anything thrown by a handler into a shape that is safe to send. */
  static toShape(error: unknown): RpcErrorShape {
    if (error instanceof RpcError) return error.toShape();
    const message = error instanceof Error ? error.message : 'Unexpected error';
    return { code: 'internal', message };
  }
}

export function isRpcErrorShape(value: unknown): value is RpcErrorShape {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.code === 'string' && typeof v.message === 'string';
}
