import { describe, expect, it } from 'vitest';
import {
  catchUpAct,
  FRESH_ACT_MS,
  LAYER,
  type LayerModel,
  layerPlace,
  onScreen,
  parseLayerAct,
  parseLayerModel,
  pointerAfter,
} from './layer';

const model: LayerModel = {
  watching: true,
  pointer: true,
  panel: true,
  folded: false,
  side: 'end',
  name: 'Scout',
  color: 'blue',
  state: { tone: 'busy', words: 'Working' },
  unread: 0,
  messages: [
    { id: 'u1', who: 'person', text: 'Find it', streaming: false },
    { id: 't2', who: 'agent', text: 'On it', streaming: true },
  ],
  words: {
    fold: 'Fold',
    unfold: 'Open',
    toStart: 'Move left',
    toEnd: 'Move right',
    showAll: 'Show all',
    showLess: 'Show less',
    unread: 'Unread',
    conversation: 'Conversation',
  },
  look: { data: { theme: 'dark', accent: 'blue' }, style: '--text-scale: 1' },
};

describe('parseLayerModel', () => {
  it('takes a whole model as it is', () => {
    expect(parseLayerModel(model)).toEqual(model);
  });

  it('refuses what the layer cannot draw', () => {
    expect(parseLayerModel({ ...model, side: 'top' })).toBeNull();
    expect(parseLayerModel({ ...model, color: 'url(x)' })).toBeNull();
    expect(parseLayerModel({ ...model, state: { tone: 'loud', words: 'x' } })).toBeNull();
    expect(
      parseLayerModel({ ...model, messages: [{ id: 'x', who: 'system', text: '' }] }),
    ).toBeNull();
    expect(parseLayerModel({ ...model, words: { ...model.words, fold: 3 } })).toBeNull();
    expect(parseLayerModel(null)).toBeNull();
  });

  it('takes of the look only what is plain', () => {
    const odd = { data: { 'on-click': 'x', theme: 'light' }, style: 'x'.repeat(5000) };
    expect(parseLayerModel({ ...model, look: odd })?.look).toEqual({
      data: { theme: 'light' },
      style: '',
    });
  });
});

describe('parseLayerAct', () => {
  it('takes what the person does in the layer', () => {
    expect(parseLayerAct({ type: 'fold', folded: true })).toEqual({ type: 'fold', folded: true });
    expect(parseLayerAct({ type: 'side', side: 'start' })).toEqual({ type: 'side', side: 'start' });
    expect(parseLayerAct({ type: 'size', width: 160, height: 36, radius: 14 })).toEqual({
      type: 'size',
      width: 160,
      height: 36,
      radius: 14,
    });
  });

  it('refuses anything else', () => {
    expect(parseLayerAct({ type: 'fold', folded: 'yes' })).toBeNull();
    expect(parseLayerAct({ type: 'size', width: -1, height: 36, radius: 0 })).toBeNull();
    expect(parseLayerAct({ type: 'navigate', url: 'https://example.com' })).toBeNull();
  });
});

describe('layerPlace', () => {
  const page = { width: 1200, height: 800 };

  it('opens as a column in the page’s lower corner, the page keeping its size', () => {
    const at = layerPlace(page, false, 'end', null);
    expect(at).toEqual({
      x: 1200 - LAYER.margin - LAYER.scrollbar - LAYER.width,
      y: 800 - LAYER.margin - 360,
      width: LAYER.width,
      height: 360,
    });
    expect(layerPlace(page, false, 'start', null)?.x).toBe(LAYER.margin);
  });

  it('keeps its height between its least and its most', () => {
    expect(layerPlace({ width: 1200, height: 300 }, false, 'end', null)?.height).toBe(
      LAYER.minHeight,
    );
    expect(layerPlace({ width: 1200, height: 2000 }, false, 'end', null)?.height).toBe(
      LAYER.maxHeight,
    );
  });

  it('is as tall as its words, up to the height the page gives it', () => {
    expect(layerPlace(page, false, 'end', null, 141.2)).toMatchObject({
      y: 800 - LAYER.margin - 142,
      height: 142,
    });
    expect(layerPlace(page, false, 'end', null, 900)?.height).toBe(360);
    expect(layerPlace(page, false, 'end', null, 10)?.height).toBe(LAYER.leastOpen);
  });

  it('folds to its pill, at the size its document drew it', () => {
    const at = layerPlace(page, true, 'end', { width: 150.4, height: 36 });
    expect(at).toEqual({
      x: 1200 - LAYER.margin - LAYER.scrollbar - 151,
      y: 800 - LAYER.margin - 36,
      width: 151,
      height: 36,
    });
  });

  it('is not drawn where the page has no room for it', () => {
    expect(layerPlace({ width: 200, height: 800 }, false, 'end', null)).toBeNull();
    expect(layerPlace({ width: 1200, height: 100 }, false, 'end', null)).toBeNull();
  });
});

