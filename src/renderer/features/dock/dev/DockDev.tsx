import { useEffect, useState } from 'react';
import type { Attachment } from '../../../../shared/sessions';
import { host, useHostStatus } from '../../../lib/host';
import { Button, Input, Segmented } from '../../../ui';
import { coverBrowserViews } from '../../browser/views';
import {
  activeThread,
  getPanelHost,
  panel,
  registerMessageTarget,
  type ThreadContext,
  useActiveThread,
  usePanelHost,
} from '../../code/workbench';
import { PanelToggle, SidePanelFrame } from '../../shell';
import { registerDock } from '../register';

/**
 * `#/dev/dock`: the side panel of the Code section over a folder you name,
 * mounted the way the thread screen mounts it. Two stand-in threads share the
 * folder, so what a thread remembers can be checked by switching; the left
 * side lists what "Add to message" received. Developer text, not translated.
 */

/** The path separator of this computer, as the host writes paths. */
const sep = '\\';

const FOLDER_KEY = 'dev.dock.folder';
type ThreadName = 'a' | 'b';

interface Received {
  readonly id: number;
  readonly text: string;
}

function describe(attachment: Attachment): string {
  if (attachment.kind === 'selection') {
    const note = attachment.note === null ? '' : ` — note: ${attachment.note}`;
    return `selection ${attachment.path}:${attachment.startLine}-${attachment.endLine} (${attachment.text.length} chars)${note}`;
  }
  return `${attachment.kind} ${attachment.name} — ${attachment.path}`;
}

