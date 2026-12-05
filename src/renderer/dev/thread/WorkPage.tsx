import { type ReactNode, useMemo } from 'react';
import type { Item } from '../../../shared/sessions';
import {
  buildRows,
  ThreadScope,
  WorkGroup,
  WorkingRow,
  type WorkNode,
  WorkRow,
} from '../../features/thread';
import { presetToggle } from '../../features/thread/open-state';
import {
  approval,
  BUILD_LOG,
  CWD,
  PATCH_CONFIG,
  PATCH_GREET,
  REASONING_1,
  Script,
  settled,
  TEST_FAIL,
  TEST_PASS,
} from './fixtures';
import { Bar, Stage, useActionLog, useStageWidth } from './parts';

/** One of everything a tool can do, as the demo tool names it. */
function everything(prefix: string): Item[] {
  const s = new Script(prefix);
  s.user('');
  s.reasoning(REASONING_1, 12_000);
  s.plan([
    { text: 'Make the name optional in the User type', status: 'done' },
    { text: 'Fall back when the name is missing or blank', status: 'active' },
    { text: 'Run the tests', status: 'pending' },
  ]);
  s.tool('Read', 'read', 'src/greet.ts', { type: 'read', path: 'src/greet.ts' });
  s.tool('Grep', 'search', 'greet(', { type: 'search', query: 'greet(', matches: 3 });
  s.tool(
    'Edit',
    'edit',
    'src/greet.ts',
    { type: 'edit', path: 'src/greet.ts', added: 5, removed: 2, patch: PATCH_GREET },
    { ms: 320 },
  );
  s.tool(
    'Edit',
    'edit',
    'packages/desktop/src/renderer/features/settings/sections/appearance/config.ts',
    {
      type: 'edit',
      path: 'packages/desktop/src/renderer/features/settings/sections/appearance/config.ts',
      added: 8,
      removed: 1,
      patch: PATCH_CONFIG,
    },
    { ms: 300 },
  );
  s.tool(
    'Bash',
    'command',
    'npm test',
    {
      type: 'command',
      command: 'npm test',
      cwd: CWD,
      output: TEST_PASS,
      truncated: false,
      exitCode: 0,
    },
    { ms: 4100 },
  );
  s.tool(
    'Bash',
    'command',
    'npm test',
    {
      type: 'command',
      command: 'npm test',
      cwd: CWD,
      output: TEST_FAIL,
      truncated: false,
      exitCode: 1,
    },
    { ms: 3900, status: 'failed' },
  );
  s.tool(
    'Bash',
    'command',
    'npm run build',
    {
      type: 'command',
      command: 'npm run build',
      cwd: CWD,
      output: BUILD_LOG,
      truncated: true,
      exitCode: 0,
    },
    { ms: 7100 },
  );
  s.request(settled(approval(`${prefix}-ask`, 'git status'), 'allow'));
  s.tool(
    'Bash',
    'command',
    'git push --force',
    {
      type: 'command',
      command: 'git push --force',
      cwd: CWD,
      output: '',
      truncated: false,
      exitCode: null,
    },
    { status: 'denied', ms: 0 },
  );
  s.tool(
    'WebFetch',
    'fetch',
    'https://example.com/',
    { type: 'fetch', url: 'https://example.com/' },
    { ms: 1300 },
  );
  s.tool(
    'browser_open',
    'browser',
    'http://localhost:5173/',
    { type: 'generic', input: '{"url":"http://localhost:5173/"}', output: 'opened' },
    { ms: 800 },
  );
  const agent = s.tool(
    'Agent',
    'agent',
    'Check the other callers',
    { type: 'generic', input: 'Check the other callers', output: null },
    { ms: 9400 },
  );
  s.tool('Read', 'read', 'src/app.ts', { type: 'read', path: 'src/app.ts' }, { parent: agent });
  s.tool(
    'Grep',
    'search',
    'FALLBACK_NAME',
    { type: 'search', query: 'FALLBACK_NAME', matches: 0 },
    { parent: agent },
  );
  s.tool('TodoWrite', 'todo', '3 steps', null);
  s.tool(
    'Notify',
    'other',
    'done',
    { type: 'generic', input: '{}', output: null },
    {
      status: 'failed',
    },
  );
  return s.items;
}

