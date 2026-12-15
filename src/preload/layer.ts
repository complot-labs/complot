/**
 * The preload of the conversation layer over an agent's page
 * (`src/main/browser/layer.ts`): the model main hands it, and what the person
 * does in it. Nothing else of the app is reachable from its document.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { LAYER_IPC } from '../shared/layer';

let last: unknown = null;
let listener: ((model: unknown) => void) | null = null;

// Heard from the start: a model that comes before the document listens is kept for it.
ipcRenderer.on(LAYER_IPC.model, (_event, model: unknown) => {
  last = model;
  listener?.(model);
});

contextBridge.exposeInMainWorld('complotLayer', {
  onModel(next: (model: unknown) => void): void {
    listener = next;
    if (last !== null) next(last);
  },
  act(act: unknown): void {
    ipcRenderer.send(LAYER_IPC.act, act);
  },
});
