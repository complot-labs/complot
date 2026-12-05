/**
 * Parses the payload of the prompt hooks' private OSC sequence (everything
 * after `6973;`) into a mark. See `integration.ts` for who sends what.
 */

export type ShellMark =
  | { readonly kind: 'prompt' }
  | { readonly kind: 'input' }
  | { readonly kind: 'exec'; readonly text: string }
  | { readonly kind: 'done'; readonly exitCode: number | null }
  | { readonly kind: 'cwd'; readonly path: string };

const MAX_PAYLOAD = 8192;

/** Undoes the hooks' percent-encoding (control characters and `%`). */
export function percentDecode(text: string): string {
  return text.replace(/%([0-9A-Fa-f]{2})/g, (_whole, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

export function parseMark(payload: string): ShellMark | undefined {
  if (payload.length > MAX_PAYLOAD) return undefined;
  const separator = payload.indexOf(';');
  const kind = separator === -1 ? payload : payload.slice(0, separator);
  const rest = separator === -1 ? '' : payload.slice(separator + 1);
  switch (kind) {
    case 'prompt':
      return { kind: 'prompt' };
    case 'input':
      return { kind: 'input' };
    case 'exec':
      return { kind: 'exec', text: percentDecode(rest) };
    case 'done': {
      const code = rest.trim();
      if (!/^-?\d{1,10}$/.test(code)) return { kind: 'done', exitCode: null };
      return { kind: 'done', exitCode: Number.parseInt(code, 10) };
    }
    case 'cwd':
      return rest === '' ? undefined : { kind: 'cwd', path: percentDecode(rest) };
    case 'cwdraw':
      return rest === '' ? undefined : { kind: 'cwd', path: rest };
    default:
      return undefined;
  }
}
