import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { mediaKindOf, nameOf } from '../../../shared/media';
import { every } from '../../lib/pacer';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { ThreadContext, type ThreadContextValue, useThread } from './context';
import { type Block, BlockStream, normalize, parseBlocks } from './markdown/blocks';
import type { FileRef } from './markdown/paths';
import { type RenderContext, renderBlock } from './markdown/render';
import { useOpenInViewer } from './media/viewer-context';
import { RevealBuffer, snapToWord, TICK_MS, wordOpacity } from './reveal';

export interface ProseProps {
  /** Markdown, as the tool wrote it. */
  readonly text: string;
  /** The text is still arriving: bursts are smoothed and the open block is repaired before it is shown. */
  readonly streaming?: boolean;
  /** Outside a timeline: where links and file references go. Inside one, the timeline's own are used. */
  readonly onOpenLink?: (url: string) => void;
  readonly onOpenFile?: (file: FileRef) => void;
  readonly className?: string;
}

interface Reveal {
  /** Characters on screen. */
  readonly shown: number;
  /** Counts the ticks: a tick with nothing new still moves the words that are fading in. */
  readonly tick: number;
}

/**
 * How much of `source` is on screen. Text that was there when the component
 * mounted shows at once; what arrives later flows in through the reveal buffer,
 * ticked on the window's one pace, sixteen times a second (so the working
 * indicator's and the shimmer's steps land in the same pictures as the text),
 * and only while something is waiting or the newest words are still fading in.
 * Nothing ticks while the window is hidden; the first tick after catches up.
 */
function useReveal(source: string, streaming: boolean): Reveal {
  const everStreamed = useRef(streaming);
  if (streaming) everStreamed.current = true;
  const buffer = useRef<RevealBuffer | null>(null);
  const [view, setView] = useState<Reveal>({ shown: source.length, tick: 0 });
  const loop = useRef({
    stop: undefined as (() => void) | undefined,
    shown: -1,
    grewAt: Number.NEGATIVE_INFINITY,
  });

  useEffect(() => {
    if (!everStreamed.current) return;
    const now = performance.now();
    let current = buffer.current;
    if (current === null) {
      current = new RevealBuffer();
      current.push(source.length, now);
      current.showAll();
      buffer.current = current;
    } else {
      current.push(source.length, now);
    }
    if (streaming) current.resume();
    else current.end(now);

    const state = loop.current;
    const step = (): void => {
      const target = buffer.current;
      if (target === null) return;
      const at = performance.now();
      const shown = target.tick(at);
      if (shown !== state.shown) {
        state.shown = shown;
        state.grewAt = at;
      }
      // Drawn now, in the pace's own task, so it shares its picture with every loop due with it.
      flushSync(() => setView((before) => ({ shown, tick: before.tick + 1 })));
      // Nothing waits and the newest words are in: the loop rests until more text comes.
      if (!target.pending && at - state.grewAt >= MOTION.wordFade) {
        state.stop?.();
        state.stop = undefined;
      }
    };
    if (current.pending) {
      // Text, not decoration: it keeps coming in the background and under reduced motion.
      state.stop ??= every(TICK_MS, step, { motion: false });
    } else {
      const shown = current.shown;
      setView((before) => (before.shown === shown ? before : { shown, tick: before.tick }));
    }
  }, [source, streaming]);

  useEffect(() => {
    const state = loop.current;
    return () => {
      state.stop?.();
      state.stop = undefined;
    };
  }, []);

  if (!everStreamed.current) return { shown: source.length, tick: 0 };
  return { shown: snapToWord(source, Math.min(view.shown, source.length)), tick: view.tick };
}

/** Opens a local picture, clip or sound of an answer in the thread's viewer. */
function useViewMedia(): ((path: string) => void) | undefined {
  const view = useOpenInViewer();
  return useMemo(() => {
    if (view === null) return undefined;
    return (path: string) => {
      const kind = mediaKindOf(path);
      if (kind !== null) view({ path, name: nameOf(path), kind, stored: false });
    };
  }, [view]);
}

