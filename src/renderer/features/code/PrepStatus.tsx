import { useEffect, useRef, useState } from 'react';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Item, QueuedMessage } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { StatusLine } from '../thread';
import { report } from './actions';
import { waitingMessages } from './prep';
import { codeStrings } from './strings';

/** Lines of setup output kept on screen. */
const OUTPUT_LINES = 200;

function failureText(s: (typeof codeStrings)['en'], workspace: ThreadWorkspace): string {
  const failure = workspace.failure;
  if (failure === null) return '';
  switch (failure.code) {
    case 'code.interrupted':
      return s.prepInterrupted;
    case 'code.cancelled':
      return s.prepCancelled;
    case 'code.folder_missing':
      return s.prepFolderMissing;
    case 'code.not_sent':
      return s.prepNotSent(failure.message);
    case 'git.branch_not_found':
      return s.prepBaseMissing;
    case 'git.no_commit':
      return s.prepNoCommit;
    case 'git.busy':
      return s.prepBusy;
    case 'git.no_remote':
      return s.prepNoRemote;
    default:
      return s.prepFailed;
  }
}

/** The setup script's output for one worktree, followed while the line is on screen. */
function useSetupOutput(path: string | null, following: boolean): string {
  const [text, setText] = useState('');
  const owner = useRef<string | null>(null);
  if (owner.current !== path) {
    owner.current = path;
    if (text !== '') setText('');
  }
  useEffect(() => {
    if (path === null || !following) return;
    const folder = path.toLowerCase();
    return host.on('git.setupOutput', (chunk) => {
      if (chunk.path.toLowerCase() !== folder) return;
      setText((before) => (before + chunk.text).split('\n').slice(-OUTPUT_LINES).join('\n'));
    });
  }, [path, following]);
  return text;
}

export interface PrepStatusProps {
  readonly workspace: ThreadWorkspace;
  /** The conversation as it is drawn. */
  readonly items: readonly Item[];
  /** Takes up a message that waits, in the box under the line. */
  readonly onEditQueued?: (message: QueuedMessage) => void;
  /** The one of them that is being rewritten in the box. */
  readonly editing?: string | null;
}

/**
 * The line above the composer while a thread's copy of the project is being
 * made: the messages written meanwhile, which wait their turn, the setup
 * command while it runs, and what to do when the copy could not be made: try
 * again, or start in the project folder. The steps and their clock are listed
 * under the message.
 */
export function PrepStatus({ workspace, items, onEditQueued, editing = null }: PrepStatusProps) {
  const s = useStrings(codeStrings);
  const [shown, setShown] = useState(false);
  const waiting = waitingMessages(workspace, items);
  const setup = workspace.state === 'preparing' && workspace.step === 'setup';
  const output = useSetupOutput(workspace.folder, setup);
  const threadId = workspace.threadId;
  const resolve = (choice: 'root' | 'worktree'): void => {
    host.call('code.resolveWorkspace', { threadId, workspace: choice }).catch(report);
  };
  const startNow = (): void => {
    host.call('code.stopPreparation', { threadId, startNow: true }).catch(report);
  };

  if (workspace.state === 'failed') {
    // A thread that works in the project's own folder has no worktree to try again.
    const canRetry =
      workspace.repository &&
      (workspace.kind === 'worktree' || workspace.failure?.code !== 'code.folder_missing');
    return (
      <div className="code-prep" data-tone="bad" role="status">
        <Icon name="triangle-alert" size={14} />
        <span className="code-prep-text">{failureText(s, workspace)}</span>
        {workspace.projectId !== null && (
          <span className="code-prep-actions">
            {canRetry && (
              <button
                type="button"
                className="code-prep-action"
                onClick={() => resolve('worktree')}
              >
                {s.tryAgain}
              </button>
            )}
            <button type="button" className="code-prep-action" onClick={() => resolve('root')}>
              {s.startInFolder}
            </button>
          </span>
        )}
      </div>
    );
  }

  const remove = (id: string): void => {
    host.call('code.editLater', { threadId, id, text: null }).catch(report);
  };
  const edit = onEditQueued === undefined ? {} : { onEditQueued, editing };
  // The step under way and its clock are the thread's own line, and Stop is the pill's.
  if (!setup) {
    return <StatusLine state="idle" queued={waiting} {...edit} onRemoveQueued={remove} />;
  }

  return (
    <div className="code-prep-box">
      {waiting.length > 0 && (
        <StatusLine state="idle" queued={waiting} {...edit} onRemoveQueued={remove} />
      )}
      <div className="code-prep" role="status">
        <Icon name="terminal" size={14} />
        <span className="code-prep-text">{s.runningSetup}</span>
        <span className="code-prep-actions">
          {output !== '' && (
            <button
              type="button"
              className="code-prep-action"
              aria-expanded={shown}
              onClick={() => setShown((now) => !now)}
            >
              {s.output}
            </button>
          )}
          <button type="button" className="code-prep-action" onClick={startNow}>
            {s.startNow}
          </button>
        </span>
      </div>
      {shown && output !== '' && <pre className="code-prep-output">{output}</pre>}
    </div>
  );
}
