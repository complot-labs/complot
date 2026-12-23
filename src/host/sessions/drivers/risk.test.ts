import { describe, expect, it } from 'vitest';
import type { SessionControl } from '../../../shared/sessions';
import { type AgyCatalog, buildControls as agyControls } from './antigravity/controls';
import { catalogFrom, controlsFor, toolSettingsFrom } from './claude/catalog';
import { claudeStrings } from './claude/strings';
import type { OpenCodeAgent } from './opencode/catalog';
import { buildControls as openCodeControls } from './opencode/controls';
import { openCodeStrings } from './opencode/strings';

/** What a value of the access control does to asking, and whether that is known or a guess. */
const access = (controls: readonly SessionControl[]): Record<string, string> =>
  Object.fromEntries(
    (controls.find(({ role }) => role === 'access')?.options ?? []).map(
      ({ id, risk, riskUnknown }) => [id, riskUnknown === true ? `${risk}, a guess` : risk],
    ),
  );

describe('a risk nobody could read is said to be a guess', () => {
  it('OpenCode’s own settings, until its agents and their rules are read', () => {
    const agent = (name: string, rules: OpenCodeAgent['rules']): OpenCodeAgent => ({
      name,
      kind: 'primary',
      rules,
    });
    const every = (action: string) => [{ permission: '*', pattern: '*', action }];
    const of = (agents: readonly OpenCodeAgent[] | null, name = 'build'): string | undefined => {
      const catalog =
        agents === null
          ? null
          : {
              models: [],
              agents,
              currentModel: null,
              providers: {},
              agentHints: {},
              offeredAgents: null,
            };
      return access(openCodeControls(catalog, { agent: name }, openCodeStrings.en)).config;
    };
    expect(of(null)).toBe('elevated, a guess');
    expect(of([])).toBe('elevated, a guess');
    // Listed, but its rules could not be read: what has no rule is done without asking.
    expect(of([agent('build', [])])).toBe('none, a guess');
    expect(of([agent('build', every('allow'))])).toBe('unrestricted');
    expect(of([agent('build', every('ask'))])).toBe('none');
    const some = [{ permission: 'edit', pattern: '*', action: 'deny' }];
    expect(of([agent('build', some)])).toBe('none, a guess');
  });

  it('a mode of Claude Code or of Antigravity the app never met', () => {
    const catalog = catalogFrom(
      '9.0.0',
      [],
      ['manual', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions', 'yes'],
    );
    const settings = toolSettingsFrom({ skipDangerousModePermissionPrompt: true });
    expect(access(controlsFor(catalog, settings, {}, claudeStrings.en))).toEqual({
      manual: 'none',
      acceptEdits: 'elevated',
      plan: 'none',
      auto: 'elevated',
      dontAsk: 'none',
      bypassPermissions: 'unrestricted',
      yes: 'none, a guess',
    });
    const agy: AgyCatalog = {
      features: {
        version: '9.0.0',
        modes: ['accept-edits', 'auto', 'plan', 'turbo'],
        efforts: [],
        streamJson: true,
        conversation: true,
        addDir: true,
        skipPermissions: 'Skip them',
        usage: true,
      },
      models: [],
      unavailable: {},
    };
    const words = { model: 'Model', mode: 'Mode', effort: 'Effort', requestReviewHint: '' };
    expect(access(agyControls(agy, {}, words))).toEqual({
      'request-review': 'none',
      'accept-edits': 'elevated',
      auto: 'elevated',
      plan: 'none',
      turbo: 'elevated, a guess',
      'dangerously-skip-permissions': 'unrestricted',
    });
  });
});
