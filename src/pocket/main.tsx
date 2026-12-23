import { CSPProvider } from '@base-ui/react/csp-provider';
import { createRoot } from 'react-dom/client';
import { initVisibility } from '../renderer/lib/visibility';
import { prepareAppearance } from '../renderer/styles/theme';
import './styles/index.css';
import { App } from './App';
import { followComputer } from './data';
import { followHistory } from './nav';
import { stayFresh } from './road/fresh';
import { followInstall, keepPage, letGoOfAll } from './road/home';
import { followLook } from './road/look';
import { road } from './road/road';
import { followWatch } from './road/watch';
import { followViewport } from './viewport';

initVisibility();
followViewport();
followHistory();
followInstall();
followLook();
followWatch();
followComputer();
stayFresh();
// Taken off the computer's list: nothing of the computer stays here from that moment on.
road.onStatus((status) => {
  if (status === 'removed') void letGoOfAll();
});

void prepareAppearance(400).then(() => {
  const root = document.getElementById('root');
  if (root === null) throw new Error('#root is missing');
  createRoot(root).render(
    // Nothing of the kit writes a style element: the page's policy takes its own files alone.
    <CSPProvider disableStyleElements>
      <App />
    </CSPProvider>,
  );
  keepPage();
});
