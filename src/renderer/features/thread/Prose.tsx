import { memo, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { mediaKindOf, nameOf } from '../../../shared/media';
import { eachFrame } from '../../lib/frames';
import { putAway } from '../../lib/on-screen';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { ThreadContext, type ThreadContextValue, useThread } from './context';
import { type Block, BlockStream, normalize, parseBlocks } from './markdown/blocks';
import type { FileRef } from './markdown/paths';
import { type RenderContext, renderBlock } from './markdown/render';
import { useOpenInViewer } from './media/viewer-context';
import { RevealBuffer, snapToWord, WordAges } from './reveal';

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
 * stepped in every frame of the display while something is waiting, so the text
 * grows in the pictures the display shows anyway. A frame draws only when it
 * shows a word more than the one before; the fade of the newest words is the
 * style sheet's. Nothing steps while the window is hidden: the first frame after
 * catches up. In a section put away nothing flows: what comes is there at once.
 */
function useReveal(
  source: string,
  streaming: boolean,
  root: RefObject<HTMLElement | null>,
): number {
  const everStreamed = useRef(streaming);
  if (streaming) everStreamed.current = true;
  const buffer = useRef<RevealBuffer | null>(null);
  // Whole words on screen (`snapToWord`), counted in characters.
  const [shown, setShown] = useState(source.length);
  const loop = useRef({ stop: undefined as (() => void) | undefined, source });
  loop.current.source = source;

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
      const text = state.source;
      const next = snapToWord(text, Math.min(target.tick(performance.now()), text.length));
      // Drawn now, in the frame's own task: the words are in the picture this frame makes.
      flushSync(() => setShown(next));
      // Nothing waits: the loop rests until more text comes.
      if (!target.pending) {
        state.stop?.();
        state.stop = undefined;
      }
    };
    if (current.pending && root.current !== null && putAway(root.current)) {
      current.showAll();
      state.stop?.();
      state.stop = undefined;
    }
    if (current.pending) {
      // Text, not decoration: it keeps coming under reduced motion.
      state.stop ??= eachFrame(step);
    } else {
      setShown(snapToWord(source, current.shown));
    }
  }, [source, streaming, root]);

  useEffect(() => {
    const state = loop.current;
    return () => {
      state.stop?.();
      state.stop = undefined;
    };
  }, []);

  if (!everStreamed.current) return source.length;
  return Math.min(shown, source.length);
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
  /** The first paint of a text that was already there, or a section put away: nothing fades in. */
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

/**
 * The block that is being written: drawn again whenever more of it shows. Words that came
 * within the last fade are spans the style sheet fades in (`.th-word`); older ones are plain text.
 */
const LiveBlock = memo(function LiveBlock({ block, instant }: BlockProps) {
  const { actions } = useThread();
  const onViewMedia = useViewMedia();
  const ages = useRef<WordAges | null>(null);
  ages.current ??= new WordAges(MOTION.wordFade);
  const now = performance.now();
  const context: RenderContext = {
    live: true,
    fadeFrom: instant ? Number.POSITIVE_INFINITY : ages.current.fadeFrom(now),
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  const node = renderBlock(block.token, block.key, context);
  ages.current.note(instant ? Number.NEGATIVE_INFINITY : now, context.words.count);
  return node;
});

function BlockView({ block, instant }: BlockProps) {
  return block.live ? <LiveBlock block={block} instant={instant} /> : <DoneBlock block={block} />;
}

function ProseBlocks({ text, streaming = false, className }: ProseProps) {
  const source = useMemo(() => normalize(text), [text]);
  const root = useRef<HTMLDivElement>(null);
  const shown = useReveal(source, streaming, root);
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
  // Nor does anything fade in behind the other section: the browser never ends an animation it
  // does not draw, and gives the window a frame for it at the display's rate.
  const instant = firstPaint.current || (root.current !== null && putAway(root.current));
  useEffect(() => {
    firstPaint.current = false;
  }, []);

  return (
    <div ref={root} className={cx('th-prose', className)} data-live={live ? '' : undefined}>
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
