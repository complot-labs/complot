import { RpcError } from '../../../shared/rpc/errors';
import type {
  Attachment,
  DrawnIds,
  GenerateRequest,
  RequestAnswer,
  ThreadScope,
} from '../../../shared/sessions';

/**
 * Checks for everything that crosses into the engine over RPC. The types are
 * compile-time only; these run on every call.
 */

export const MAX_TEXT = 200_000;
const MAX_ID = 200;
const MAX_PATH = 4096;
const MAX_ATTACHMENTS = 50;

function fail(message: string): never {
  throw new RpcError('invalid_params', message);
}

export function record(value: unknown, name = 'params'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function str(value: unknown, name: string, max = MAX_ID): string {
  if (typeof value !== 'string') fail(`${name} must be a string`);
  if (value.length > max) fail(`${name} is too long`);
  return value;
}

export function id(value: unknown, name: string): string {
  const text = str(value, name);
  if (text === '') fail(`${name} is empty`);
  return text;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** An id the caller made for something new. */
function uuid(value: unknown, name: string): string {
  const text = str(value, name);
  if (!UUID.test(text)) fail(`${name} is not a UUID`);
  return text.toLowerCase();
}

export function optDrawn(value: unknown): DrawnIds | undefined {
  return value === undefined || value === null ? undefined : drawn(value);
}

export function drawn(value: unknown): DrawnIds {
  const ids = record(value, 'drawn');
  return { itemId: uuid(ids.itemId, 'drawn.itemId'), turnId: uuid(ids.turnId, 'drawn.turnId') };
}

export function optStr(value: unknown, name: string, max = MAX_ID): string | null {
  return value === null || value === undefined ? null : str(value, name, max);
}

export function bool(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') fail(`${name} must be true or false`);
  return value;
}

export function optBool(value: unknown, name: string): boolean | null {
  return value === null || value === undefined ? null : bool(value, name);
}

export function int(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function optInt(value: unknown, name: string, min: number, max: number): number | null {
  return value === null || value === undefined ? null : int(value, name, min, max);
}

export function oneOf<const T extends readonly string[]>(
  value: unknown,
  name: string,
  options: T,
): T[number] {
  if (typeof value !== 'string' || !options.includes(value)) {
    fail(`${name} must be one of ${options.join(', ')}`);
  }
  return value as T[number];
}

export function path(value: unknown, name: string): string {
  const text = id(value, name);
  if (text.length > MAX_PATH) fail(`${name} is too long`);
  if (text.includes('\0')) fail(`${name} is not a valid path`);
  return text;
}

export function stringMap(value: unknown, name: string): Record<string, string> {
  const input = record(value, name);
  const entries = Object.entries(input);
  if (entries.length > 64) fail(`${name} has too many entries`);
  const out: Record<string, string> = {};
  for (const [key, item] of entries) {
    if (key.length > MAX_ID) fail(`${name} has a key that is too long`);
    out[key] = str(item, `${name}.${key}`, 1024);
  }
  return out;
}

export function optStringMap(value: unknown, name: string): Record<string, string> | null {
  return value === null || value === undefined ? null : stringMap(value, name);
}

export function scope(value: unknown, name = 'scope'): ThreadScope {
  const input = record(value, name);
  switch (input.kind) {
    case 'project':
      return { kind: 'project', projectId: id(input.projectId, `${name}.projectId`) };
    case 'agent':
      return { kind: 'agent', agentId: id(input.agentId, `${name}.agentId`) };
    case 'scratch':
      return { kind: 'scratch' };
    default:
      return fail(`${name}.kind must be project, agent or scratch`);
  }
}

export function optScope(value: unknown): ThreadScope | null {
  return value === null || value === undefined ? null : scope(value);
}

export function attachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) fail('attachments must be a list');
  if (value.length > MAX_ATTACHMENTS) fail('too many attachments');
  return value.map((raw, index): Attachment => {
    const name = `attachments[${index}]`;
    const input = record(raw, name);
    switch (input.kind) {
      case 'image':
      case 'file':
        return {
          kind: input.kind,
          path: path(input.path, `${name}.path`),
          name: str(input.name, `${name}.name`, 512),
        };
      case 'selection':
        return {
          kind: 'selection',
          path: path(input.path, `${name}.path`),
          startLine: int(input.startLine, `${name}.startLine`, 1, 10_000_000),
          endLine: int(input.endLine, `${name}.endLine`, 1, 10_000_000),
          text: str(input.text, `${name}.text`, MAX_TEXT),
          note: optStr(input.note, `${name}.note`, 20_000),
          ...(input.on === 'removed' || input.on === 'file' ? { on: input.on } : {}),
        };
      default:
        return fail(`${name}.kind must be image, file or selection`);
    }
  });
}

export function answer(value: unknown): RequestAnswer {
  const input = record(value, 'answer');
  const picks: Record<string, readonly string[]> = {};
  if (input.picks !== undefined && input.picks !== null) {
    const raw = record(input.picks, 'answer.picks');
    for (const [question, options] of Object.entries(raw)) {
      if (!Array.isArray(options) || options.length > 50) fail('answer.picks must hold lists');
      picks[question] = options.map((option, index) =>
        id(option, `answer.picks.${question}[${index}]`),
      );
    }
  }
  const texts: Record<string, string> = {};
  if (input.texts !== undefined && input.texts !== null) {
    const raw = record(input.texts, 'answer.texts');
    if (Object.keys(raw).length > 50) fail('answer.texts holds too many answers');
    for (const [question, text] of Object.entries(raw)) {
      texts[id(question, 'answer.texts key')] = str(text, `answer.texts.${question}`, 20_000);
    }
  }
  return {
    choiceId: optStr(input.choiceId, 'answer.choiceId'),
    text: optStr(input.text, 'answer.text', 20_000),
    picks,
    ...(input.texts === undefined ? {} : { texts }),
    ...(input.note === undefined ? {} : { note: optStr(input.note, 'answer.note', 20_000) }),
  };
}

const PURPOSES = ['threadTitle', 'branchName', 'commitMessage', 'pullRequest'] as const;

export function generateRequest(value: unknown): GenerateRequest {
  const input = record(value);
  return {
    purpose: oneOf(input.purpose, 'purpose', PURPOSES),
    input: str(input.input, 'input', MAX_TEXT),
    cwd: input.cwd === null || input.cwd === undefined ? null : path(input.cwd, 'cwd'),
  };
}
