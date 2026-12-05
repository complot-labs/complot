import { RpcError } from '../../shared/rpc/errors';

/**
 * Checks for everything that crosses into the files and terminal domains over
 * RPC. The contract types are compile-time only; these run on every call.
 */

export const MAX_PATH_LENGTH = 32_767;

function fail(message: string): never {
  throw new RpcError('invalid_params', message);
}

export function record(value: unknown, name = 'params'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function str(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string') fail(`${name} must be a string`);
  if (value.length > max) fail(`${name} is too long`);
  return value;
}

export function nonEmpty(value: unknown, name: string, max: number): string {
  const text = str(value, name, max);
  if (text.trim() === '') fail(`${name} is empty`);
  return text;
}

export function optStr(value: unknown, name: string, max: number): string | undefined {
  return value === undefined || value === null ? undefined : str(value, name, max);
}

export function int(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function optInt(value: unknown, name: string, min: number, max: number): number | undefined {
  return value === undefined || value === null ? undefined : int(value, name, min, max);
}

export function bool(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') fail(`${name} must be true or false`);
  return value;
}

export function optBool(value: unknown, name: string): boolean | undefined {
  return value === undefined || value === null ? undefined : bool(value, name);
}

export function oneOf<const T extends string>(
  value: unknown,
  name: string,
  choices: readonly T[],
): T {
  if (typeof value !== 'string' || !(choices as readonly string[]).includes(value)) {
    fail(`${name} must be one of ${choices.join(', ')}`);
  }
  return value as T;
}

/** A path as text: not empty, no NUL, bounded. Safety (roots) is checked separately. */
export function pathText(value: unknown, name = 'path'): string {
  const text = nonEmpty(value, name, MAX_PATH_LENGTH);
  if (text.includes('\0')) fail(`${name} contains a NUL character`);
  return text;
}