interface BlockProps {
  readonly block: Block;
  /** The first paint of a text that was already there: nothing fades in. */
  readonly instant: boolean;
  /** The reveal's tick: the live block draws again on each one, while its words fade in. */
  readonly tick: number;
}

/** A finished block. It renders once and never again. */
const DoneBlock = memo(function DoneBlock({ block }: { readonly block: Block }) {
  const { actions } = useThread();
  const onViewMedia = useViewMedia();
  const context: RenderContext = {
    live: false,
    fadeFrom: Number.POSITIVE_INFINITY,
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  return renderBlock(block.token, block.key, context);
});

/**
 * The block that is being written. Words that arrived within the last fade are
 * spans at the opacity their age gives them on this tick; older ones are plain text.
 */
const LiveBlock = memo(function LiveBlock({ block, instant }: BlockProps) {
  const { actions } = useThread();
  const onViewMedia = useViewMedia();
  const history = useRef<{ at: number; words: number }[]>([]);
  const now = performance.now();
  const seen = history.current;
  const settledBefore = now - MOTION.wordFade;
  while (seen.length > 1 && (seen[1] as { at: number }).at <= settledBefore) seen.shift();
  const first = seen[0];
  const fadeFrom = instant
    ? Number.POSITIVE_INFINITY
    : first !== undefined && first.at <= settledBefore
      ? first.words
      : 0;
  // A word's age: since the first draw that already counted it, or none (it is new on this one).
  const fadeOf = (index: number): number => {
    const since = seen.find((entry) => entry.words > index);
    return wordOpacity(since === undefined ? 0 : now - since.at, MOTION.wordFade);
  };
  const context: RenderContext = {
    live: true,
    fadeFrom,
    fadeOf,
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  const node = renderBlock(block.token, block.key, context);
  seen.push({ at: instant ? Number.NEGATIVE_INFINITY : now, words: context.words.count });
  return node;
});

function BlockView({ block, instant, tick }: BlockProps) {
  return block.live ? (
    <LiveBlock block={block} instant={instant} tick={tick} />
  ) : (
    <DoneBlock block={block} />
  );
}

function ProseBlocks({ text, streaming = false, className }: ProseProps) {
  const source = useMemo(() => normalize(text), [text]);
  const { shown, tick } = useReveal(source, streaming);
  const live = streaming || shown < source.length;
  const stream = useRef<BlockStream | null>(null);
  const firstPaint = useRef(true);
  // What is on screen. Text that arrives while the reveal has not reached it yet changes nothing
  // here: the blocks are read again only when what is shown changes (a string compares by value).
  const visible = live && shown < source.length ? source.slice(0, shown) : source;
  const blocks = useMemo(() => {
    if (!live) {
      const open = stream.current;
      stream.current = null;
      return open === null ? parseBlocks(visible) : open.finish(visible);
    }
    stream.current ??= new BlockStream();
    return stream.current.update(visible);
  }, [visible, live]);
  const instant = firstPaint.current;
  useEffect(() => {
    firstPaint.current = false;
  }, []);

  return (
    <div className={cx('th-prose', className)} data-live={live ? '' : undefined}>
      {blocks.map((block) => (
        <BlockView key={block.key} block={block} instant={instant} tick={tick} />
      ))}
    </div>
  );
}

/**
 * The answer: plain, well-set text. Markdown is read block by block; finished
 * blocks render once; only the block that is being written re-renders, and
 * only its newest words carry a fade, stepped with the reveal's ticks.
 */
export const Prose = memo(function Prose(props: ProseProps) {
  const inherited = useThread();
  const { onOpenLink, onOpenFile } = props;
  const value = useMemo<ThreadContextValue | null>(() => {
    if (onOpenLink === undefined && onOpenFile === undefined) return null;
    return {
      ...inherited,
      actions: {
        ...inherited.actions,
        ...(onOpenLink === undefined ? {} : { onOpenLink }),
        ...(onOpenFile === undefined ? {} : { onOpenFile }),
      },
    };
  }, [inherited, onOpenLink, onOpenFile]);
  if (value === null) return <ProseBlocks {...props} />;
  return (
    <ThreadContext.Provider value={value}>
      <ProseBlocks {...props} />
    </ThreadContext.Provider>
  );
});
