import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Structured logging for main and host: one JSON object per line, appended to
 * `<dataDir>/logs/<name>.log`, rotated by size. Every field passes through
 * {@link redact} first. Never log secrets on purpose anyway.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  child(scope: string): Logger;
}

export interface FileLoggerOptions {
  readonly dir: string;
  /** File name without extension. */
  readonly name: string;
  /** Written into every line, e.g. `main` or `host`. */
  readonly process: string;
  readonly maxBytes?: number;
  /** Rotated files to keep besides the current one. */
  readonly keep?: number;
  readonly minLevel?: LogLevel;
}

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SECRET_KEY =
  /(token|secret|passw(or)?d|authorization|cookie|api[-_]?key|credential|private[-_]?key|session[-_]?key)/i;
const SECRET_TEXT = /\b(Bearer\s+[\w.~+/-]+=*|sk-[\w-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})/g;
const MAX_STRING = 4000;
const MAX_ITEMS = 50;
const MAX_DEPTH = 5;

/** Returns a copy that is safe to write: secret-looking keys and values masked, sizes capped. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    const masked = value.replace(SECRET_TEXT, '[redacted]');
    return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function' || typeof value === 'symbol' ? String(value) : value;
  }
  if (depth >= MAX_DEPTH) return '[depth]';
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redact(value.message, depth + 1),
      stack: redact(value.stack, depth + 1),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ITEMS).map((item) => redact(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value).slice(0, MAX_ITEMS)) {
    out[key] = SECRET_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
  }
  return out;
}

class FileSink {
  readonly #path: string;
  readonly #maxBytes: number;
  readonly #keep: number;
  #fd: number | undefined;
  #size = 0;

  constructor(dir: string, name: string, maxBytes: number, keep: number) {
    mkdirSync(dir, { recursive: true });
    this.#path = join(dir, `${name}.log`);
    this.#maxBytes = maxBytes;
    this.#keep = keep;
    this.#open();
  }

  write(line: string): void {
    if (this.#fd === undefined) return;
    const bytes = Buffer.byteLength(line);
    if (this.#size + bytes > this.#maxBytes && this.#size > 0) this.#rotate();
    if (this.#fd === undefined) return;
    try {
      writeSync(this.#fd, line);
      this.#size += bytes;
    } catch {
      // A full disk or a vanished folder must never take the process down.
    }
  }

  close(): void {
    if (this.#fd === undefined) return;
    closeSync(this.#fd);
    this.#fd = undefined;
  }

  #open(): void {
    try {
      this.#fd = openSync(this.#path, 'a');
      this.#size = statSync(this.#path).size;
    } catch {
      this.#fd = undefined;
    }
  }

  #rotate(): void {
    this.close();
    try {
      const oldest = `${this.#path}.${this.#keep}`;
      if (existsSync(oldest)) rmSync(oldest);
      for (let i = this.#keep - 1; i >= 1; i--) {
        const from = `${this.#path}.${i}`;
        if (existsSync(from)) renameSync(from, `${this.#path}.${i + 1}`);
      }
      renameSync(this.#path, `${this.#path}.1`);
    } catch {
      // Keep appending to the current file if rotation is not possible.
    }
    this.#open();
  }
}

export interface FileLogger extends Logger {
  close(): void;
}

export function createFileLogger(options: FileLoggerOptions): FileLogger {
  const sink = new FileSink(
    options.dir,
    options.name,
    options.maxBytes ?? 1_000_000,
    options.keep ?? 3,
  );
  const min = LEVELS[options.minLevel ?? 'info'];

  const make = (scope: string | undefined): Logger => {
    const write = (level: LogLevel, message: string, fields?: LogFields): void => {
      if (LEVELS[level] < min) return;
      const entry = {
        time: new Date().toISOString(),
        level,
        process: options.process,
        ...(scope === undefined ? {} : { scope }),
        msg: redact(message),
        ...(fields === undefined ? {} : { fields: redact(fields) }),
      };
      sink.write(`${JSON.stringify(entry)}\n`);
    };
    return {
      debug: (m, f) => write('debug', m, f),
      info: (m, f) => write('info', m, f),
      warn: (m, f) => write('warn', m, f),
      error: (m, f) => write('error', m, f),
      child: (child) => make(scope === undefined ? child : `${scope}.${child}`),
    };
  };

  return Object.assign(make(undefined), { close: () => sink.close() });
}
