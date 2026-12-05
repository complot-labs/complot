import type { FileEncoding } from '../../shared/files';

/**
 * Text encodings of files on Windows: UTF-8 (with or without a byte order
 * mark), UTF-16 in both byte orders (with a mark, or recognized by its zero
 * bytes), and the legacy Western code page for anything that is not valid
 * UTF-8. Binary content is recognized and never decoded.
 */

const SAMPLE = 8192;

export class UnencodableError extends Error {
  override readonly name = 'UnencodableError';
}

/** Which UTF-16 byte order a mark-less sample looks like, if any. */
function utf16Without(bytes: Uint8Array): 'utf16le' | 'utf16be' | null {
  const length = Math.min(bytes.length, SAMPLE) & ~1;
  if (length < 4) return null;
  let evenZeros = 0;
  let oddZeros = 0;
  for (let i = 0; i < length; i += 2) {
    if (bytes[i] === 0) evenZeros++;
    if (bytes[i + 1] === 0) oddZeros++;
  }
  const pairs = length / 2;
  if (oddZeros / pairs > 0.4 && evenZeros / pairs < 0.05) return 'utf16le';
  if (evenZeros / pairs > 0.4 && oddZeros / pairs < 0.05) return 'utf16be';
  return null;
}

/** Whether a sample is binary: NUL bytes, or many control characters that text never has. */
export function looksBinary(bytes: Uint8Array): boolean {
  const length = Math.min(bytes.length, SAMPLE);
  if (length === 0) return false;
  let control = 0;
  for (let i = 0; i < length; i++) {
    const byte = bytes[i] ?? 0;
    if (byte === 0) return true;
    // tab, line feed, form feed, carriage return, escape (colored logs) and backspace are text
    if (
      byte < 32 &&
      byte !== 9 &&
      byte !== 10 &&
      byte !== 12 &&
      byte !== 13 &&
      byte !== 27 &&
      byte !== 8
    ) {
      control++;
    }
  }
  return control / length > 0.1;
}

function swap16(bytes: Uint8Array): Buffer {
  const copy = Buffer.from(bytes.subarray(0, bytes.length & ~1));
  return copy.swap16();
}

export function decodeText(bytes: Uint8Array): { text: string; encoding: FileEncoding } | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf8bom' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: Buffer.from(bytes.subarray(2)).toString('utf16le'), encoding: 'utf16le' };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: swap16(bytes.subarray(2)).toString('utf16le'), encoding: 'utf16be' };
  }
  const utf16 = utf16Without(bytes);
  if (utf16 === 'utf16le')
    return { text: Buffer.from(bytes).toString('utf16le'), encoding: 'utf16le' };
  if (utf16 === 'utf16be') return { text: swap16(bytes).toString('utf16le'), encoding: 'utf16be' };
  if (looksBinary(bytes)) return null;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows1252' };
  }
}

let legacyTable: Map<number, number> | undefined;

/** Code point → byte for the legacy code page, built from the platform's own decoder. */
function legacy(): Map<number, number> {
  if (legacyTable !== undefined) return legacyTable;
  const table = new Map<number, number>();
  const decoder = new TextDecoder('windows-1252');
  for (let byte = 0; byte < 256; byte++) {
    const char = decoder.decode(Uint8Array.of(byte));
    const point = char.codePointAt(0);
    if (point !== undefined && char.length === 1) table.set(point, byte);
  }
  legacyTable = table;
  return table;
}

export function encodeText(text: string, encoding: FileEncoding): Buffer {
  switch (encoding) {
    case 'utf8':
      return Buffer.from(text, 'utf8');
    case 'utf8bom':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
    case 'utf16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    case 'utf16be':
      return Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);
    case 'windows1252': {
      const table = legacy();
      const out = Buffer.alloc(text.length);
      let length = 0;
      for (const char of text) {
        const byte = table.get(char.codePointAt(0) ?? -1);
        if (byte === undefined) {
          throw new UnencodableError(
            `The character ${JSON.stringify(char)} has no place in this encoding`,
          );
        }
        out[length++] = byte;
      }
      return out.subarray(0, length);
    }
  }
}

/** The first line ending in the text (LF when there is none). */
export function detectEol(text: string): '\n' | '\r\n' {
  const index = text.indexOf('\n');
  return index > 0 && text[index - 1] === '\r' ? '\r\n' : '\n';
}
