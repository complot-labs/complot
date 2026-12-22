import { useEffect, useState } from 'react';
import type { FoundWords } from '../../../../shared/work';
import { host } from '../../../lib/host';

const TYPING_MS = 160;
/** Fewer letters than this are in every conversation there is. */
const LETTERS = 2;
const NONE: readonly FoundWords[] = [];

/** Conversations that hold these words, read once typing rests. The last ones stay meanwhile. */
export function useFoundWords(query: string): readonly FoundWords[] {
  const words = query.trim();
  const [found, setFound] = useState<readonly FoundWords[]>(NONE);
  useEffect(() => {
    if (words.length < LETTERS) {
      setFound(NONE);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      host.call('work.find', { query: words }).then(
        (list) => {
          if (live) setFound(list);
        },
        () => undefined,
      );
    }, TYPING_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [words]);
  return found;
}
