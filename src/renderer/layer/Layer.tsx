/**
 * The conversation over the agent's page, as its own document draws it: the
 * latest messages on a solid surface in a corner of the page, the agent's state
 * at their foot, and, folded, one pill with the state and what is unread. It
 * draws what main hands it and says what the person does; the place of the
 * view it is drawn in is main's (`layerPlace`).
 */
import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  type LayerAct,
  type LayerMessage,
  type LayerModel,
  type LayerWords,
  layerPlace,
  parseLayerModel,
} from '../../shared/layer';
import { Icon } from '../ui/Icon';

interface LayerBridge {
  onModel(listener: (model: unknown) => void): void;
  onAction(listener: (action: unknown) => void): void;
  act(act: LayerAct): void;
}

const bridge = (window as unknown as { complotLayer: LayerBridge }).complotLayer;

/** Within this of its end, the list follows new words as they come. */
const FOLLOW_PX = 24;
/** The lines a long message of the agent's shows folded. */
const FOLDED_LINES = 8;

/** How far the list runs past each of its edges: those edges fade, as the app's scrollers do. */
function edges(element: HTMLElement): void {
  const end = element.scrollHeight - element.scrollTop - element.clientHeight;
  element.style.setProperty('--ly-over-start', `${Math.max(0, element.scrollTop)}px`);
  element.style.setProperty('--ly-over-end', `${Math.max(0, end)}px`);
}

export function Layer() {
  const [model, setModel] = useState<LayerModel | null>(null);
  useEffect(() => {
    bridge.onModel((raw) => {
      const next = parseLayerModel(raw);
      if (next !== null) setModel(next);
    });
  }, []);

  // The window's appearance, as the window's own root has it: theme, accent, text size.
  const lookKey = model === null ? '' : JSON.stringify(model.look);
  useLayoutEffect(() => {
    if (lookKey === '') return;
    const look = JSON.parse(lookKey) as LayerModel['look'];
    const root = document.documentElement;
    for (const key of Object.keys(root.dataset)) {
      if (!(key in look.data)) delete root.dataset[key];
    }
    for (const [key, value] of Object.entries(look.data)) root.dataset[key] = value;
    root.style.cssText = look.style;
  }, [lookKey]);

  // Drawn once: main may show it.
  const shown = model !== null;
  useEffect(() => {
    if (shown) bridge.act({ type: 'ready' });
  }, [shown]);

  // The view's size: watched, it is the page's, and the panel takes its corner of it.
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const resize = (): void =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  // Main sizes the view from what is drawn: the pill's size, the surface's radius.
  const shape = useRef<HTMLElement | null>(null);
  const [pill, setPill] = useState<{ width: number; height: number } | null>(null);
  const folded = model?.folded ?? false;
  const panel = model?.panel ?? false;
  useLayoutEffect(() => {
    const element = shape.current;
    if (!panel || element === null) return;
    const report = (): void => {
      const radius = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--r-xl'),
      );
      bridge.act({
        type: 'size',
        width: element.offsetWidth,
        height: element.offsetHeight,
        radius: Number.isFinite(radius) ? radius : 0,
      });
      if (folded) setPill({ width: element.offsetWidth, height: element.offsetHeight });
    };
    report();
    if (!folded) return;
    // The pill's words change with the state: its view follows its size.
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [panel, folded]);

  if (model === null) return null;
  // Holding the page, the view is the panel's (or the pill's) own; watched, it is the page's.
  let box: CSSProperties | null = { inset: 0 };
  if (!model.panel) box = null;
  else if (model.watching) {
    const at = layerPlace(viewport, model.folded, model.side, model.folded ? pill : null);
    box =
      at === null
        ? null
        : {
            bottom: viewport.height - at.y - at.height,
            ...(model.side === 'end'
              ? { right: viewport.width - at.x - at.width }
              : { left: at.x }),
            ...(model.folded ? {} : { width: at.width, height: at.height }),
          };
  }
  return (
    <div
      className="ly-root"
      data-side={model.side}
      style={{ '--ly-color': `var(--agent-${model.color})` } as CSSProperties}
    >
      {box !== null && (
        <div className="ly-box" style={box}>
          {model.folded ? (
            <Pill model={model} shape={shape} />
          ) : (
            <Panel model={model} shape={shape} />
          )}
        </div>
      )}
      {model.watching && <Pointer working={model.state?.tone === 'busy'} />}
    </div>
  );
}

