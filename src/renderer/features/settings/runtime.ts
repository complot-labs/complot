import type { SearchEntry } from '../../../shared/settings-schema';
import { createStore } from '../../lib/store';

/**
 * The small moving parts the dialog shares: facts about this machine that row
 * rules read, the live entries of the search, and the layers Escape peels.
 */

// -------------------------------------------------------------------- facts

/** Facts by name (`window-material`, `projects`, `archived-threads`). Unknown facts are false. */
export const facts = createStore<Readonly<Record<string, boolean>>>({});

export function setFact(name: string, value: boolean): void {
  facts.set((previous) => (previous[name] === value ? previous : { ...previous, [name]: value }));
}

// ------------------------------------------------------------- live entries

type LiveSource = () => readonly SearchEntry[];

const sources = new Set<LiveSource>();

/** Grows whenever a live source may answer differently, so the index is rebuilt. */
export const liveVersion = createStore(0);

export function liveChanged(): void {
  liveVersion.set((version) => version + 1);
}

/**
 * Adds entries that come from data instead of the schema: a tool's own model
 * names, account labels, shortcut commands. Returns the undo.
 */
export function addLiveEntries(source: LiveSource): () => void {
  sources.add(source);
  liveChanged();
  return () => {
    sources.delete(source);
    liveChanged();
  };
}

export function liveEntries(): SearchEntry[] {
  return [...sources].flatMap((source) => {
    try {
      return [...source()];
    } catch {
      return [];
    }
  });
}

// ------------------------------------------------------------ escape layers
//
// Escape peels one layer at a time: an open menu closes by itself; then a key
// recording is cancelled, then the search text is cleared, and only then does
// the dialog close. Whatever holds a layer registers it here while it does.

const layers: (() => void)[] = [];

/** Registers something Escape should undo before the dialog closes. Returns the undo. */
export function pushEscapeLayer(undo: () => void): () => void {
  layers.push(undo);
  return () => {
    const at = layers.lastIndexOf(undo);
    if (at !== -1) layers.splice(at, 1);
  };
}

/** Undoes the top layer. False when there was none: the dialog may close. */
export function peelEscapeLayer(): boolean {
  const undo = layers.pop();
  if (undo === undefined) return false;
  undo();
  return true;
}

export function escapeLayerCount(): number {
  return layers.length;
}
