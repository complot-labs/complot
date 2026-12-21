import { type ClientHttp2Session, connect } from 'node:http2';

/**
 * The emulator's own control interface: gRPC over HTTP/2 on a local port the
 * app gives it at start (`-grpc <port>`, which also turns its token check off;
 * the port listens on this computer only). Written on `node:http2` so the app
 * needs no gRPC package: a request is one length-prefixed message, a stream
 * answers with many.
 */

const SERVICE = '/android.emulation.control.EmulatorController/';
/** The flow-control window, for the session and each stream. */
const WINDOW = 32 * 1024 * 1024;

/** A gRPC message on the wire: a compression flag, a 4-byte big-endian length, the bytes. */
export function frameMessage(message: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + message.length);
  new DataView(out.buffer).setUint32(1, message.length);
  out.set(message, 5);
  return out;
}

/**
 * Splits what arrived into whole messages; a partial one waits for its rest. Chunks are kept as
 * they came and joined once a whole message is there: joining on every chunk made a frame of
 * megabytes cost its size times its chunk count (measured: a few frames a second).
 */
export class MessageReader {
  readonly #chunks: Uint8Array[] = [];
  #size = 0;

  #take(count: number): Uint8Array {
    const out = new Uint8Array(count);
    let at = 0;
    while (at < count) {
      const chunk = this.#chunks[0] as Uint8Array;
      const used = Math.min(chunk.length, count - at);
      out.set(chunk.subarray(0, used), at);
      at += used;
      if (used === chunk.length) this.#chunks.shift();
      else this.#chunks[0] = chunk.subarray(used);
    }
    this.#size -= count;
    return out;
  }

  #peekLength(): number {
    const head = new Uint8Array(5);
    let at = 0;
    for (const chunk of this.#chunks) {
      const used = Math.min(chunk.length, 5 - at);
      head.set(chunk.subarray(0, used), at);
      at += used;
      if (at === 5) break;
    }
    if (head[0] !== 0) throw new Error('grpc: compressed messages are not asked for');
    return new DataView(head.buffer).getUint32(1);
  }

  push(chunk: Uint8Array): Uint8Array[] {
    if (chunk.length > 0) {
      this.#chunks.push(chunk);
      this.#size += chunk.length;
    }
    const messages: Uint8Array[] = [];
    while (this.#size >= 5) {
      const length = this.#peekLength();
      if (this.#size < 5 + length) break;
      this.#take(5);
      messages.push(this.#take(length));
    }
    return messages;
  }
}

export class GrpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export interface Stream {
  /** Ends the stream from this side. */
  cancel(): void;
  /** Settles when the stream ends, for any reason. */
  readonly done: Promise<void>;
}

export class EmulatorLink {
  readonly #port: number;
  #session: ClientHttp2Session | null = null;

  constructor(port: number) {
    this.#port = port;
  }

  #open(): ClientHttp2Session {
    if (this.#session !== null && !this.#session.closed && !this.#session.destroyed) {
      return this.#session;
    }
    // A frame of the screen is megabytes: HTTP/2's default 64 KB window held the stream to a
    // few frames a second (measured), so the window is opened wide.
    const session = connect(`http://127.0.0.1:${this.#port}`, {
      settings: { initialWindowSize: WINDOW },
    });
    session.on('error', () => undefined);
    session.on('connect', () => session.setLocalWindowSize(WINDOW));
    session.on('close', () => {
      if (this.#session === session) this.#session = null;
    });
    this.#session = session;
    return session;
  }

  #request(method: string, message: Uint8Array) {
    const request = this.#open().request({
      ':method': 'POST',
      ':path': SERVICE + method,
      'content-type': 'application/grpc',
      te: 'trailers',
    });
    request.end(frameMessage(message));
    return request;
  }

  /** One call, one answer. */
  call(method: string, message: Uint8Array, timeoutMs = 5000): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const request = this.#request(method, message);
      const reader = new MessageReader();
      const answers: Uint8Array[] = [];
      let status = -1;
      let detail = '';
      const timer = setTimeout(() => {
        request.close();
        reject(new GrpcError(4, `${method} did not answer in ${timeoutMs} ms`));
      }, timeoutMs);
      const read = (headers: Record<string, unknown>): void => {
        if (headers['grpc-status'] !== undefined) status = Number(headers['grpc-status']);
        if (typeof headers['grpc-message'] === 'string') detail = headers['grpc-message'];
      };
      request.on('response', read);
      request.on('trailers', read);
      request.on('data', (chunk: Buffer) => {
        try {
          answers.push(...reader.push(chunk));
        } catch (error) {
          request.close();
          reject(error);
        }
      });
      request.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      request.on('close', () => {
        clearTimeout(timer);
        if (status !== 0) {
          reject(new GrpcError(status, detail || `${method} failed (${status})`));
        } else resolve(answers[0] ?? new Uint8Array(0));
      });
    });
  }

  /** One call, many answers, until either side ends it. */
  stream(method: string, message: Uint8Array, onMessage: (message: Uint8Array) => void): Stream {
    const request = this.#request(method, message);
    const reader = new MessageReader();
    const done = new Promise<void>((resolve) => {
      request.on('close', () => resolve());
    });
    request.on('error', () => undefined);
    request.on('data', (chunk: Buffer) => {
      try {
        for (const answer of reader.push(chunk)) onMessage(answer);
      } catch {
        request.close();
      }
    });
    return {
      cancel: () => {
        if (!request.closed) request.close();
      },
      done,
    };
  }

  close(): void {
    this.#session?.close();
    this.#session = null;
  }
}
