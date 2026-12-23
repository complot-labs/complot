import { useEffect } from 'react';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';

/** What Windows' own shell is called while the answer is on its way. */
const FIRST = 'PowerShell';
const name = createStore(FIRST);
let asked = false;

/** The shell a plain terminal opens, as it calls itself: the person's choice, else the first here. */
export function useShellName(): string {
  useEffect(() => {
    if (asked) return;
    asked = true;
    host.call('terminal.shells').then(
      ({ shells, defaultId }) => {
        const shell = shells.find((one) => one.id === defaultId) ?? shells[0];
        if (shell === undefined) return;
        // Both of Windows' own are PowerShell to whoever opens one; any other by its label.
        const own = shell.kind === 'pwsh' || shell.kind === 'powershell';
        name.set(own ? FIRST : shell.label);
      },
      () => {
        asked = false;
      },
    );
  }, []);
  return useStore(name);
}
