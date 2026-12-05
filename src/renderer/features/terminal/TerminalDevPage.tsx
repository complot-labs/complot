import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../../../shared/projects';
import type { ShellInfo, TerminalInfo } from '../../../shared/terminal';
import { reportError } from '../../lib/errors';
import { host, useHostStatus } from '../../lib/host';
import { Button, IconButton, Input, Select, Tab, TabList, TabPanel, Tabs } from '../../ui';
import { TerminalView, type TerminalViewHandle } from './TerminalView';

/**
 * `#/dev/terminal`: real terminals with their controls, for checking the
 * terminal domain and the view by hand and for screenshots. A terminal starts
 * in the home folder or in a project (whose folder the files domain then
 * serves, so its file paths become links); a project's scripts run as
 * tasks. Every session
 * stays mounted (hidden ones stop drawing); sessions are tagged
 * `dev:terminal`, so a reload reattaches to them. Developer text, not translated.
 */

const OWNER = 'dev:terminal';
const HOME = 'home';

function status(info: TerminalInfo): string {
  if (info.status === 'exited') return `exited ${info.exitCode ?? ''}`.trim();
  if (info.command !== null) return `running: ${info.command.text ?? '…'}`;
  if (info.lastCommand !== null) {
    return `last: ${info.lastCommand.text ?? '…'} → ${info.lastCommand.exitCode ?? '?'}`;
  }
  return info.integration ? 'ready' : 'no shell integration';
}