interface Act {
  readonly x: number;
  readonly y: number;
  readonly kind: string;
  /** The field acted on, for a press of keys: it is marked. */
  readonly field: { x: number; y: number; width: number; height: number } | null;
  /** Grows with every act: a new press ring for each. */
  readonly n: number;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * The agent's pointer, drawn where the person sees the page and nowhere in it: the page
 * never meets it, and what the agent reads of the page never holds it. It travels to where
 * the agent acts and marks the act, rests where it last acted, and fades while the agent rests.
 */
function Pointer({ working }: { readonly working: boolean }) {
  const [act, setAct] = useState<Act | null>(null);
  useEffect(() => {
    let n = 0;
    bridge.onAction((raw) => {
      const a = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const b = (typeof a.box === 'object' && a.box !== null ? a.box : null) as Record<
        string,
        unknown
      > | null;
      const field =
        b !== null &&
        num(b.x) !== null &&
        num(b.y) !== null &&
        num(b.width) !== null &&
        num(b.height) !== null
          ? {
              x: b.x as number,
              y: b.y as number,
              width: b.width as number,
              height: b.height as number,
            }
          : null;
      const kind = typeof a.kind === 'string' ? a.kind : 'move';
      setAct((before) => {
        const x = num(a.x) ?? (field === null ? null : field.x + Math.min(12, field.width / 2));
        const y = num(a.y) ?? (field === null ? null : field.y + field.height / 2);
        if (x === null || y === null) {
          return before === null || field === null ? before : { ...before, kind, field, n: ++n };
        }
        n += 1;
        return { x, y, kind, field, n };
      });
    });
  }, []);
  if (act === null) return null;
  const typing = act.kind === 'type' || act.kind === 'key';
  return (
    <div className="ly-pointer-layer" data-idle={working ? undefined : ''} aria-hidden="true">
      {typing && act.field !== null && (
        <span
          key={act.n}
          className="ly-field"
          style={{
            left: act.field.x,
            top: act.field.y,
            width: act.field.width,
            height: act.field.height,
          }}
        />
      )}
      <div className="ly-pointer" style={{ transform: `translate(${act.x}px, ${act.y}px)` }}>
        {(act.kind === 'click' || act.kind === 'drag') && <span key={act.n} className="ly-ring" />}
        <svg className="ly-arrow" viewBox="0 0 16 20" width="26" height="32" aria-hidden="true">
          <path d="M1 1 L1 16 L5 12.5 L7.8 18.8 L10.4 17.7 L7.7 11.6 L12.6 11.6 Z" />
        </svg>
      </div>
    </div>
  );
}

function State({ model }: { readonly model: LayerModel }) {
  const words = model.state?.words ?? model.name;
  return (
    <span className="ly-state" data-tone={model.state?.tone ?? 'neutral'} title={words}>
      <span className="ly-dot" aria-hidden="true" />
      <span className="ly-state-words">{words}</span>
    </span>
  );
}

function Pill({
  model,
  shape,
}: {
  readonly model: LayerModel;
  readonly shape: RefObject<HTMLElement | null>;
}) {
  const { words, unread } = model;
  return (
    <button
      ref={(element) => {
        shape.current = element;
      }}
      type="button"
      className="ly-pill"
      data-action="layer-open"
      title={words.unfold}
      onClick={() => bridge.act({ type: 'fold', folded: false })}
    >
      <State model={model} />
      {unread > 0 && (
        <span className="ly-count" title={words.unread}>
          {unread}
        </span>
      )}
      <Icon name="chevron-up" size={12} />
    </button>
  );
}

function Panel({
  model,
  shape,
}: {
  readonly model: LayerModel;
  readonly shape: RefObject<HTMLElement | null>;
}) {
  const { words } = model;
  const list = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  // It opens at the newest message.
  const atEnd = useRef(true);
  // New words come at the end: followed while the person reads there, left alone when they
  // scrolled back to read something earlier. The edges fade where there is more to scroll to.
  const follow = useCallback((): void => {
    const element = list.current;
    if (element === null) return;
    if (atEnd.current) element.scrollTop = element.scrollHeight;
    edges(element);
  }, []);
  useLayoutEffect(follow);
  useLayoutEffect(() => {
    const element = list.current;
    const content = items.current;
    if (element === null || content === null) return;
    // A message that grows, or gains its Show all, changes the height without a new model.
    const observer = new ResizeObserver(follow);
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, [follow]);
  const other = model.side === 'end' ? 'start' : 'end';
  const moveWords = other === 'start' ? words.toStart : words.toEnd;
  return (
    <section
      ref={(element) => {
        shape.current = element;
      }}
      className="ly-panel"
      aria-label={words.conversation}
    >
      <div
        ref={list}
        className="ly-list"
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_PX;
          edges(element);
        }}
      >
        <div ref={items} className="ly-items">
          {model.messages.map((message) => (
            <Message key={message.id} message={message} words={words} />
          ))}
        </div>
      </div>
      <footer className="ly-foot">
        <State model={model} />
        <button
          type="button"
          className="ly-icon"
          data-action="layer-side"
          title={moveWords}
          aria-label={moveWords}
          onClick={() => bridge.act({ type: 'side', side: other })}
        >
          <Icon name={other === 'start' ? 'arrow-left' : 'arrow-right'} size={14} />
        </button>
        <button
          type="button"
          className="ly-icon"
          data-action="layer-fold"
          title={words.fold}
          aria-label={words.fold}
          onClick={() => bridge.act({ type: 'fold', folded: true })}
        >
          <Icon name="chevron-down" size={14} />
        </button>
      </footer>
    </section>
  );
}

/**
 * One message. A long one of the agent's is folded to a few lines with the way
 * to read all of it; one that streamed in while the layer was open stays whole,
 * as the person was reading it.
 */
function Message({
  message,
  words,
}: {
  readonly message: LayerMessage;
  readonly words: LayerWords;
}) {
  const [open, setOpen] = useState(message.streaming);
  const [long, setLong] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  // Long: its words take more lines than a folded message shows, folded or not.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as its words grow
  useLayoutEffect(() => {
    const element = text.current;
    if (element === null || message.who !== 'agent') return;
    const line = Number.parseFloat(getComputedStyle(element).lineHeight);
    setLong(Number.isFinite(line) && element.scrollHeight > line * FOLDED_LINES + 1);
  }, [message.text, message.who]);
  return (
    <div className="ly-msg" data-who={message.who}>
      <p
        ref={text}
        className="ly-text"
        data-open={open ? '' : undefined}
        data-streaming={message.streaming ? '' : undefined}
        style={{ '--ly-lines': FOLDED_LINES } as CSSProperties}
      >
        {message.text}
      </p>
      {long && !(open && message.streaming) && (
        <button
          type="button"
          className="ly-more"
          data-action={open ? 'show-less' : 'show-all'}
          onClick={() => {
            setOpen((before) => !before);
            bridge.act({ type: 'back' });
          }}
        >
          {open ? words.showLess : words.showAll}
        </button>
      )}
    </div>
  );
}