function nodesOf(items: readonly Item[], running: boolean): readonly WorkNode[] {
  return buildRows(items, { running }).flatMap((row) => (row.kind === 'work' ? row.nodes : []));
}

function open(nodes: readonly WorkNode[]): void {
  for (const node of nodes) {
    presetToggle(node.item.id, true);
    open(node.children);
  }
}

/** A turn in progress: three actions done, a command still running. */
function running(now: number): Item[] {
  const s = new Script('wr', now - 21_000);
  s.clock = now - 21_000;
  s.user('');
  s.clock = now - 20_000;
  s.reasoning(REASONING_1, 4200);
  s.tool('Read', 'read', 'src/greet.ts', { type: 'read', path: 'src/greet.ts' });
  s.tool(
    'Edit',
    'edit',
    'src/greet.ts',
    { type: 'edit', path: 'src/greet.ts', added: 5, removed: 2, patch: PATCH_GREET },
    { ms: 320 },
  );
  s.clock = now - 7000;
  s.tool(
    'Bash',
    'command',
    'npm test',
    {
      type: 'command',
      command: 'npm test',
      cwd: CWD,
      output: TEST_PASS.split('\n').slice(0, 5).join('\n'),
      truncated: false,
      exitCode: null,
    },
    { status: 'running' },
  );
  return s.items;
}

function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-column flex-col gap-8">
      <h2 className="text-meta text-ink-3">{title}</h2>
      <div className="flex min-w-0 flex-col">{children}</div>
    </section>
  );
}

/** Every kind of work row, closed and open, and a group before and after its turn ends. */
export function ThreadWork() {
  const [width, setWidth] = useStageWidth();
  const { actions, last } = useActionLog();
  const view = useMemo(() => {
    const now = Date.now();
    const live = running(now);
    const closed = nodesOf(everything('wc'), false);
    const opened = nodesOf(everything('wo'), false);
    open(opened);
    const folded = nodesOf(everything('wf'), false);
    const unfolded = nodesOf(everything('wu'), false);
    presetToggle('work-unfolded', true);
    const liveRow = buildRows(live, { running: true }).find((row) => row.kind === 'work');
    return { now, closed, opened, folded, unfolded, liveRow };
  }, []);
  const { liveRow } = view;

  return (
    <div className="flex min-h-full flex-col">
      <Bar title="Thread · Work" width={width} onWidth={setWidth} note={last} />
      <Stage width={width}>
        <ThreadScope {...actions} className="flex flex-col gap-32 px-24 py-24 @max-compact:px-16">
          {liveRow !== undefined && liveRow.kind === 'work' && (
            <Block title="While the turn runs: every action listed, the last one working">
              <WorkGroup
                nodes={liveRow.nodes}
                live
                activeId={liveRow.activeId}
                durationMs={liveRow.durationMs}
                activity="4 of 11 tests"
              />
            </Block>
          )}
          <Block title="Nothing to show yet">
            <WorkingRow since={view.now - 3000} />
          </Block>
          <Block title="After the turn: one line">
            <WorkGroup nodes={view.folded} durationMs={72_000} groupKey="work-folded" />
          </Block>
          <Block title="After the turn, opened">
            <WorkGroup nodes={view.unfolded} durationMs={72_000} groupKey="work-unfolded" />
          </Block>
          <Block title="Every category, closed">
            {view.closed.map((node) => (
              <WorkRow key={node.item.id} node={node} />
            ))}
          </Block>
          <Block title="Every category, open">
            {view.opened.map((node) => (
              <WorkRow key={node.item.id} node={node} />
            ))}
          </Block>
        </ThreadScope>
      </Stage>
    </div>
  );
}
