import { describe, expect, it } from 'vitest';
import { LAYER, type LayerModel, layerPlace, parseLayerAct, parseLayerModel } from './layer';

const model: LayerModel = {
  watching: true,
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