describe('the pointer', () => {
  const click = { kind: 'click', x: 120, y: 80, box: null, label: 'Click' };

  it('is not taken without the flag that says the agent works on the page', () => {
    const { pointer: _, ...without } = model;
    expect(parseLayerModel(without)).toBeNull();
  });

  it('stays at rest through acts without a point, and goes to the first act with one', () => {
    const opened = pointerAfter(null, { kind: 'navigate', x: null, y: null, box: null });
    expect(opened).toMatchObject({ x: null, y: null, kind: 'navigate', quiet: false });
    const read = pointerAfter(opened, { kind: 'read', x: null, y: null, box: null });
    expect(read).toMatchObject({ x: null, y: null, kind: 'read', n: 2 });
    expect(pointerAfter(read, click)).toMatchObject({ x: 120, y: 80, kind: 'click', n: 3 });
  });

  it('keeps its place on a read after an act, and goes to a field acted on without a point', () => {
    const at = pointerAfter(null, click);
    expect(pointerAfter(at, { kind: 'read', x: null, y: null, box: null })).toMatchObject({
      x: 120,
      y: 80,
      kind: 'read',
    });
    const field = { x: 40, y: 200, width: 300, height: 32 };
    expect(pointerAfter(at, { kind: 'type', x: null, y: null, box: field })).toMatchObject({
      x: 52,
      y: 216,
      field,
    });
  });

  it('goes back to rest on a new page, and places a replayed act without its mark', () => {
    const at = pointerAfter(null, click);
    expect(pointerAfter(at, { kind: 'rest', replay: true })).toMatchObject({
      x: null,
      y: null,
      quiet: true,
    });
    expect(pointerAfter(null, { ...click, replay: true })).toMatchObject({ x: 120, quiet: true });
  });

  it('refuses what is not a point on a page', () => {
    const at = pointerAfter(null, click);
    expect(pointerAfter(at, { kind: 'click', x: Number.NaN, y: 1e9, box: null })).toMatchObject({
      x: 120,
      y: 80,
    });
    expect(pointerAfter(at, { kind: 'paint', x: 1, y: 2, box: null })?.kind).toBe('move');
    expect(pointerAfter(at, 'click')).toBe(at);
  });

  it('lands where the page is drawn at any zoom', () => {
    const box = { x: 10, y: 20, width: 100, height: 30 };
    const zoomed = onScreen({ kind: 'type', x: 50, y: 40, box, label: 'Type' }, 1.5);
    expect(zoomed).toMatchObject({ x: 75, y: 60, box: { x: 15, y: 30, width: 150, height: 45 } });
    const plain = { kind: 'read' as const, x: null, y: null, box: null, label: 'Read' };
    expect(onScreen(plain, 1.25)).toEqual(plain);
  });
});

describe('a pointer that comes to its page after the act', () => {
  const click = { kind: 'click', x: 120, y: 80, box: null, label: 'Click' } as const;

  it('shows an act that has just happened as it happens: its mark, and the pointer kept in view', () => {
    const late = catchUpAct({ action: click, at: 1000 }, 1000 + 300);
    expect(late.replay).toBeUndefined();
    const state = pointerAfter(null, late);
    expect(state).toMatchObject({ kind: 'click', x: 120, y: 80, quiet: false });
  });

  it('places an older act quietly, and rests where nothing was done', () => {
    expect(catchUpAct({ action: click, at: 1000 }, 1000 + FRESH_ACT_MS)).toMatchObject({
      kind: 'click',
      replay: true,
    });
    expect(pointerAfter(null, catchUpAct({ action: click, at: 0 }, 60_000))?.quiet).toBe(true);
    expect(catchUpAct(null, 5)).toEqual({
      kind: 'rest',
      x: null,
      y: null,
      box: null,
      replay: true,
    });
  });
});
