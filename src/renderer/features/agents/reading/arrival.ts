import { useState } from 'react';
import { useRoom } from '../room-context';

/** Items whose arrival was already shown: drawn again (scrolled back into view), they are just there. */
const played = new Set<string>();

/**
 * Whether a row's item arrived while the room was open, the first time it is drawn: its content
 * rises into place then, and never again. A turn that was over when the room opened is just there.
 */
export function useArrival(item: { readonly id: string; readonly seq: number } | null): boolean {
  const { liveFrom } = useRoom();
  const [arriving] = useState(() => {
    if (item === null || liveFrom === undefined || item.seq <= liveFrom) return false;
    if (played.has(item.id)) return false;
    played.add(item.id);
    return true;
  });
  return arriving;
}
