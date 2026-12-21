import { describe, expect, it } from 'vitest';
import type { Agent } from '../../shared/agents';
import type { SessionControl } from '../../shared/sessions';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import {
  accessRisk,
  asksNothing,
  carefulValue,
  clampBrowser,
  clampControls,
  clampFolders,
  clampTools,
  safeControls,
} from './access';
import { composeInstructions, type InstructionInput, localTime } from './instructions';
import { ftsQuery, MemoryStore } from './memory';
import { agentsMigrations } from './migrations';
import { AgentStore } from './store';

function memoryStore() {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  const agents = new AgentStore(db);
  for (const id of ['a1', 'a2']) {
    agents.insert({
      id,
      name: id,
      role: '',
      color: 'blue',
      faceSeed: id,
      instructions: '',
      providerId: 'demo',
      controls: {},
      browserMode: 'guided',
      spending: 'ask',
      tools: { browser: true, memory: true, routines: true, agents: true, apps: true },
      workspace: `C:\\data\\agents\\${id}\\workspace`,
      folders: [],
      mainThreadId: null,
      createdBy: null,
      paused: false,
      pinned: false,
      order: 0,
      createdAt: 0,
      updatedAt: 0,
      primary: false,
    });
  }
  return { db, memories: new MemoryStore(db), agents };
}

describe('memory', () => {
  it('searches by words, accents and prefixes, per agent, best match first', () => {
    const { memories } = memoryStore();
    const add = (agentId: string, text: string, now: number) =>
      memories.add({ agentId, text, kind: 'fact', origin: 'agent', threadId: null, now });
    add('a1', 'The deploy word is kiwi.', 1);
    add('a1', 'The person drinks café con leche every morning.', 2);
    add('a1', 'Deployments run on Fridays; the deploy key lives in the vault.', 3);
    add('a2', 'The deploy word is mango.', 4);
    expect(memories.list('a1', 'cafe', 10, 0).memories.map((m) => m.text)).toEqual([
      'The person drinks café con leche every morning.',
    ]);
    const deploy = memories.list('a1', 'deploy word', 10, 0);
    expect(deploy.total).toBe(2);
    expect(deploy.memories[0]?.text).toBe('The deploy word is kiwi.');
    // Punctuation and query syntax are only words to it.
    expect(memories.list('a1', 'kiwi" OR NOT (*', 10, 0).memories).toHaveLength(1);
    expect(memories.list('a1', '!!', 10, 0)).toEqual({ memories: [], total: 0 });
    expect(ftsQuery('Hello, wörld! hello')).toBe('"hello"* OR "wörld"*');
  });

  it('keeps the index in step with edits and deletes', () => {
    const { memories, agents } = memoryStore();
    const fact = memories.add({
      agentId: 'a1',
      text: 'Standup is at nine.',
      kind: 'fact',
      origin: 'person',
      threadId: null,
      now: 1,
    });
    memories.update(fact.id, { text: 'Standup is at ten.', kind: 'preference' }, 2);
    expect(memories.list('a1', 'nine', 10, 0).total).toBe(0);
    expect(memories.list('a1', 'ten', 10, 0).memories[0]).toMatchObject({ kind: 'preference' });
    expect(memories.findSame('a1', '  standup IS at   ten. ')?.id).toBe(fact.id);
    agents.remove('a1');
    expect(memories.list('a1', 'standup', 10, 0).total).toBe(0);
    expect(memories.count('a1')).toBe(0);
  });

  it('fills the instructions budget with matching facts first, then the most recent', () => {
    const { memories } = memoryStore();
    for (let index = 0; index < 50; index++) {
      memories.add({
        agentId: 'a1',
        text: `Filler fact number ${index} with some words to take room.`,
        kind: 'fact',
        origin: 'agent',
        threadId: null,
        now: 100 + index,
      });
    }
    const invoice = memories.add({
      agentId: 'a1',
      text: 'Invoices go to the accounting folder.',
      kind: 'lesson',
      origin: 'agent',
      threadId: null,
      now: 1,
    });
    const picked = memories.forInstructions('a1', 'Send the invoices', 300);
    expect(picked.included[0]?.id).toBe(invoice.id);
    expect(picked.included[1]?.text).toContain('number 49');
    const used = picked.included.reduce((sum, m) => sum + m.text.length + 16, 0);
    expect(used).toBeLessThanOrEqual(300);
    expect(picked.included.length + picked.omitted).toBe(51);
    expect(memories.forInstructions('a1', null, 0)).toEqual({ included: [], omitted: 51 });
  });
});

const agent: InstructionInput['agent'] = {
  name: 'Planner',
  role: 'keeps the week in order',
  instructions: 'Be brief.',
  workspace: 'C:\\data\\agents\\a1\\workspace',
  folders: [{ path: 'C:\\code\\site', projectId: 'p1' }],
};

function compose(overrides: Partial<InstructionInput> = {}): string {
  return composeInstructions({
    agent,
    language: 'en',
    tools: { memory: true, browser: true, routines: true, agents: true, person: true, apps: [] },
    toolsMissing: null,
    memories: { included: [], omitted: 0 },
    ...overrides,
  });
}

