import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { mediaKindOf, nameOf } from '../../../shared/media';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { ThreadContext, type ThreadContextValue, useThread } from './context';
import { type Block, BlockStream, normalize, parseBlocks } from './markdown/blocks';
import type { FileRef } from './markdown/paths';
import { type RenderContext, renderBlock } from './markdown/render';
import { useOpenInViewer } from './media/viewer-context';
import { MIN_TICK_MS, RevealBuffer, snapToWord } from './reveal';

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

/**
 * How much of `source` is on screen. Text that was there when the component
 * mounted shows at once; what arrives later flows in through the reveal buffer,
 * driven by animation frames, at most sixty times a second, and only while
 * something is waiting.
 */
function useReveal(source: string, streaming: boolean): number {
  const everStreamed = useRef(streaming);
  if (streaming) everStreamed.current = true;
  const buffer = useRef<RevealBuffer | null>(null);
  const [shown, setShown] = useState(source.length);
  const loop = useRef({ frame: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });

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
    const step = (at: number): void => {
      state.frame = 0;
      const target = buffer.current;
      if (target === null) return;
      setShown(target.tick(at));
      if (!target.pending) return;
      // The next tick waits for the frame after the minimum spacing: sixty a second at most.
      state.timer = setTimeout(() => {
        state.timer = undefined;
        state.frame = requestAnimationFrame(step);
      }, MIN_TICK_MS - 4);
    };
    if (current.pending) {
      if (state.frame === 0 && state.timer === undefined) {
        state.frame = requestAnimationFrame(step);
      }
    } else {
      setShown(current.shown);
    }
  }, [source, streaming]);

  useEffect(() => {
    const state = loop.current;
    return () => {
      cancelAnimationFrame(state.frame);
      clearTimeout(state.timer);
      state.frame = 0;
      state.timer = undefined;
    };
  }, []);

  if (!everStreamed.current) return source.length;
  return snapToWord(source, Math.min(shown, source.length));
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

/** The block that is being written. Words that arrived within the last fade are spans; older ones are plain text. */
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
  const context: RenderContext = {
    live: true,
    fadeFrom,
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  const node = renderBlock(block.token, block.key, context);
  seen.push({ at: instant ? Number.NEGATIVE_INFINITY : now, words: context.words.count });
  return node;
});

function BlockView({ block, instant }: BlockProps) {
  return block.live ? <LiveBlock block={block} instant={instant} /> : <DoneBlock block={block} />;
}

function ProseBlocks({ text, streaming = false, className }: ProseProps) {
  const source = useMemo(() => normalize(text), [text]);
  const shown = useReveal(source, streaming);
  const live = streaming || shown < source.length;
  const stream = useRef<BlockStream | null>(null);
  const firstPaint = useRef(true);
  const blocks = useMemo(() => {
    if (!live) {
      const open = stream.current;
      stream.current = null;
      return open === null ? parseBlocks(source) : open.finish(source);
    }
    stream.current ??= new BlockStream();
    return stream.current.update(shown < source.length ? source.slice(0, shown) : source);
  }, [source, shown, live]);
  const instant = firstPaint.current;
  useEffect(() => {
    firstPaint.current = false;
  }, []);

  return (
    <div className={cx('th-prose', className)} data-live={live ? '' : undefined}>
      {blocks.map((block) => (
        <BlockView key={block.key} block={block} instant={instant} />
      ))}
    </div>
  );
}

/**
 * The answer: plain, well-set text. Markdown is read block by block; finished
 * blocks render once; only the block that is being written re-renders, and
 * only its newest words carry a fade.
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
