/**
 * The document of the conversation layer over an agent's page: a native view
 * of its own that main stacks on the page (`src/main/browser/layer.ts`). It
 * reaches nothing of the app but the model main hands it and what the person
 * does in it (`src/preload/layer.ts`).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import './layer.css';
import { Layer } from './Layer';

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing');
createRoot(root).render(
  <StrictMode>
    <Layer />
  </StrictMode>,
);
