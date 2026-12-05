import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installErrorReporting } from './lib/errors';
import { connectHost } from './lib/host';
import { initSettings } from './lib/settings';
import { initVisibility } from './lib/visibility';
import './styles/index.css';
import { prepareAppearance } from './styles/theme';

installErrorReporting();
initVisibility();
const settingsLoaded = initSettings(3000);
connectHost();
// Render with the stored settings so the first frame already has the right
// section, theme and language; fall back to defaults if the host is slow.
await settingsLoaded;
// The first frame the window shows is already in the stored theme and face.
await prepareAppearance();

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
