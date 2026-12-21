import { describe, expect, it, vi } from 'vitest';
import { type GroupRun, MAX_RUNS } from '../../../../shared/code-groups';
import type { SessionControl } from '../../../../shared/sessions';
import { modelName } from '../../composer';
import { controlsMark } from '../controls';
import { RUN_SLOTS, runModelNames } from './names';

// The hooks beside these functions read the host; the functions tested here do not.
vi.mock('../../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../../lib/host', () => ({ host: {} }));

const run = (id: string, model: string | null, threadId: string | null = `t-${id}`): GroupRun => ({
  id,
  threadId,
  providerId: 'opencode',
  model,
  failure: null,
  kept: false,
});

const option = (id: string, label: string) => ({
  id,
  label,
  hint: null,
  risk: 'none' as const,
  group: null,
  unavailable: null,
});

/** OpenCode's model control as it answers, before and after a session told the model's name. */
const modelControl = (label: string): SessionControl => ({
  id: 'model',
  role: 'model',
  label: 'Model',
  options: [option('opencode/deepseek-v4.1-flash-free', label), option('opencode/other', 'Other')],
  value: 'opencode/deepseek-v4.1-flash-free',
  defaultValue: 'opencode/other',
  applies: 'now',
});

describe('a run’s model name', () => {
  it('is the name its thread’s model chip shows, and follows the tool', () => {
    const runs = [run('a', 'DeepSeek V4.1 Flash Free')];
    expect(runModelNames(runs, [[modelControl('DeepSeek V4.1 Flash Free')]]).get('a')).toBe(
      'DeepSeek V4.1 Flash Free',
    );
    // A session told the model's own name: the run reads it, as the chip does.
    const told = [modelControl('DeepSeek V4.1 Flash 1214 Free')];
    expect(runModelNames(runs, [told]).get('a')).toBe('DeepSeek V4.1 Flash 1214 Free');
    expect(runModelNames(runs, [told]).get('a')).toBe(modelName(told));
  });

  it('drops the context window’s size, as the chip does', () => {
    const runs = [run('a', null)];
    expect(runModelNames(runs, [[modelControl('Opus 5.5 [1m]')]]).get('a')).toBe('Opus 5.5');
  });

  it('keeps the starting name until its thread’s controls are read, or with no thread', () => {
    const runs = [run('a', 'Demo Swift'), run('b', 'Demo Deep', null), run('c', null, null)];
    const names = runModelNames(runs, [[], [], []]);
    expect(names.get('a')).toBe('Demo Swift');
    expect(names.get('b')).toBe('Demo Deep');
    expect(names.has('c')).toBe(false);
  });

  it('is absent for a tool with no model control: the run is named by its tool', () => {
    const access: SessionControl = {
      ...modelControl('x'),
      id: 'access',
      role: 'access',
    };
    expect(runModelNames([run('a', 'Old')], [[access]]).has('a')).toBe(false);
  });

  it('has a slot for every run a group can hold', () => {
    expect(RUN_SLOTS).toBeGreaterThanOrEqual(MAX_RUNS);
  });
});

describe('the controls’ mark', () => {
  it('changes with the thread’s state, so a session that opened is read again', () => {
    const provider = { state: 'ready', version: '2.6.5' } as Parameters<typeof controlsMark>[0];
    const thread = (state: 'idle' | 'running') =>
      ({ state }) as unknown as Parameters<typeof controlsMark>[1];
    expect(controlsMark(provider, thread('idle'))).not.toBe(
      controlsMark(provider, thread('running')),
    );
    expect(controlsMark(provider)).toBe(controlsMark(provider, undefined));
  });
});
