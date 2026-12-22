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
  LAYER,
  type LayerAct,
  type LayerMessage,
  type LayerModel,
  type LayerWords,
  layerPlace,
  type PointerState,
  parseLayerModel,
  pointerAfter,
} from '../../shared/layer';
import { Icon } from '../ui/Icon';
import { AgentPointer, pointerColor, restIn, useJustActed } from './Pointer';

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
  // The height the open panel's words ask for: it is as tall as they are, up to what the page gives.
  const [tall, setTall] = useState<number | null>(null);
  const folded = model?.folded ?? false;
  const panel = model?.panel ?? false;
  useLayoutEffect(() => {
    const element = shape.current;
    if (!panel || element === null) return;
    const report = (): void => {
      const radius = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--r-xl'),
      );
      if (!folded && tall === null) return;
      bridge.act({
        type: 'size',
        width: element.offsetWidth,
        height: folded ? element.offsetHeight : Math.min(LAYER.maxHeight, tall ?? 0),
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
  }, [panel, folded, tall]);

  if (model === null) return null;
  // Holding the page, the view is the panel's (or the pill's) own; watched, it is the page's.
  let box: CSSProperties | null = { inset: 0 };
  if (!model.panel) box = null;
  else if (model.watching) {
    const at = layerPlace(viewport, model.folded, model.side, model.folded ? pill : null, tall);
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
    <div className="ly-root" data-side={model.side} style={pointerColor(model.color)}>
      {box !== null && (
        <div className="ly-box" style={box}>
          {model.folded ? (
            <Pill model={model} shape={shape} />
          ) : (
            <Panel
              model={model}
              shape={shape}
              onTall={setTall}
              most={
                model.watching
                  ? (layerPlace(viewport, false, model.side, null)?.height ?? null)
                  : null
              }
            />
          )}
        </div>
      )}
      {model.watching && (
        <Pointer works={model.pointer} name={model.name} color={model.color} viewport={viewport} />
      )}
    </div>
  );
}

/**
 * The agent's pointer over the page watched large. It is there from the moment the agent
 * works on the page, at rest until it acts; it goes to each act main forwards (`replay`: the
 * page's latest act, for a pointer that came late; `rest`: a page not acted on yet), and fades
 * only once the agent rests and has not acted for a few seconds.
 */
function Pointer({
  works,
  name,
  color,
  viewport,
}: {
  readonly works: boolean;
  readonly name: string;
  readonly color: string;
  readonly viewport: { readonly width: number; readonly height: number };
}) {
  const [state, setState] = useState<PointerState | null>(null);
  useEffect(() => {
    bridge.onAction((raw) => setState((before) => pointerAfter(before, raw)));
  }, []);
  const acted = useJustActed(state);
  return (
    <AgentPointer
      state={state}
      rest={restIn(viewport)}
      shown={works || acted}
      name={name}
      color={color}
    />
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
  onTall,
  most,
}: {
  readonly model: LayerModel;
  readonly shape: RefObject<HTMLElement | null>;
  /** The height at which everything in it shows, or as many whole messages as fit. */
  readonly onTall: (height: number) => void;
  /** The most the page gives it, where that is known. */
  readonly most: number | null;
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
    const measure = (): void => {
      const box = getComputedStyle(element);
      const foot = element.nextElementSibling;
      const around =
        Number.parseFloat(box.paddingTop) +
        Number.parseFloat(box.paddingBottom) +
        (foot instanceof HTMLElement ? foot.offsetHeight : 0) +
        // The panel's own edge, above and under.
        2;
      const natural = content.offsetHeight + around;
      let height = natural;
      if (most !== null && natural > most) {
        // Not all of it fits: it starts at the top of a message, never through the middle of one.
        const end = content.getBoundingClientRect().bottom;
        const first = [...content.children].find(
          (child) => end - child.getBoundingClientRect().top + around <= most,
        );
        height = first === undefined ? most : end - first.getBoundingClientRect().top + around;
      }
      onTall(height);
      follow();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, [follow, onTall, most]);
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
