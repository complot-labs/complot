import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cloudModel } from './catalog';
import { MAX_PIECE_SECONDS, redactKey, transcribeCloud } from './cloud';
import { SpeechError } from './engine';

/**
 * The cloud path against a local fake service: what is sent, how answers and
 * refusals are read. No real service and no real key are ever used.
 */

interface Seen {
  readonly path: string;
  readonly auth: string | undefined;
  readonly fields: Record<string, string[]>;
  readonly fileBytes: number;
}

let server: Server;
let origin = '';
let seen: Seen[] = [];
let status = 200;
let answer: unknown = { text: 'hola mundo' };

async function readForm(request: IncomingMessage): Promise<Seen> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const form = await new Response(body, {
    headers: { 'content-type': request.headers['content-type'] ?? '' },
  }).formData();
  const fields: Record<string, string[]> = {};
  let fileBytes = 0;
  for (const [name, value] of form.entries()) {
    if (typeof value === 'string') fields[name] = [...(fields[name] ?? []), value];
    else fileBytes = value.size;
  }
  return { path: request.url ?? '', auth: request.headers.authorization, fields, fileBytes };
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void readForm(request).then((form) => {
      seen.push(form);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seen = [];
  status = 200;
  answer = { text: 'hola mundo' };
});

const KEY = 'test-key-not-real-0001';
const second = new Int16Array(16_000).fill(1000);

describe('cloud transcription', () => {
  it('sends one WAV with the model, the key and the one language', async () => {
    const text = await transcribeCloud({
      model: cloudModel('groq-whisper-large-v3-turbo'),
      key: KEY,
      samples: second,
      languages: ['es'],
      origin,
    });
    expect(text).toBe('hola mundo');
    expect(seen).toHaveLength(1);
    const [request] = seen;
    expect(request?.path).toBe('/openai/v1/audio/transcriptions');
    expect(request?.auth).toBe(`Bearer ${KEY}`);
    expect(request?.fields.model).toEqual(['whisper-large-v3-turbo']);
    expect(request?.fields.language).toEqual(['es']);
    expect(request?.fields.response_format).toEqual(['json']);
    expect(request?.fileBytes).toBe(44 + second.length * 2);
  });

  it('lets the model find the language when the person speaks several', async () => {
    await transcribeCloud({
      model: cloudModel('groq-whisper-large-v3'),
      key: KEY,
      samples: second,
      languages: ['es', 'en'],
      origin,
    });
    expect(seen[0]?.fields.language).toBeUndefined();
  });

  it('hands every language as a hint where the service takes several', async () => {
    await transcribeCloud({
      model: cloudModel('openai-gpt-transcribe'),
      key: KEY,
      samples: second,
      languages: ['es', 'en'],
      origin,
    });
    expect(seen[0]?.path).toBe('/v1/audio/transcriptions');
    expect(seen[0]?.fields['languages[]']).toEqual(['es', 'en']);
    expect(seen[0]?.fields.model).toEqual(['gpt-transcribe']);
  });

  it('sends a long take in pieces and joins the text', async () => {
    const long = new Int16Array(16_000 * (MAX_PIECE_SECONDS + 20)).fill(800);
    const pieces: string[] = [];
    const text = await transcribeCloud({
      model: cloudModel('groq-whisper-large-v3-turbo'),
      key: KEY,
      samples: long,
      languages: ['es'],
      origin,
      onPiece: (soFar) => pieces.push(soFar),
    });
    expect(seen).toHaveLength(2);
    for (const request of seen) {
      expect(request.fileBytes).toBeLessThanOrEqual(44 + 16_000 * MAX_PIECE_SECONDS * 2);
    }
    expect(text).toBe('hola mundo hola mundo');
    expect(pieces).toEqual(['hola mundo', 'hola mundo hola mundo']);
  });

  it('tells a refused key from a limit from a failure, without echoing the key', async () => {
    const model = cloudModel('groq-whisper-large-v3-turbo');
    const run = () =>
      failure(transcribeCloud({ model, key: KEY, samples: second, languages: ['es'], origin }));
    status = 401;
    answer = { error: { message: `Invalid API Key ${KEY}` } };
    const refused = await run();
    expect(refused).toBeInstanceOf(SpeechError);
    expect(refused.code).toBe('bad_key');
    expect(refused.message).not.toContain(KEY);

    status = 429;
    answer = { error: { message: 'Rate limit reached' } };
    expect((await run()).code).toBe('cloud_limit');

    status = 500;
    expect((await run()).code).toBe('cloud_failed');
  });

  it('says when the service cannot be reached', async () => {
    const error = await failure(
      transcribeCloud({
        model: cloudModel('groq-whisper-large-v3-turbo'),
        key: KEY,
        samples: second,
        languages: ['es'],
        origin: 'http://127.0.0.1:9',
      }),
    );
    expect(error.code).toBe('offline');
  });

  it('masks anything shaped like a key', () => {
    expect(redactKey('bad key gsk_abcdefgh1234 here', 'x')).toBe('bad key *** here');
    expect(redactKey('the key mykey123 is wrong', 'mykey123')).toBe('the key *** is wrong');
  });
});

/** The error a call failed with; fails the test when it succeeded. */
async function failure(call: Promise<string>): Promise<SpeechError> {
  try {
    await call;
  } catch (error) {
    return error as SpeechError;
  }
  throw new Error('The call was expected to fail');
}
