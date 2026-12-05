import { useEffect, useState } from 'react';
import { getPanelHost, registerPanelHost, type ThreadContext } from '../workbench';

/**
 * A stand-in for the side panel's body, for checking that the thread screen
 * mounts whatever is registered and hands it the thread on screen. It is
 * registered from this development page only: the shipped section registers
 * nothing, and without a host the panel and its toggle do not exist.
 */
function StandInPanel({ context }: { readonly context: ThreadContext }) {
  return (
    <dl className="flex flex-col gap-8 p-16 text-ui" data-dev-panel="">
      <div>
        <dt className="text-ink-3">Thread</dt>
        <dd data-dev-panel-thread="">{context.threadId}</dd>
      </div>
      <div>
        <dt className="text-ink-3">Folder</dt>
        <dd data-dev-panel-folder="">{context.cwd ?? 'not ready'}</dd>
      </div>
      <div>
        <dt className="text-ink-3">Repository</dt>
        <dd data-dev-panel-repository="">{context.repository ? 'yes' : 'no'}</dd>
      </div>
    </dl>
  );
}

let undo: (() => void) | null = null;

/** `#/dev/code/panel`: registers the stand-in for this window until it is taken back or reloaded. */
export function PanelHostDev() {
  const [registered, setRegistered] = useState(() => getPanelHost() === StandInPanel);
  useEffect(() => {
    if (getPanelHost() === null) {
      undo = registerPanelHost(StandInPanel);
      setRegistered(true);
    }
  }, []);
  return (
    <div className="flex flex-col items-start gap-12 p-24 text-ui">
      <p data-dev-panel-state="">
        {registered
          ? 'A stand-in side panel is registered for this window.'
          : 'Another side panel is registered: the stand-in was not put over it.'}
      </p>
      <a className="underline" href="#/">
        Back to the app
      </a>
      {registered && (
        <button
          type="button"
          className="underline"
          onClick={() => {
            undo?.();
            undo = null;
            setRegistered(false);
          }}
        >
          Take the stand-in back
        </button>
      )}
    </div>
  );
}
