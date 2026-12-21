/**
 * Just enough of the protocol buffers wire format for the emulator's own
 * control interface (`emulator/lib/emulator_controller.proto` in the SDK):
 * varints, length-delimited fields and doubles. Written here so the app needs
 * no protobuf package for a handful of small messages.
 */

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH = 2;
const WIRE_FIXED32 = 5;

/** Builds one message, field by field, in the order written. */
export class ProtoWriter {
  readonly #bytes: number[] = [];

  #varint(value: bigint): void {
    let rest = BigInt.asUintN(64, value);
    while (rest > 0x7fn) {
      this.#bytes.push(Number(rest & 0x7fn) | 0x80);
      rest >>= 7n;
    }
    this.#bytes.push(Number(rest));
  }

  #key(field: number, wire: number): void {
    this.#varint(BigInt((field << 3) | wire));
  }

  /** An int32, uint32, enum or bool field. Zero is the default and is left out. */
  int(field: number, value: number | boolean): this {
    const n = typeof value === 'boolean' ? (value ? 1 : 0) : Math.trunc(value);
    if (n === 0) return this;
    this.#key(field, WIRE_VARINT);
    this.#varint(BigInt(n));
    return this;
  }

  double(field: number, value: number): this {
    if (value === 0) return this;
    this.#key(field, WIRE_FIXED64);
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, true);
    for (let i = 0; i < 8; i++) this.#bytes.push(view.getUint8(i));
    return this;
  }

  bytes(field: number, value: Uint8Array): this {
    this.#key(field, WIRE_LENGTH);
    this.#varint(BigInt(value.length));
    for (const byte of value) this.#bytes.push(byte);
    return this;
  }

  string(field: number, value: string): this {
    if (value === '') return this;
    return this.bytes(field, new TextEncoder().encode(value));
  }

  message(field: number, value: ProtoWriter): this {
    return this.bytes(field, value.finish());
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.#bytes);
  }
}

/** One field as read: a number for varints and fixed widths, bytes for length-delimited ones. */
export type ProtoValue = number | Uint8Array;

/**
 * Reads a message into its fields, each a list (a repeated field keeps every value). Unknown
 * wire types end the read with an error: the input is not this format.
 */
export function readProto(buffer: Uint8Array): Map<number, ProtoValue[]> {
  const fields = new Map<number, ProtoValue[]>();
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let at = 0;
  const varint = (): number => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (at >= buffer.length) throw new Error('protobuf: truncated varint');
      const byte = buffer[at++] as number;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7n;
      if (shift > 63n) throw new Error('protobuf: varint too long');
    }
    // Signed: an int32 such as -3 travels as a 64-bit two's complement and comes back as -3.
    return Number(BigInt.asIntN(64, result));
  };
  while (at < buffer.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    let value: ProtoValue;
    if (wire === WIRE_VARINT) value = varint();
    else if (wire === WIRE_FIXED64) {
      if (at + 8 > buffer.length) throw new Error('protobuf: truncated fixed64');
      value = view.getFloat64(at, true);
      at += 8;
    } else if (wire === WIRE_LENGTH) {
      const length = varint();
      if (at + length > buffer.length) throw new Error('protobuf: truncated field');
      value = buffer.subarray(at, at + length);
      at += length;
    } else if (wire === WIRE_FIXED32) {
      if (at + 4 > buffer.length) throw new Error('protobuf: truncated fixed32');
      value = view.getUint32(at, true);
      at += 4;
    } else throw new Error(`protobuf: wire type ${wire}`);
    const list = fields.get(field);
    if (list === undefined) fields.set(field, [value]);
    else list.push(value);
  }
  return fields;
}

/** The last value of a numeric field, or the fallback. */
export function numberAt(fields: Map<number, ProtoValue[]>, field: number, fallback = 0): number {
  const value = fields.get(field)?.at(-1);
  return typeof value === 'number' ? value : fallback;
}

/** The last value of a length-delimited field, or null. */
export function bytesAt(fields: Map<number, ProtoValue[]>, field: number): Uint8Array | null {
  const value = fields.get(field)?.at(-1);
  return value instanceof Uint8Array ? value : null;
}
