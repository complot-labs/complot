import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { registerEnvironment } from './features/environment';
import { registerShip } from './features/ship';
import { followStorage } from './features/storage/fault';
import { installErrorReporting } from './lib/errors';
import { connectHost } from './lib/host';
import { markLaunch } from './lib/launch';
import { initSettings } from './lib/settings';
import { initVisibility } from './lib/visibility';
import './styles/index.css';
import { prepareAppearance } from './styles/theme';

markLaunch('script');
installErrorReporting();
initVisibility();
const settingsLoaded = initSettings(3000);
// Before the port is asked for: main answers with why there is none, when that is so.
followStorage();
connectHost();
// Render with the stored settings so the first frame already has the right
// section, theme and language; fall back to defaults if the host is slow.
await settingsLoaded;
// The first frame the window shows is already in the stored theme and face.
await prepareAppearance();
markLaunch('theme');

// The git action of a thread, its Changes and Pull request tabs, and the palette command.
registerShip();
// The Environment's switch in a thread's header.
registerEnvironment();

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