export function TerminalDevPage() {
  const hostStatus = useHostStatus();
  const [shells, setShells] = useState<readonly ShellInfo[]>([]);
  const [shellId, setShellId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<readonly TerminalInfo[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [projects, setProjects] = useState<readonly Project[]>([]);
  const [folder, setFolder] = useState<string>(HOME);
  const [adding, setAdding] = useState('');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<boolean | null>(null);
  const views = useRef(new Map<string, TerminalViewHandle>());

  const upsert = useCallback((info: TerminalInfo) => {
    setSessions((list) =>
      list.some((item) => item.id === info.id)
        ? list.map((item) => (item.id === info.id ? info : item))
        : [...list, info],
    );
  }, []);

  const create = useCallback(
    async (id: string | null, cwd?: string) => {
      try {
        const info = await host.call('terminal.create', {
          owner: OWNER,
          ...(id === null ? {} : { shellId: id }),
          ...(cwd === undefined ? {} : { cwd }),
        });
        upsert(info);
        setActiveId(info.id);
      } catch (error) {
        reportError('error', error);
      }
    },
    [upsert],
  );

  useEffect(() => {
    if (hostStatus !== 'connected') return;
    let cancelled = false;
    void (async () => {
      const [detected, existing, known] = await Promise.all([
        host.call('terminal.shells'),
        host.call('terminal.list', { owner: OWNER }),
        host.call('projects.list'),
      ]);
      if (cancelled) return;
      setProjects(known);
      setShells(detected.shells);
      setShellId((current) => current ?? detected.defaultId);
      setSessions(existing);
      const first = existing.find((info) => info.status === 'running') ?? existing[0];
      if (first !== undefined) setActiveId((current) => current || first.id);
      else await create(detected.defaultId);
    })().catch((error: unknown) => reportError('error', error));
    return () => {
      cancelled = true;
    };
  }, [hostStatus, create]);

  useEffect(
    () =>
      host.on('terminal.removed', ({ id }) => {
        setSessions((list) => {
          const next = list.filter((item) => item.id !== id);
          setActiveId((current) => (current === id ? (next[0]?.id ?? '') : current));
          return next;
        });
      }),
    [],
  );

  const active = sessions.find((item) => item.id === activeId) ?? null;
  const project = projects.find((item) => item.id === folder) ?? null;
  const addProject = async () => {
    const path = adding.trim();
    if (path === '') return;
    try {
      const added = await host.call('projects.add', { path, name: null });
      setProjects((list) => [...list.filter((item) => item.id !== added.id), added]);
      setFolder(added.id);
      setAdding('');
    } catch (error) {
      reportError('error', error);
    }
  };
  const runScript = async (name: string) => {
    if (project === null) return;
    try {
      const info = await host.call('terminal.runScript', {
        root: project.path,
        name,
        owner: OWNER,
      });
      upsert(info);
      setActiveId(info.id);
    } catch (error) {
      reportError('error', error);
    }
  };
  const search = (direction: 'next' | 'previous') => {
    const handle = views.current.get(activeId);
    if (query === '' || handle === undefined) return;
    setFound(direction === 'next' ? handle.findNext(query) : handle.findPrevious(query));
  };
  const act = (method: 'terminal.kill' | 'terminal.close') => {
    if (active === null) return;
    host.call(method, { id: active.id }).catch((error: unknown) => reportError('error', error));
  };

  return (
    <Tabs value={activeId} onValueChange={setActiveId} className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-8 px-12 py-8">
        <Select
          label="Shell"
          value={shellId}
          onValueChange={setShellId}
          options={shells.map((shell) => ({ value: shell.id, label: shell.label }))}
        />
        <Select
          label="Folder"
          value={folder}
          onValueChange={setFolder}
          options={[
            { value: HOME, label: 'Home folder' },
            ...projects.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
        {project !== null && project.detectedScripts.length > 0 ? (
          <Select
            label="Run script"
            placeholder="Run script"
            value={null}
            onValueChange={(name) => void runScript(name)}
            options={project.detectedScripts.map((script) => ({
              value: script.name,
              label: script.name,
            }))}
          />
        ) : null}
        <Input
          size={28}
          icon="folder-plus"
          placeholder="Add a project folder"
          aria-label="Add a project folder"
          fieldClassName="w-[200px]"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void addProject();
          }}
        />
        <IconButton
          label="New terminal"
          icon="plus"
          size={28}
          onClick={() => void create(shellId, project?.path)}
        />
        <TabList label="Terminals" className="min-w-0">
          {sessions.map((item) => (
            <Tab key={item.id} value={item.id} icon="terminal">
              {item.title}
              {item.status === 'exited' ? ' (exited)' : item.command !== null ? ' •' : ''}
            </Tab>
          ))}
        </TabList>
        <span className="flex-1" />
        <Input
          size={28}
          icon="search"
          placeholder="Find"
          aria-label="Find"
          fieldClassName="w-[180px]"
          value={query}
          invalid={found === false}
          onChange={(event) => {
            setQuery(event.target.value);
            setFound(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') search(event.shiftKey ? 'previous' : 'next');
            if (event.key === 'Escape') {
              views.current.get(activeId)?.clearSearch();
              views.current.get(activeId)?.focus();
            }
          }}
        />
        <IconButton
          label="Previous match"
          icon="arrow-up"
          size={28}
          onClick={() => search('previous')}
        />
        <IconButton label="Next match" icon="arrow-down" size={28} onClick={() => search('next')} />
        <Button
          size={28}
          disabled={active === null || active.status === 'exited'}
          onClick={() => act('terminal.kill')}
        >
          Kill
        </Button>
        <Button size={28} disabled={active === null} onClick={() => act('terminal.close')}>
          Close
        </Button>
      </div>
      {sessions.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-ui text-ink-3">
          No terminal
        </div>
      ) : (
        sessions.map((item) => (
          <TabPanel
            key={item.id}
            value={item.id}
            keepMounted
            className="flex min-h-0 flex-1 flex-col border-line border-t"
          >
            <TerminalView
              ref={(handle) => {
                if (handle === null) views.current.delete(item.id);
                else views.current.set(item.id, handle);
              }}
              sessionId={item.id}
              visible={item.id === activeId}
              autoFocus
              className="min-h-0 flex-1"
              onInfo={upsert}
            />
          </TabPanel>
        ))
      )}
      {active === null ? null : (
        <div
          data-dev-status
          className="flex min-w-0 gap-16 overflow-hidden whitespace-nowrap border-line border-t px-12 py-6 text-ink-3 text-meta tabular-nums"
        >
          <span className="truncate">{active.currentCwd ?? active.cwd}</span>
          <span>
            {active.cols}×{active.rows}
          </span>
          <span>pid {active.pid}</span>
          <span className="truncate">{status(active)}</span>
          {active.urls.map((url) => (
            <span key={url}>{url}</span>
          ))}
        </div>
      )}
    </Tabs>
  );
}