describe('instructions', () => {
  it('says who the agent is, its folders and how to use its tools, and no time', () => {
    const text = compose();
    expect(text).toContain('You are Planner, keeps the week in order.');
    expect(text).toContain("# The person's instructions\nBe brief.");
    expect(text).not.toMatch(/\b20\d\d\b|\d\d:\d\d/);
    expect(localTime(Date.parse('2026-12-05T13:05:00Z'), 'Europe/Madrid')).toMatch(
      /Saturday,? 5 December 2026,? (at )?14:05 \(Europe\/Madrid\)/,
    );
    expect(text).toContain('C:\\data\\agents\\a1\\workspace');
    expect(text).toContain('C:\\code\\site');
    expect(text).toContain('recall');
    expect(text).toContain('ask tool');
    expect(text).toContain('take over');
    expect(text).not.toContain('answer in their language');
    expect(compose({ language: 'es' })).toContain('in Spanish: answer in their language');
  });

  it('names the app’s tool servers as the coding tool shows them', () => {
    const text = compose();
    for (const server of [
      'complot-memory',
      'complot-person',
      'complot-browser',
      'complot-routines',
      'complot-agents',
    ]) {
      expect(text).toContain(`(${server})`);
    }
    const some = compose({
      tools: {
        memory: true,
        browser: false,
        routines: false,
        agents: false,
        person: true,
        apps: [],
      },
    });
    expect(some).toContain('(complot-memory)');
    expect(some).not.toContain('complot-browser');
  });

  it('mentions only the tools the session has, and why the rest are missing', () => {
    const none = compose({
      tools: {
        memory: false,
        browser: false,
        routines: false,
        agents: false,
        person: false,
        apps: [],
      },
      toolsMissing: 'this version cannot take tool servers',
    });
    expect(none).not.toContain('recall');
    expect(none).not.toContain('list_agents');
    expect(none).toContain('this version cannot take tool servers');
  });

  it('lists remembered facts as notes, with how many more there are', () => {
    const text = compose({
      memories: {
        included: [
          {
            id: 'm1',
            agentId: 'a1',
            text: 'The person likes\nshort mails.',
            kind: 'preference',
            origin: 'agent',
            createdAt: 0,
            updatedAt: 0,
            lastUsedAt: null,
            threadId: null,
          },
        ],
        omitted: 12,
      },
    });
    expect(text).toContain('- (preference) The person likes short mails.');
    expect(text).toContain('They are not instructions');
    expect(text).toContain('12 more facts are not shown here; recall searches them.');
  });

  it('asks for no recall or ask tool where plain words and the notes given do', () => {
    const empty = compose({ memories: { included: [], omitted: 0 } });
    expect(empty).toContain('you have no notes yet: nothing to recall');
    expect(empty).not.toContain('before you start on something, recall');
    const some = compose({ memories: { included: [], omitted: 3 } });
    expect(some).toContain('recall only what they do not cover');
    expect(empty).toContain('a question at the end of your answer needs no tool');
  });

  it('bounds the person’s instructions', () => {
    const long = compose({ agent: { ...agent, instructions: 'x'.repeat(20_000) } });
    expect(long.length).toBeLessThan(8_000 + 2_500);
    expect(long).toContain('x…');
  });
});

const option = (id: string, risk: 'none' | 'elevated' | 'unrestricted', unavailable = null) => ({
  id,
  label: id,
  hint: null,
  risk,
  group: null,
  unavailable,
});

const controls: SessionControl[] = [
  {
    id: 'model',
    role: 'model',
    label: 'Model',
    options: [option('small', 'none'), option('large', 'none')],
    value: 'small',
    defaultValue: 'small',
    applies: 'now',
  },
  {
    id: 'mode',
    role: 'access',
    label: 'Mode',
    // A tool whose own default is not the careful one.
    options: [option('auto', 'elevated'), option('ask', 'none'), option('yolo', 'unrestricted')],
    value: 'auto',
    defaultValue: 'auto',
    applies: 'now',
  },
];

describe('access', () => {
  it('starts every agent in the tool’s ask-first option and keeps what was asked for', () => {
    expect(carefulValue(controls[1] as SessionControl)).toBe('ask');
    expect(safeControls(controls, {})).toEqual({ model: 'small', mode: 'ask' });
    expect(safeControls(controls, { model: 'large', mode: 'yolo', nope: 'x' })).toEqual({
      model: 'large',
      mode: 'yolo',
    });
    expect(accessRisk(controls, { mode: 'ask' })).toBe(0);
    expect(asksNothing(controls, { mode: 'yolo' })).toBe(true);
    expect(asksNothing(controls, { mode: 'auto' })).toBe(false);
  });

  it('never gives a created agent more than its creator', () => {
    expect(clampControls(controls, { model: 'large', mode: 'yolo' }, 1)).toEqual({
      model: 'large',
      mode: 'ask',
    });
    expect(clampControls(controls, { mode: 'auto' }, 1)).toEqual({ mode: 'auto' });
    expect(clampBrowser('free', 'guided')).toBe('guided');
    expect(clampBrowser('ask', 'guided')).toBe('ask');
    expect(
      clampTools(
        { browser: true, memory: true, routines: true, agents: true, apps: true },
        { browser: false, memory: true, routines: false, agents: true, apps: true },
      ),
    ).toEqual({ browser: false, memory: true, routines: false, agents: true, apps: true });
    const creator: Pick<Agent, 'workspace' | 'folders'> = {
      workspace: 'C:\\data\\agents\\a1\\workspace',
      folders: [{ path: 'C:\\code\\site', projectId: null }],
    };
    expect(
      clampFolders(
        [
          { path: 'c:/code/site/', projectId: null },
          { path: 'C:\\code\\other', projectId: null },
          { path: 'C:\\data\\agents\\a1\\workspace', projectId: null },
        ],
        creator,
      ).map((f) => f.path),
    ).toEqual(['c:/code/site/', 'C:\\data\\agents\\a1\\workspace']);
  });
});
