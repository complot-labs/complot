import { RpcError } from '../../shared/rpc/errors';

/**
 * What a phone may send, said field by field. A shape reads an untrusted value and gives back one
 * of its own making: a field nobody named is not passed on, it is an error.
 */
export type Shape<T> = (value: unknown, name: string) => T;

export function refuse(message: string): never {
  throw new RpcError('invalid_params', message);
}

export const nothing: Shape<undefined> = (value, name) =>
  value === undefined || value === null ? undefined : refuse(`${name} takes nothing`);

export const flag: Shape<boolean> = (value, name) =>
  typeof value === 'boolean' ? value : refuse(`${name} must be true or false`);

export const whole =
  (min: number, max: number): Shape<number> =>
  (value, name) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
      ? value
      : refuse(`${name} must be a whole number from ${min} to ${max}`);

/** A place or a distance: any number between the two. */
export const within =
  (min: number, max: number): Shape<number> =>
  (value, name) =>
    typeof value === 'number' && value >= min && value <= max
      ? value
      : refuse(`${name} must be a number from ${min} to ${max}`);

/** Words of the person's: anything but a NUL, up to a length. */
export const text =
  (max: number): Shape<string> =>
  (value, name) => {
    if (typeof value !== 'string') return refuse(`${name} must be text`);
    if (value.length > max) return refuse(`${name} is too long`);
    if (value.includes('\0')) return refuse(`${name} is not text`);
    return value;
  };

/** Something the app named itself: short, one line, nothing that a path or an option could be. */
export const id: Shape<string> = (value, name) =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
    ? value
    : refuse(`${name} is not an id`);

/** A name a tool gave (an option, a control): any one line. */
export const word: Shape<string> = (value, name) => {
  if (typeof value !== 'string' || value === '' || value.length > 512) {
    return refuse(`${name} is not a name`);
  }
  for (const char of value) if (char.charCodeAt(0) < 32) return refuse(`${name} is not a name`);
  return value;
};

export const uuid: Shape<string> = (value, name) =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : refuse(`${name} is not an id`);

export const oneOf =
  <const T extends readonly (string | null)[]>(...choices: T): Shape<T[number]> =>
  (value, name) =>
    choices.includes(value as string | null)
      ? (value as T[number])
      : refuse(`${name} is not one of its choices`);

/** The value, or null; left out counts as null. */
export const orNull =
  <T>(shape: Shape<T>): Shape<T | null> =>
  (value, name) =>
    value === null || value === undefined ? null : shape(value, name);

/** Left out stays left out. */
export const maybe =
  <T>(shape: Shape<T>): Shape<T | undefined> =>
  (value, name) =>
    value === undefined ? undefined : shape(value, name);

export const list =
  <T>(shape: Shape<T>, max: number): Shape<T[]> =>
  (value, name) => {
    if (!Array.isArray(value) || value.length > max) {
      return refuse(`${name} must be a list of ${max} at most`);
    }
    return value.map((item, at) => shape(item, `${name}[${at}]`));
  };

export const map =
  <T>(shape: Shape<T>, max: number): Shape<Record<string, T>> =>
  (value, name) => {
    const entries = Object.entries(plain(value, name));
    if (entries.length > max) return refuse(`${name} has too many entries`);
    const out: Record<string, T> = Object.create(null) as Record<string, T>;
    for (const [key, item] of entries) out[word(key, name)] = shape(item, `${name}.${key}`);
    return { ...out };
  };

type Fields = Readonly<Record<string, Shape<unknown>>>;
type Read<F extends Fields> = { [K in keyof F]: ReturnType<F[K]> };

export const shape =
  <F extends Fields>(fields: F): Shape<Read<F>> =>
  (value, name) => {
    const given = plain(value, name);
    for (const key of Object.keys(given)) {
      if (!Object.hasOwn(fields, key)) return refuse(`${name} has a field that is not known`);
    }
    const out: Record<string, unknown> = {};
    for (const [key, read] of Object.entries(fields)) {
      const got = read(Object.hasOwn(given, key) ? given[key] : undefined, `${name}.${key}`);
      if (got !== undefined) out[key] = got;
    }
    return out as Read<F>;
  };

function plain(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refuse(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}
