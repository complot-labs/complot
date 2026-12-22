import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { CopyButton } from '../../ui/CopyButton';
import { IconButton } from '../../ui/IconButton';
import { type HighlightLines, highlight, highlighted, languageOf } from './highlight';
import { languageLabel } from './highlight/names';
import { threadStrings } from './strings';

export interface CodeBlockProps {
  readonly code: string;
  /** The fence's info string; its first word is the language. */
  readonly info?: string;
  /** The block is still being written: it stays plain, and is highlighted once when it closes. */
  readonly open?: boolean;
}

/** A block longer than this is clipped… */
const LONG = 30;
/** …to this many lines, until the person asks for all of it. */
const CLIP = 24;
/** Lines per chunk of an open block: only the last chunk changes while code streams. */
const CHUNK = 40;
/** A block that flies past while the page scrolls never asks for highlighting; one at rest asks at once. */
const HIGHLIGHT_DELAY = 120;
let scrolledAt = Number.NEGATIVE_INFINITY;
if (typeof document !== 'undefined') {
  const note = (): void => {
    scrolledAt = performance.now();
  };
  document.addEventListener('scroll', note, { capture: true, passive: true });
}

const PlainChunk = memo(function PlainChunk({ text }: { readonly text: string }) {
  return text;
});

function plain(lines: readonly string[]) {
  const chunks: string[] = [];
  for (let at = 0; at < lines.length; at += CHUNK) {
    const end = Math.min(lines.length, at + CHUNK);
    chunks.push(lines.slice(at, end).join('\n') + (end < lines.length ? '\n' : ''));
  }
  // biome-ignore lint/suspicious/noArrayIndexKey: chunks only ever grow at the end
  return chunks.map((text, index) => <PlainChunk key={index} text={text} />);
}

function colored(lines: HighlightLines, limit: number) {
  const count = Math.min(lines.length, limit);
  const out = [];
  for (let at = 0; at < count; at++) {
    const line = lines[at] ?? [];
    out.push(
      <span key={at}>
        {line.map(([text, scope], index) =>
          scope === '' ? (
            text
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: tokens of a finished line do not move
            <span key={index} className={`syn-${scope}`}>
              {text}
            </span>
          ),
        )}
        {at < count - 1 ? '\n' : ''}
      </span>,
    );
  }
  return out;
}

/**
 * Code in an answer: the first fill, a quiet language label, wrap and copy on
 * hover. A long block shows its head and says how many lines it has.
 */
export const CodeBlock = memo(function CodeBlock({ code, info, open = false }: CodeBlockProps) {
  const s = useStrings(threadStrings);
  const language = languageOf(info);
  const named = languageLabel(language);
  const [wrap, setWrap] = useState(false);
  // Where it starts wrapped, that is how it is here and says nothing at rest.
  const [starts, setStarts] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // In a bubble there is no room to scroll sideways and a long line was cut at the bubble's
  // edge: there, code starts wrapped. The toggle still turns it off.
  const block = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bubble = block.current?.closest('.ab-bubble, .th-user-bubble') ?? null;
    // An answer that reads as a page has the column (`data-long`): its code scrolls, as in Code.
    if (bubble === null || bubble.closest('[data-long]') !== null) return;
    setWrap(true);
    setStarts(true);
  }, []);
  const [lines, setLines] = useState<HighlightLines | null>(() =>
    open ? null : (highlighted(language, code) ?? null),
  );

  useEffect(() => {
    if (open) return;
    const known = highlighted(language, code);
    if (known !== undefined) {
      setLines(known);
      return;
    }
    let live = true;
    const ask = (): void => {
      void highlight(language, code).then((result) => {
        if (live) setLines(result);
      });
    };
    const scrolling = performance.now() - scrolledAt < HIGHLIGHT_DELAY;
    const timer = scrolling ? setTimeout(ask, HIGHLIGHT_DELAY) : undefined;
    if (!scrolling) ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, language, code]);

  const source = useMemo(() => code.split('\n'), [code]);
  const long = source.length > LONG;
  const clipped = long && !expanded;
  const limit = clipped ? CLIP + 1 : source.length;
  const tokens = open ? null : lines;

  return (
    <div className="th-code" ref={block}>
      <div className="th-code-head" data-bare={named === '' ? '' : undefined}>
        {/* A name a person reads, or nothing: never the fence's id. */}
        <span>{named}</span>
        <span className="th-code-tools">
          <IconButton
            label={s.wrapLines}
            icon="wrap-text"
            size={24}
            pressed={wrap}
            data-changed={wrap !== starts ? '' : undefined}
            tooltipSide="top"
            onClick={() => setWrap((value) => !value)}
          />
          <CopyButton text={code} label={s.copyCode} size={24} tooltipSide="top" />
        </span>
      </div>
      <pre
        className="th-code-body"
        data-wrap={wrap ? '' : undefined}
        data-clipped={clipped ? '' : undefined}
      >
        <code>
          {tokens !== null && tokens.length === source.length
            ? colored(tokens, limit)
            : plain(clipped ? source.slice(0, limit) : source)}
        </code>
      </pre>
      {long && (
        <button
          type="button"
          className="th-code-more"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? s.showLess : s.showAllLines(source.length)}
        </button>
      )}
    </div>
  );
});