export function DockDev() {
  const status = useHostStatus();
  const Host = usePanelHost();
  const context = useActiveThread();
  const [folder, setFolder] = useState(() => sessionStorage.getItem(FOLDER_KEY) ?? '');
  const [project, setProject] = useState<{ id: string; path: string; repository: boolean } | null>(
    null,
  );
  const [thread, setThread] = useState<ThreadName>('a');
  const [ready, setReady] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [received, setReceived] = useState<readonly Received[]>([]);
  const [file, setFile] = useState('');
  const [url, setUrl] = useState('');
  const [command, setCommand] = useState('');
  /** Pages as stills: what a capture of this window can show of them (a page is a native view). */
  const [still, setStill] = useState(false);
  useEffect(() => (still ? coverBrowserViews() : undefined), [still]);
  /** Shells of the two stand-in threads still open; null until asked. */
  const [shells, setShells] = useState<number | null>(null);

  /**
   * Ends every shell of the stand-in threads through the terminal domain. A
   * script presses it before it quits the app: the app asks before quitting
   * while a command runs, and nobody is there to answer.
   */
  const endShells = async (): Promise<void> => {
    const owned = (await host.call('terminal.list', {})).filter((info) =>
      info.owner?.startsWith('dev-dock-'),
    );
    await Promise.all(
      owned.map((info) => host.call('terminal.close', { id: info.id }).catch(() => undefined)),
    );
    const left = (await host.call('terminal.list', {})).filter((info) =>
      info.owner?.startsWith('dev-dock-'),
    );
    setShells(left.length);
  };

  // The app registers the dock when the Code section loads; this page does it when nobody has.
  // It stays registered for this window, so the real thread screen can be tried with it too.
  useEffect(() => {
    if (getPanelHost() === null) registerDock();
  }, []);

  const use = async (path: string): Promise<void> => {
    setError(null);
    try {
      // A folder used before (an earlier run on the same data) is the project it already is.
      const wanted = path.trim().replaceAll('/', sep).toLowerCase();
      const known = (await host.call('projects.list')).find(
        (item) => item.path.replaceAll('/', sep).toLowerCase() === wanted,
      );
      const added = known ?? (await host.call('projects.add', { path: path.trim(), name: null }));
      const listing = await host.call('files.list', { path: added.path });
      sessionStorage.setItem(FOLDER_KEY, added.path);
      setProject({ id: added.id, path: added.path, repository: listing.repository });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the host is there
  useEffect(() => {
    if (status === 'connected' && folder !== '' && project === null) void use(folder);
  }, [status]);

  useEffect(() => {
    if (project === null) {
      activeThread.set(null);
      return;
    }
    const next: ThreadContext = {
      threadId: `dev-dock-${thread}`,
      cwd: ready ? project.path : null,
      projectId: project.id,
      repository: project.repository,
    };
    activeThread.set(next);
    let count = 0;
    const push = (text: string): void =>
      setReceived((list) => [...list.slice(-19), { id: Date.now() + count++, text }]);
    const off = registerMessageTarget(next.threadId, {
      add: (attachment) => push(describe(attachment)),
      insertText: (text) => push(`text: ${text}`),
      send: (text) => push(`send: ${text}`),
      focus: () => undefined,
    });
    return () => {
      off();
      activeThread.set(null);
    };
  }, [project, thread, ready]);

  const openFile = (): void => {
    const match = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(file.trim());
    if (match === null || match[1] === undefined || match[1] === '') return;
    panel.open({
      kind: 'file',
      path: match[1],
      ...(match[2] === undefined ? {} : { line: Number(match[2]) }),
      ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
    });
  };

  return (
    <div className="flex h-full min-h-0">
      <SidePanelFrame
        label="Tools"
        panel={Host !== null && context !== null ? <Host context={context} /> : null}
      >
        <header className="flex h-header flex-none items-center gap-8 px-16">
          <span className="min-w-0 flex-1 truncate font-medium text-ink text-ui">
            {project === null ? 'No folder' : `Thread ${thread.toUpperCase()} · ${project.path}`}
          </span>
          <PanelToggle />
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto px-16 pb-16">
          <form
            className="flex items-center gap-8"
            onSubmit={(event) => {
              event.preventDefault();
              void use(folder);
            }}
          >
            <Input
              size={28}
              icon="folder"
              placeholder="A project folder"
              aria-label="Folder"
              fieldClassName="min-w-0 flex-1"
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
            />
            <Button size={28} variant="outline" type="submit">
              Use
            </Button>
          </form>
          {error !== null && <p className="text-bad text-meta">{error}</p>}
          <div className="flex flex-wrap items-center gap-8">
            <Segmented
              label="Thread"
              value={thread}
              onValueChange={setThread}
              options={[
                { value: 'a', label: 'Thread A' },
                { value: 'b', label: 'Thread B' },
              ]}
            />
            <Segmented
              label="Workspace"
              value={ready ? 'ready' : 'preparing'}
              onValueChange={(value) => setReady(value === 'ready')}
              options={[
                { value: 'ready', label: 'Folder ready' },
                { value: 'preparing', label: 'Preparing' },
              ]}
            />
          </div>
          <form
            className="flex items-center gap-8"
            onSubmit={(event) => {
              event.preventDefault();
              openFile();
            }}
          >
            <Input
              size={28}
              icon="file"
              placeholder="src/app.ts:12"
              aria-label="File request"
              fieldClassName="min-w-0 flex-1"
              value={file}
              onChange={(event) => setFile(event.target.value)}
            />
            <Button size={28} variant="outline" type="submit">
              Open file
            </Button>
          </form>
          <form
            className="flex items-center gap-8"
            onSubmit={(event) => {
              event.preventDefault();
              panel.open({ kind: 'browser', ...(url.trim() === '' ? {} : { url: url.trim() }) });
            }}
          >
            <Input
              size={28}
              icon="globe"
              placeholder="http://127.0.0.1:5173"
              aria-label="Page request"
              fieldClassName="min-w-0 flex-1"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <Button size={28} variant="outline" type="submit">
              Open page
            </Button>
          </form>
          <div className="flex flex-wrap gap-8">
            <Input
              size={28}
              icon="terminal"
              placeholder="A command to type, not run"
              aria-label="Command request"
              fieldClassName="min-w-0 flex-1"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
            />
            <Button
              size={28}
              variant="outline"
              onClick={() =>
                panel.open({
                  kind: 'terminal',
                  ...(command.trim() === '' ? {} : { command: command.trim() }),
                })
              }
            >
              Open terminal
            </Button>
            <Button size={28} variant="outline" onClick={() => panel.open({ kind: 'files' })}>
              Open files
            </Button>
            <Button size={28} variant="outline" onClick={() => void endShells()}>
              End shells
            </Button>
            {shells !== null && (
              <span data-testid="shells" className="text-ink-3 text-meta">
                {shells} left
              </span>
            )}
            <label className="flex items-center gap-6 text-ink-3 text-meta">
              <input
                type="checkbox"
                checked={still}
                onChange={(event) => setStill(event.target.checked)}
              />
              Still
            </label>
          </div>
          <section aria-label="Received" className="flex min-h-0 flex-col gap-4">
            <h2 className="text-ink-3 text-meta">Added to the message</h2>
            <ul data-testid="received" className="flex flex-col gap-4 text-ink-2 text-meta">
              {received.length === 0 ? (
                <li className="text-ink-4">Nothing yet</li>
              ) : (
                received.map((item) => (
                  <li key={item.id} className="break-all font-code">
                    {item.text}
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
      </SidePanelFrame>
    </div>
  );
}
