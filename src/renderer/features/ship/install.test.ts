import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '../../../shared/terminal';

/*
 * An act a hook refused because the folder has none of the project's packages: they are installed
 * in a terminal and the very same act goes on; stopped or failed, nothing goes on by itself.
 */

type Call = { readonly method: string; readonly params: Record<string, unknown> };

const world = vi.hoisted(() => ({
  calls: [] as { method: string; params: Record<string, unknown> }[],
  answers: new Map<string, (params: Record<string, unknown>) => unknown>(),
  listeners: new Map<string, Set<(payload: unknown) => void>>(),
  settings: new Map<string, unknown>(),
  toasts: [] as { text: string; about?: string; action?: { label: string; run: () => void } }[],
  data: { threads: new Map(), workspaces: new Map<string, object>(), projects: [] as object[] },
}));

vi.mock('../../lib/host', () => ({
  host: {
    call: async (method: string, params: Record<string, unknown> = {}) => {
      world.calls.push({ method, params });
      const answer = world.answers.get(method);
      if (answer === undefined) throw new Error(`nobody answers ${method}`);
      return answer(params);
    },
    on: (event: string, listener: (payload: unknown) => void) => {
      const set = world.listeners.get(event) ?? new Set();
      world.listeners.set(event, set.add(listener));
      return () => set.delete(listener);
    },
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));
vi.mock('../code/state', () => ({
  codeData: { get: () => world.data, subscribe: () => () => undefined },
}));
vi.mock('../code/workbench', () => ({ activeThread: { get: () => null }, panel: {} }));
vi.mock('../shell/visible', () => ({ useSectionVisible: () => true }));
vi.mock('../dock/actions', () => ({ openTab: () => null }));
vi.mock('../dock/terminal/sessions', () => ({
  markEnded: () => undefined,
  putSession: () => undefined,
}));
vi.mock('../../lib/i18n', () => ({ currentStrings: (table: { en: object }) => table.en }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../ui/Toast', () => ({ toast: (said: never) => world.toasts.push(said) }));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => world.settings.get(key),
  setSetting: async (key: string, value: unknown) => void world.settings.set(key, value),
}));

const { folderState, runShip } = await import('./store');
const { installAndGoOn, stopInstall } = await import('./install');

const COMMAND = 'pnpm install';
let count = 0;
let folder = '';
/** What the folder has, and what git says changed there. */
let missing = true;
let changed: string[] = [];
let branch = 'main';
const shown: string[] = [];

const called = (method: string): Call[] => world.calls.filter((call) => call.method === method);
const emit = (event: string, payload: unknown): void => {
  for (const listener of [...(world.listeners.get(event) ?? [])]) listener(payload);
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** What the install's terminal says: its command at work, or how it ended. */
function terminal(change: Partial<TerminalInfo>): void {
  emit('terminal.changed', {
    id: 'shell',
    status: 'running',
    integration: true,
    command: null,
    lastCommand: null,
    ...change,
  });
}
const ended = (exitCode: number | null): Partial<TerminalInfo> => ({
  lastCommand: { text: COMMAND, exitCode, startedAt: Date.now(), endedAt: Date.now() },
});

const plan = (action: string) =>
  ({
    folder,
    action,
    newBranch: true,
    facts: { root: folder, branch, pullRequest: null },
  }) as never;

/** One press of "Open pull request" on the default branch, refused once its branch was made. */
async function refused(): Promise<void> {
  world.answers.set('git.ship', () => {
    branch = 'work';
    const install = { folder, command: COMMAND };
    return {
      operationId: `op-${count++}`,
      ok: false,
      steps: [],
      error: { code: 'git.hook_failed', message: 'No', data: { what: 'commit', install } },
      next: plan('commitPushOpen'),
    };
  });
  await runShip(folder, plan('commitPushOpen'), { threadId: 't', newBranch: true });
  world.answers.set('git.ship', () => ({
    operationId: `op-${count++}`,
    ok: true,
    steps: [],
    error: null,
    next: plan('nothing'),
  }));
  world.calls.length = 0;
}

function press(): Promise<void> {
  const again = folderState(folder).outcome?.again;
  if (again == null) throw new Error('nothing to go on with');
  return installAndGoOn({
    threadId: 't',
    folder,
    install: { folder, command: COMMAND },
    show: (session) => shown.push(session),
    again,
  });
}

beforeEach(() => {
  folder = `C:/work/lacking-${++count}`;
  missing = true;
  branch = 'main';
  changed = ['src/app.ts'];
  shown.length = 0;
  world.calls.length = 0;
  world.toasts.length = 0;
  world.settings.clear();
  world.settings.set('ship.installOffered', []);
  world.data.workspaces.clear();
  world.data.workspaces.set('t', { kind: 'worktree', folder, projectId: 'p' });
  world.data.projects = [{ id: 'p', name: 'Shop', settings: { setupScript: null } }];
  world.answers.clear();
  const nothing = (): undefined => undefined;
  for (const method of ['git.watch', 'code.recountChanges', 'terminal.kill']) {
    world.answers.set(method, nothing);
  }
  world.answers.set('git.nextStep', () => plan('commitPushOpen'));
  world.answers.set('git.status', () => ({
    truncated: false,
    updatedAt: 1,
    files: changed.map((path) => ({ path })),
  }));
  world.answers.set('code.dependencies', () => ({ missing, manager: 'pnpm', command: COMMAND }));
  world.answers.set('terminal.create', () => ({ id: 'shell' }));
});

describe('an act that waits for the dependencies', () => {
  it('goes on by itself once they are installed, on the branch it had made', async () => {
    await refused();
    const done = press();
    await settle();
    expect(called('terminal.create')[0]?.params).toMatchObject({ cwd: folder, command: COMMAND });
    expect(shown).toEqual(['shell']);
    terminal({ command: { text: COMMAND, startedAt: Date.now() } });
    await settle();
    expect(folderState(folder).install).toEqual({ state: 'installing', sessionId: 'shell' });
    expect(called('git.ship')).toEqual([]);

    missing = false;
    // The install wrote its lock file again: that was never part of what was asked for.
    changed = ['src/app.ts', 'pnpm-lock.yaml'];
    terminal(ended(0));
    await done;
    expect(called('git.ship')).toHaveLength(1);
    expect(called('git.ship')[0]?.params).toMatchObject({
      plan: { action: 'commitPushOpen', newBranch: false },
      options: { newBranch: false, paths: ['src/app.ts'] },
    });
    expect(folderState(folder)).toMatchObject({ install: null, outcome: { result: { ok: true } } });
  });

  it('says an install that failed and waits: the refusal stays, and it can be tried again', async () => {
    await refused();
    const first = press();
    await settle();
    terminal(ended(1));
    await first;
    expect(folderState(folder)).toMatchObject({
      install: { state: 'failed', sessionId: 'shell' },
      outcome: { result: { ok: false } },
    });
    expect(called('git.ship')).toEqual([]);

    // Half of them are there from the first try: only the command says when it is over.
    missing = false;
    const second = press();
    await settle();
    terminal({ integration: false });
    await settle();
    expect(called('git.ship')).toEqual([]);
    terminal(ended(0));
    await second;
    expect(called('git.ship')[0]?.params).toMatchObject({ options: { paths: null } });
  });

  it('goes on with nothing when it is stopped, or its terminal is closed over it', async () => {
    await refused();
    const stopped = press();
    await settle();
    terminal({ command: { text: COMMAND, startedAt: Date.now() } });
    missing = false;
    stopInstall(folder);
    await stopped;
    expect(called('terminal.kill')[0]?.params).toEqual({ id: 'shell' });
    expect(folderState(folder)).toMatchObject({
      install: null,
      outcome: { result: { ok: false } },
    });

    const closed = press();
    await settle();
    emit('terminal.removed', { id: 'shell' });
    await closed;
    expect(folderState(folder).install?.state).toBe('failed');
    expect(called('git.ship')).toEqual([]);
  });
});

describe('installing them in every new copy', () => {
  const install = async (): Promise<void> => {
    await refused();
    const done = press();
    await settle();
    missing = false;
    terminal(ended(0));
    await done;
  };
  const written = (): unknown[] => called('projects.updateSettings').map((call) => call.params);

  it('is offered once per project, and writes its setup script when it is taken', async () => {
    let setupScript: string | null = null;
    world.answers.set('projects.get', () => ({ id: 'p', name: 'Shop', settings: { setupScript } }));
    world.answers.set('projects.updateSettings', () => undefined);
    await install();
    const offer = world.toasts.find((said) => said.action !== undefined);
    expect(offer?.about).toBe('Shop');
    expect(written()).toEqual([]);
    offer?.action?.run();
    await settle();
    expect(written()).toEqual([{ id: 'p', settings: { setupScript: COMMAND } }]);

    // One written in the settings meanwhile is not touched.
    setupScript = 'make ready';
    world.calls.length = 0;
    offer?.action?.run();
    await settle();
    expect(written()).toEqual([]);

    world.toasts.length = 0;
    missing = true;
    branch = 'main';
    await install();
    expect(world.toasts).toEqual([]);
  });

  it('is not offered where a setup script is set, or outside a copy', async () => {
    world.data.projects = [{ id: 'p', name: 'Shop', settings: { setupScript: 'make ready' } }];
    await install();
    expect(world.toasts).toEqual([]);
    world.data.projects = [{ id: 'p', name: 'Shop', settings: { setupScript: null } }];
    world.data.workspaces.set('t', { kind: 'root', folder, projectId: 'p' });
    missing = true;
    branch = 'main';
    await install();
    expect(world.toasts).toEqual([]);
  });
});
