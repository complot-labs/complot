/** Joins class names, skipping the falsy ones. */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  let out = '';
  for (const part of parts) {
    if (part) out = out === '' ? part : `${out} ${part}`;
  }
  return out;
}
