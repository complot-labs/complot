/**
 * The preload of the conversation layer over an agent's page
 * (`src/main/browser/layer.ts`): the model main hands it, and what the person
 * does in it. Nothing else of the app is reachable from its document.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { LAYER_IPC } from '../shared/layer';

let last: unknown = null;
let listener: ((model: unknown) => void) | null = null;
let acting: ((action: unknown) => void) | null = null;

// Heard from the start: a model that comes before the document listens is kept for it.
ipcRenderer.on(LAYER_IPC.model, (_event, model: unknown) => {
  last = model;
  listener?.(model);
});

// What the agent does on the page: the pointer follows it (none is kept for later).
ipcRenderer.on(LAYER_IPC.action, (_event, action: unknown) => acting?.(action));

contextBridge.exposeInMainWorld('complotLayer', {
  onAction(next: (action: unknown) => void): void {
    acting = next;
  },
  onModel(next: (model: unknown) => void): void {
    listener = next;
    if (last !== null) next(last);
  },
  act(act: unknown): void {
    ipcRenderer.send(LAYER_IPC.act, act);
  },
});
