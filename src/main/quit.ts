import { app, type BrowserWindow, dialog, type MessageBoxOptions } from 'electron';
import type { Logger } from '../node/log';
import type { HostSupervisor } from './host-supervisor';

export interface QuitFlowOptions {
  readonly supervisor: HostSupervisor;
  readonly log: Logger;
  readonly window: () => BrowserWindow | undefined;
  readonly labels: () => {
    readonly title: string;
    readonly busy: (count: number) => string;
    readonly detail: string;
    readonly confirm: string;
    readonly cancel: string;
  };
  /**
   * Asks in the window's own dialog, with the count of what is working. `undefined`: it
   * could not, and the system's box asks instead.
   */
  readonly ask?: (count: number) => Promise<boolean | undefined>;
}

export interface QuitFlow {
  /**
   * Quit from the tray: asks first when the host reports work in progress. `inWindow`: the
   * person asked for it (the tray's row), so the question is the app's own dialog; any other
   * `app.quit()` is asked about with the system's box.
   */
  request(from?: { readonly inWindow?: boolean }): Promise<void>;
  /**
   * Quit without asking (the OS is ending the session, an update restarts the app); `then` runs
   * once the host has stopped, before the app exits.
   */
  force(then?: () => Promise<void>): Promise<void>;
  readonly quitting: boolean;
}

/**
 * The only way the app ends. Closing the window never quits; Quit asks for
 * confirmation while the host's busy count is above zero, then stops the host
 * cleanly before the app exits. Any other `app.quit()` goes through here too.
 */
export function createQuitFlow(options: QuitFlowOptions): QuitFlow {
  let phase: 'running' | 'asking' | 'quitting' = 'running';

  const busyCount = async (): Promise<number> => {
    // A host that cannot open its database runs nothing, and would never answer.
    if (options.supervisor.faulty) return 0;
    try {
      const { count } = await options.supervisor.client.call('system.busy', undefined, {
        timeoutMs: 1500,
      });
      return count;
    } catch (error) {
      // An unreachable host has nothing running that a prompt could protect.
      options.log.warn('busy count unavailable at quit', { error });
      return 0;
    }
  };

  const finish = async (then?: () => Promise<void>): Promise<void> => {
    phase = 'quitting';
    // The app is gone for the person at once; the stopping happens behind it.
    options.window()?.hide();
    const started = performance.now();
    await options.supervisor.stop();
    options.log.info('host stopped for quit', { ms: Math.round(performance.now() - started) });
    try {
      await then?.();
    } catch (error) {
      options.log.error('the last step before quitting failed', { error });
    }
    app.quit();
  };

  const box = async (count: number): Promise<boolean> => {
    const labels = options.labels();
    const box: MessageBoxOptions = {
      type: 'warning',
      title: labels.title,
      message: labels.busy(count),
      detail: labels.detail,
      buttons: [labels.confirm, labels.cancel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const parent = options.window();
    const { response } =
      parent?.isVisible() === true
        ? await dialog.showMessageBox(parent, box)
        : await dialog.showMessageBox(box);
    return response === 0;
  };

  const request = async (from?: { readonly inWindow?: boolean }): Promise<void> => {
    if (phase !== 'running') return;
    phase = 'asking';
    const count = await busyCount();
    if (count > 0) {
      const asked = from?.inWindow === true ? await options.ask?.(count) : undefined;
      if (!(asked ?? (await box(count)))) {
        phase = 'running';
        options.log.info('quit cancelled', { busy: count });
        return;
      }
    }
    options.log.info('quitting', { busy: count });
    await finish();
  };

  app.on('before-quit', (event) => {
    if (phase === 'quitting') return;
    event.preventDefault();
    void request();
  });

  return {
    request,
    force: async (then) => {
      if (phase === 'quitting') return;
      await finish(then);
    },
    get quitting() {
      return phase === 'quitting';
    },
  };
}
