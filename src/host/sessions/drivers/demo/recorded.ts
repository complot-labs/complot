/**
 * `COMPLOT_TEST_DEMO_STREAMS=<folder>`: a prompt with a line `stream <name>` plays
 * `<folder>/<name>.json`, an answer recorded from a real turn, piece by piece at the moments
 * the pieces came. A measurement of the conversation then streams the same text at the same
 * pace every time, without a tool or anyone's quota.
 *
 * The file: `{ "blocks": [{ "kind": "text" | "reasoning", "deltas": [[ms, "piece"], …] }] }`,
 * each `ms` counted from the start of its block. Never read in a packaged build (the demo
 * tool is not in one).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface RecordedBlock {
  readonly kind: 'text' | 'reasoning';
  /** When each piece came, in ms from the start of the block, and the piece. */
  readonly deltas: readonly (readonly [number, string])[];
}

const LINE = /^\s*stream\s+([a-z0-9][a-z0-9-]{0,63})\s*$/m;

/** The blocks a prompt asks to play, or `null` when it names none (or none that can be read). */
export function recordedStream(
  prompt: string,
  folder: string | undefined = process.env.COMPLOT_TEST_DEMO_STREAMS,
): readonly RecordedBlock[] | null {
  if (folder === undefined || folder === '') return null;
  const name = LINE.exec(prompt)?.[1];
  if (name === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
    const blocks = (parsed as { blocks?: unknown }).blocks;
    if (!Array.isArray(blocks)) return null;
    const out: RecordedBlock[] = [];
    for (const block of blocks as { kind?: unknown; deltas?: unknown }[]) {
      if ((block.kind !== 'text' && block.kind !== 'reasoning') || !Array.isArray(block.deltas)) {
        return null;
      }
      const deltas: [number, string][] = [];
      for (const delta of block.deltas as unknown[]) {
        if (!Array.isArray(delta)) return null;
        const [at, piece] = delta as unknown[];
        if (typeof at !== 'number' || !Number.isFinite(at) || typeof piece !== 'string') {
          return null;
        }
        deltas.push([Math.max(0, at), piece]);
      }
      out.push({ kind: block.kind, deltas });
    }
    return out;
  } catch {
    return null;
  }
}
