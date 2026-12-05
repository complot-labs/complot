/**
 * The welcome screen's two needs from the host: the system's folder dialog
 * (asked of main), and a look for repositories in the usual folders, only when
 * the person asks for it. Adding the chosen folder is `projects.add`.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { RpcError } from '../../shared/rpc/errors';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { scanRepositories, USUAL_FOLDERS } from './scan';

/** Where to look: the usual folders of the home folder, or the test's own (never in a packaged build). */
function roots(): string[] {
  const test = process.env.COMPLOT_TEST_SCAN_ROOTS;
  if (test !== undefined) return test.split(';').filter((root) => root !== '');
  const home = homedir();
  return USUAL_FOLDERS.map((folder) => join(home, folder));
}

export default defineDomain('onboarding', {
  setup() {
    return {
      pickFolder: async () => {
        const bridge = parentPortBridge();
        if (bridge?.pickFolder === undefined) {
          throw new RpcError('onboarding.no_dialog', 'The folder dialog is not available here');
        }
        return bridge.pickFolder();
      },
      scan: () => scanRepositories(roots()),
      openTerminal: async () => {
        const bridge = parentPortBridge();
        if (bridge?.terminal === undefined) {
          throw new RpcError('onboarding.no_terminal', 'A terminal cannot be opened here');
        }
        await bridge.terminal(homedir());
      },
    };
  },
});
