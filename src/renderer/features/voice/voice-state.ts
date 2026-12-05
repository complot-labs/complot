import { useEffect } from 'react';
import type { LocalModelId, VoiceState } from '../../../shared/voice';
import { host } from '../../lib/host';
import { getSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';
import { speech } from './speech';

/**
 * The voice catalog as the host sees it (install state, indicators for the
 * person's languages), loaded when a voice screen is on and kept current by
 * the host's events. Also measures this PC's speed for a model once it is
 * downloaded, or when the engine moved to another device.
 */

const store = createStore<VoiceState | null>(null);
let watchers = 0;
let installed = false;
let loading: Promise<void> | null = null;
const measured = new Set<string>();
let nextBench = 1;

export function refreshVoiceState(): Promise<void> {
  loading ??= host
    .call('voice.state')
    .then((state) => {
      store.set(state);
      measureStale(state);
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

function install(): void {
  if (installed) return;
  installed = true;
  host.on('voice.changed', () => {
    if (watchers > 0) void refreshVoiceState();
  });
  host.on('voice.progress', ({ modelId, install: next }) => {
    const state = store.get();
    if (state !== null) {
      store.set({
        ...state,
        local: state.local.map((model) =>
          model.id === modelId ? { ...model, install: next } : model,
        ),
      });
    }
    if (next.kind === 'installed') {
      void refreshVoiceState().then(() => measure(modelId));
    }
  });
  speech.on((event) => {
    if (event.type === 'bench' && event.error === 'busy') {
      // A take was on: measure on a later refresh.
      measured.delete(event.modelId);
      return;
    }
    if ((event.type === 'bench' || event.type === 'loaded') && watchers > 0) {
      void refreshVoiceState();
    }
  });
}

/** Runs the bundled clip through a model to learn this PC's speed. */
function measure(modelId: LocalModelId): void {
  if (measured.has(modelId)) return;
  measured.add(modelId);
  void speech
    .connect()
    .then(() =>
      speech.send({
        type: 'bench',
        id: `b${nextBench++}`,
        modelId,
        keepLoaded: getSetting('voice.keepLoaded'),
      }),
    )
    .catch(() => measured.delete(modelId));
}

/** Measures what the settings screen would otherwise show from the reference laptop. */
function measureStale(state: VoiceState): void {
  if (watchers === 0) return;
  const stale = state.local.find((model) => model.needsMeasure && model.selected);
  if (stale !== undefined) measure(stale.id);
}

/** The catalog while the calling component is mounted; `null` until it loads. */
export function useVoiceState(): VoiceState | null {
  useEffect(() => {
    install();
    watchers++;
    void refreshVoiceState();
    return () => {
      watchers--;
    };
  }, []);
  return useStore(store);
}
