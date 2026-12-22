import { describe, expect, it } from 'vitest';
import type { DeskTerminal } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { findTerminals, groupTerminals } from './model';
import { DESK_PANEL, deskPanelWidth, panelFits } from './panel-room';

const project = (id: string, order: number, pinned = false): Project =>
  ({ id, name: id, order, pinned, exists: true }) as Project;
const terminal = (id: string, projectId: string, title: string): DeskTerminal =>
  ({ id, projectId, title, tool: 'codex', branch: null }) as DeskTerminal;
const tools = [{ id: 'codex', name: 'Codex', installed: true, install: null }] as const;

describe('the sidebar of terminals', () => {
  const projects = [project('shop', 1), project('api', 0), project('site', 2, true)];
  const terminals = [
    terminal('t1', 'shop', 'Cárritos'),
    terminal('t2', 'api', 'Webhooks'),
    terminal('t3', 'shop', 'pnpm dev'),
  ];
  const groups = groupTerminals(projects, terminals);

  it('lists every project in the person’s order, each with its own, the oldest first', () => {
    expect(groups.map((group) => group.project.id)).toEqual(['site', 'api', 'shop']);
    expect(groups[2]?.terminals.map((one) => one.id)).toEqual(['t1', 't3']);
  });

  it('finds by name, tool and project, whatever the accents', () => {
    const ids = (query: string) =>
      findTerminals(groups, tools, query).map((hit) =>
        hit.kind === 'terminal' ? hit.terminal.id : `project:${hit.project.id}`,
      );
    expect(ids('carritos')).toEqual(['t1']);
    expect(ids('codex shop')).toEqual(['t1', 't3']);
    expect(ids('api')).toEqual(['t2', 'project:api']);
    expect(ids('  ')).toEqual([]);
    expect(ids('nothing')).toEqual([]);
  });
});

describe('the room of the side panel', () => {
  it('leaves the terminals theirs, and never goes under its own least', () => {
    for (const space of [720, 900, 1200, 1650, 2500]) {
      for (const chosen of [0, 100, 620, 5000]) {
        const width = deskPanelWidth(space, chosen);
        expect(width).toBeGreaterThanOrEqual(DESK_PANEL.min);
        expect(space - width).toBeGreaterThanOrEqual(DESK_PANEL.keep);
      }
    }
    expect(deskPanelWidth(1650, 0)).toBe(627);
  });

  it('stands over them where the two do not fit, whole when a strip would be left', () => {
    expect(panelFits(719)).toBe(false);
    expect(deskPanelWidth(700, 0)).toBe(420);
    expect(deskPanelWidth(420, 0)).toBe(420);
  });
});
