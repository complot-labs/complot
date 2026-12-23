import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PersonRequest, ToolCall } from '../../../shared/sessions';
import { ThreadContext } from './context';
import { CommandDetail } from './Detail';
import { RequestCard } from './RequestCard';
import { WorkRow } from './Work';

// Drawing to text has no store to subscribe to: a store is read as it is.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useSyncExternalStore: <T>(_subscribe: unknown, read: () => T): T => read(),
  };
});
vi.mock('../../lib/bridge', () => ({ bridge: {} }));

/** What a person reads: the markup's text, without its tags or their attributes. */
function read(element: ReactElement, cwd: string | null): string {
  const html = renderToStaticMarkup(
    createElement(
      ThreadContext.Provider,
      { value: { actions: { onOpenFile: () => undefined }, showReasoning: true, cwd } },
      element,
    ),
  );
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const count = (text: string, part: string): number => text.split(part).length - 1;

const CLAUDE_FOLDER =
  'C:\\Users\\someone\\AppData\\Local\\Temp\\complot\\data\\worktrees\\live-check\\demo-create-hello-txt-675252';
const CLAUDE_PATH = `${CLAUDE_FOLDER}\\hello.txt`;

function request(title: string, path: string): PersonRequest {
  return {
    id: 'r1',
    type: 'approval',
    title,
    detail: { type: 'edit', path, added: 1, removed: 0, patch: null },
    questions: [],
    choices: [{ id: 'allow', label: 'Allow', role: 'allow' }],
    state: 'pending',
    answeredWith: null,
  };
}

function write(path: string, title = path): ToolCall {
  return {
    name: 'Write',
    category: 'edit',
    title,
    status: 'done',
    detail: { type: 'edit', path, added: 1, removed: 0, patch: null },
    startedAt: 0,
    endedAt: 1500,
    parentItemId: null,
  };
}

const row = (tool: ToolCall) =>
  createElement(WorkRow, {
    node: { item: { id: 't1', kind: 'tool', tool } as never, children: [] },
  });

describe('a path in a thread is written once, and from its working folder', () => {
  it('in a step row: from the folder, the whole path in the hover', () => {
    const html = renderToStaticMarkup(
      createElement(
        ThreadContext.Provider,
        { value: { actions: {}, showReasoning: true, cwd: CLAUDE_FOLDER } },
        row(write(CLAUDE_PATH)),
      ),
    );
    const text = read(row(write(CLAUDE_PATH)), CLAUDE_FOLDER);
    expect(text).toContain('Write hello.txt');
    expect(text).not.toContain('worktrees');
    expect(html).toContain(`title="${CLAUDE_PATH.replace(/&/g, '&amp;')}"`);
    // Outside the folder it is the whole path, cut in its middle by the kit, never shortened.
    expect(read(row(write('D:\\elsewhere\\notes\\todo.txt')), CLAUDE_FOLDER)).toContain(
      'D:\\elsewhere\\notes\\todo.txt',
    );
    // A thread without a folder writes paths as the tool did (the kit cuts a long one in two parts).
    expect(read(row(write(CLAUDE_PATH)), null).replace(/ /g, '')).toContain(CLAUDE_PATH);
  });

  it('in a request card of Claude Code: the title says it, from the folder, and once', () => {
    const text = read(
      createElement(RequestCard, { request: request(`Write: ${CLAUDE_PATH}`, CLAUDE_PATH) }),
      CLAUDE_FOLDER,
    );
    expect(text).toContain('Write: hello.txt');
    expect(count(text, 'hello.txt')).toBe(1);
    expect(text).not.toContain('worktrees');
  });

  it('in a request card of Codex (its title lists the paths) and of OpenCode (its title is the path)', () => {
    // Codex: `fileChangeApproval` titles a change by its paths, joined; the detail is the first.
    const codex = read(
      createElement(RequestCard, {
        request: request(
          'C:\\work\\project\\src\\app.ts, C:\\work\\project\\README.md',
          'C:\\work\\project\\src\\app.ts',
        ),
      }),
      'C:\\work\\project',
    );
    expect(codex).toContain('src\\app.ts, README.md');
    expect(count(codex, 'app.ts')).toBe(1);
    // OpenCode (fixture edit-deny): the call's title is the path, and so is the request's.
    const opencode = read(
      createElement(RequestCard, {
        request: request('C:\\work\\project\\note.txt', 'C:\\work\\project\\note.txt'),
      }),
      'c:/work/project',
    );
    expect(count(opencode, 'note.txt')).toBe(1);
    expect(opencode).not.toContain('C:\\work');
  });

  it('in a command: its folder is said only when it is not the thread’s own', () => {
    const command = (cwd: string) =>
      createElement(CommandDetail, {
        detail: {
          type: 'command',
          command: 'git status',
          cwd,
          output: 'clean',
          truncated: false,
          exitCode: 0,
        },
      });
    const folder = 'C:/work/project';
    expect(read(command('C:\\work\\project'), folder)).not.toContain('work');
    expect(read(command('C:/work/project/src'), folder)).toContain('In src');
    expect(read(command('D:/elsewhere'), folder)).toContain('D:/elsewhere');
  });

  it('keeps the detail line when it says something the title does not', () => {
    const text = read(
      createElement(RequestCard, {
        request: request('Write a new file', 'C:\\work\\project\\note.txt'),
      }),
      'C:\\work\\project',
    );
    expect(text).toContain('Write a new file');
    expect(text).toContain('note.txt');
  });
});
