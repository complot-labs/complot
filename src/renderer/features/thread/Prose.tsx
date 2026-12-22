import { memo, type RefObject, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { mediaKindOf, nameOf } from '../../../shared/media';
import { putAway } from '../../lib/on-screen';
import { every, motionReduced } from '../../lib/pacer';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { ThreadContext, type ThreadContextValue, useThread } from './context';
import { type Block, BlockStream, normalize, parseBlocks } from './markdown/blocks';
import type { FileRef } from './markdown/paths';
import { type RenderContext, renderBlock } from './markdown/render';
import { useOpenInViewer } from './media/viewer-context';
import { RevealBuffer, snapToWord, TextPictures, WordAges } from './reveal';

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

/** Text does not flow here: nobody sees it (a section put away), or motion is reduced. */
const still = (root: HTMLElement | null): boolean =>
  motionReduced() || (root !== null && putAway(root));

interface Reveal {
  /** Characters on screen, whole words of them (`snapToWord`). */
  readonly shown: number;
  /** The picture's number: the block being written is drawn again with each one. */
  readonly picture: number;
  /** The newest words are still coming in. */
  readonly coming: boolean;
}

/**
 * How much of `source` is on screen. Text that was there when the component
 * mounted shows at once; what arrives later flows in through the reveal buffer,
 * stepped on the window's one pace while something is waiting or the newest
 * words are still coming in. A beat draws only when there is something new to
 * see (`TextPictures`), and the working sign's pictures fall on the same
 * beats. Nothing steps while the window is hidden: the first beat after
 * catches up. In a section put away, and with motion reduced, nothing flows:
 * what comes is there at once, and what waited too.
 */
function useReveal(
  source: string,
  streaming: boolean,
  root: RefObject<HTMLElement | null>,
): Reveal {
  const everStreamed = useRef(streaming);
  if (streaming) everStreamed.current = true;
  const buffer = useRef<RevealBuffer | null>(null);
  const [view, setView] = useState<Reveal>({ shown: source.length, picture: 0, coming: false });
  const loop = useRef({
    stop: undefined as (() => void) | undefined,
    source,
    pictures: null as TextPictures | null,
  });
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
    state.pictures ??= new TextPictures(source.length, MOTION.wordInk);
    const step = (): void => {
      const target = buffer.current;
      if (target === null || state.pictures === null) return;
      const text = state.source;
      const at = performance.now();
      if (still(root.current)) target.showAll();
      const shown = snapToWord(text, Math.min(target.tick(at), text.length));
      const { draw, settled } = state.pictures.at(at, shown);
      const coming = target.pending || !settled;
      // Drawn now, in the pace's own task, so it shares its picture with every loop due with it.
      if (draw || !coming) {
        flushSync(() =>
          setView((before) =>
            draw || before.coming ? { shown, picture: before.picture + 1, coming } : before,
          ),
        );
      }
      // Nothing waits and the newest words are in: the loop rests until more text comes.
      if (!coming) {
        state.stop?.();
        state.stop = undefined;
      }
    };
    if (current.pending && still(root.current)) {
      current.showAll();
      state.stop?.();
      state.stop = undefined;
    }
    if (current.pending) {
      // Text, not decoration: it keeps coming in the background.
      state.stop ??= every(MOTION.textBeat, step, { motion: false });
    } else if (state.stop === undefined) {
      const shown = snapToWord(source, current.shown);
      setView((before) =>
        before.shown === shown && !before.coming ? before : { ...before, shown, coming: false },
      );
    }
  }, [source, streaming, root]);

  useEffect(() => {
    const state = loop.current;
    return () => {
      state.stop?.();
      state.stop = undefined;
    };
  }, []);

  if (!everStreamed.current) return { shown: source.length, picture: 0, coming: false };
  return view.shown <= source.length ? view : { ...view, shown: source.length };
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
  /** The first paint of a text that was already there, or a section put away: nothing comes in. */
  readonly instant: boolean;
  /** The picture's number, for the block being written; nothing for a finished one. */
  readonly picture: number;
}

const PLAIN: readonly number[] = [];

/** A finished block. It renders once and never again. */
const DoneBlock = memo(function DoneBlock({ block }: { readonly block: Block }) {
  const { actions } = useThread();
  const onViewMedia = useViewMedia();
  const context: RenderContext = {
    live: false,
    inks: PLAIN,
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  return renderBlock(block.token, block.key, context);
});

/**
 * A block that is being written: drawn again whenever more of it shows, its newest words in the
 * ink of their age (`WordAges`), the older ones as plain text. Finished, it stays the same block
 * on the page, and its last words settle on their own: at most two more drawings.
 */
const LiveBlock = memo(function LiveBlock({ block, instant }: BlockProps) {
  const { actions } = useThread();
  const onViewMedia = useViewMedia();
  const ages = useRef<WordAges | null>(null);
  ages.current ??= new WordAges(MOTION.wordInk);
  const [, settle] = useReducer((drawings: number) => drawings + 1, 0);
  const now = performance.now();
  const live = block.live || (!instant && !ages.current.settled(now));
  const context: RenderContext = {
    live,
    inks: live && !instant ? ages.current.inks(now) : PLAIN,
    words: { count: 0 },
    onOpenLink: actions.onOpenLink,
    onOpenFile: actions.onOpenFile,
    onViewMedia,
  };
  const node = renderBlock(block.token, block.key, context);
  if (live) ages.current.note(instant ? Number.NEGATIVE_INFINITY : now, context.words.count);
  useEffect(() => {
    if (block.live || !live) return;
    const timer = setTimeout(settle, MOTION.wordInk);
    return () => clearTimeout(timer);
  });
  return node;
});

/** A block keeps its elements from its first word on: finishing never draws it anew. */
function BlockView({ block, instant, picture }: BlockProps) {
  const written = useRef(block.live);
  if (block.live) written.current = true;
  return written.current ? (
    <LiveBlock block={block} instant={instant} picture={picture} />
  ) : (
    <DoneBlock block={block} />
  );
}

function ProseBlocks({ text, streaming = false, className }: ProseProps) {
  const source = useMemo(() => normalize(text), [text]);
  const root = useRef<HTMLDivElement>(null);
  const { shown, picture, coming } = useReveal(source, streaming, root);
  const live = streaming || coming || shown < source.length;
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
  // Nor does anything come in where nothing flows.
  const instant = firstPaint.current || (live && still(root.current));
  useEffect(() => {
    firstPaint.current = false;
  }, []);

  return (
    <div ref={root} className={cx('th-prose', className)} data-live={live ? '' : undefined}>
      {blocks.map((block) => (
        <BlockView
          key={block.key}
          block={block}
          instant={block.live && instant}
          picture={block.live ? picture : 0}
        />
      ))}
    </div>
  );
}

/**
 * The answer: plain, well-set text. Markdown is read block by block; finished
 * blocks render once; only the block that is being written re-renders, and
 * only its newest words stand in a lighter ink.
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
