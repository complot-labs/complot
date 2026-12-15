import { describe, expect, it } from 'vitest';
import type { ControlOption, SessionControl } from './sessions';
import {
  actionName,
  appAction,
  appActionSpanish,
  appStepSpanish,
  argumentLabelSpanish,
  argumentLines,
  askingOf,
  asWords,
  effortLabel,
  humanize,
  isIdentifier,
  modeLabel,
  modelLabel,
  modelNameFromId,
  planName,
  planWindowName,
  presentControls,
  repeatsAction,
  sentenceCase,
  settledChoice,
  toolWords,
  valueGlyphs,
  withoutFinalPeriod,
} from './wording';

describe('identifiers', () => {
  it('tells an id from words', () => {
    for (const id of [
      'xhigh',
      'acceptEdits',
      'bypassPermissions',
      'seven_day_deep',
      'workspace-write',
      'danger-full-access',
      'on-request',
      'default',
    ]) {
      expect(isIdentifier(id), id).toBe(true);
    }
    for (const words of [
      'Extra high',
      'Accept edits',
      'Auto-review',
      'GPT-5.3-Codex',
      '5-hour',
      'Fable 5.2',
      'Weekly',
      '5h',
      '',
    ]) {
      expect(isIdentifier(words), words).toBe(false);
    }
  });

  it('writes an id as words in sentence case', () => {
    expect(humanize('seven_day_deep')).toBe('Seven day deep');
    expect(humanize('acceptEdits')).toBe('Accept edits');
    expect(humanize('workspace-write')).toBe('Workspace write');
    expect(humanize('danger-full-access')).toBe('Danger full access');
    expect(humanize('xhigh')).toBe('Xhigh');
    expect(humanize('mcp_server_url')).toBe('MCP server URL');
    expect(humanize('HTTPServerError')).toBe('HTTP server error');
  });

  it('leaves words alone, so it can be applied twice', () => {
    for (const text of ['seven_day_deep', 'acceptEdits', 'Extra high', 'GPT-5.3-Codex', '5-hour']) {
      const once = asWords(text);
      expect(asWords(once), text).toBe(once);
    }
    expect(asWords('seven day deep')).toBe('Seven day deep');
    expect(asWords('  low ')).toBe('Low');
    expect(asWords('')).toBe('');
  });
});

describe('sentence case', () => {
  it('lowers every word after the first', () => {
    expect(sentenceCase('Reasoning Effort')).toBe('Reasoning effort');
    expect(sentenceCase('Bypass Permissions')).toBe('Bypass permissions');
    expect(sentenceCase("Don't Ask")).toBe("Don't ask");
    expect(sentenceCase('Always-Approve')).toBe('Always-approve');
    expect(sentenceCase('Read Only')).toBe('Read only');
  });

  it('keeps acronyms, proper names and words with digits', () => {
    expect(sentenceCase('Use The GitHub API')).toBe('Use the GitHub API');
    expect(sentenceCase('Claude Code Settings')).toBe('Claude Code settings');
    expect(sentenceCase('Weekly GPT-5 Limit')).toBe('Weekly GPT-5 limit');
    expect(sentenceCase('OpenCode Agents')).toBe('OpenCode agents');
    expect(sentenceCase('Review Code')).toBe('Review code');
  });

  it('starts again after a full stop', () => {
    expect(sentenceCase('Ask First. Then Run')).toBe('Ask first. Then run');
  });
});

describe('effort levels', () => {
  it('writes the known levels the same way for every tool', () => {
    expect(effortLabel('low')).toBe('Low');
    expect(effortLabel('medium')).toBe('Medium');
    expect(effortLabel('high')).toBe('High');
    expect(effortLabel('xhigh')).toBe('Extra high');
    expect(effortLabel('max')).toBe('Max');
    expect(effortLabel('minimal')).toBe('Minimal');
    expect(effortLabel('none')).toBe('None');
  });

  it('reads a level from the label a tool gave', () => {
    expect(effortLabel('xhigh', 'XHigh')).toBe('Extra high');
    expect(effortLabel('xhigh', 'Extra High')).toBe('Extra high');
    expect(effortLabel('level-4', 'Extra High')).toBe('Extra high');
  });

  it('writes an unknown level as words', () => {
    expect(effortLabel('ultra')).toBe('Ultra');
    expect(effortLabel('think_hard')).toBe('Think hard');
    expect(effortLabel('v2', 'Deep Research')).toBe('Deep research');
  });
});

describe('access modes', () => {
  it("uses each tool's own words", () => {
    expect(modeLabel('claude', 'permissionMode', 'acceptEdits')).toBe('Accept edits');
    expect(modeLabel('claude', 'permissionMode', 'manual')).toBe('Manual');
    expect(modeLabel('claude', 'permissionMode', 'bypassPermissions')).toBe('Bypass permissions');
    expect(modeLabel('claude', 'permissionMode', 'dontAsk')).toBe("Don't ask");
    expect(modeLabel('codex', 'sandbox', 'workspace-write')).toBe('Workspace write');
    expect(modeLabel('codex', 'sandbox', 'danger-full-access')).toBe('Full access');
    expect(modeLabel('codex', 'approvalPolicy', 'on-request')).toBe('On request');
    expect(modeLabel('grok', 'permissionMode', 'always-approve')).toBe('Always approve');
    expect(modeLabel('antigravity', 'permissionMode', 'request-review')).toBe('Request review');
  });

  it('never gives the same word to one tool for two values of a control', () => {
    for (const [tool, controls] of Object.entries(toolWords())) {
      for (const [control, values] of Object.entries(controls)) {
        // One mode listed under two ids by different versions is one word, on purpose.
        const labels = Object.entries(values)
          .filter(([id]) => !(tool === 'claude' && id === 'default'))
          .map(([, label]) => label);
        expect(new Set(labels).size, `${tool}.${control}`).toBe(labels.length);
      }
    }
  });

  it("keeps one tool's word out of another tool's control", () => {
    // `auto` is a classifier-gated mode in one tool and a different thing in another.
    expect(modeLabel('claude', 'permissionMode', 'auto')).toBe('Auto');
    expect(modeLabel('grok', 'permissionMode', 'auto')).toBe('Auto-review');
  });

  it('writes a value without an entry as words, from the label or the id', () => {
    expect(modeLabel('other', 'mode', 'workspace-write')).toBe('Workspace write');
    expect(modeLabel('other', 'mode', 'full', 'Full Access')).toBe('Full access');
    expect(modeLabel('claude', 'permissionMode', 'somethingNew')).toBe('Something new');
  });

  it('writes every known word in sentence case with no identifier left', () => {
    for (const controls of Object.values(toolWords())) {
      for (const values of Object.values(controls)) {
        for (const label of Object.values(values)) {
          expect(isIdentifier(label), label).toBe(false);
          expect(label, label).toMatch(/^\p{Lu}/u);
          expect(sentenceCase(label), label).toBe(label);
        }
      }
    }
  });
});

describe('model names', () => {
  it("keeps the tool's display name untouched", () => {
    expect(modelLabel('claude-fable-5-2', 'Fable 5.2')).toBe('Fable 5.2');
    expect(modelLabel('gpt-5.6-luna', 'GPT-5.6-Luna')).toBe('GPT-5.6-Luna');
    expect(modelLabel('grok-4.7-fast', 'Grok 4.7 Fast')).toBe('Grok 4.7 Fast');
  });

  it('keeps the display names each tool wrote (recorded from the tools)', () => {
    // Claude Code 2.1: `displayName` of its model list at start.
    expect(modelLabel('claude-opus-5-5', 'Opus 5.5')).toBe('Opus 5.5');
    // Codex 0.177.4: `displayName` of the app-server's `model/list`.
    expect(modelLabel('gpt-6.3-astra', 'GPT-6.3-Astra')).toBe('GPT-6.3-Astra');
    expect(modelLabel('gpt-6.1-terra', 'GPT-6.1 Terra')).toBe('GPT-6.1 Terra');
    // Grok: `name` of the session's `availableModels`.
    expect(modelLabel('grok-4.7-build-fast', 'Grok 4.7 Fast')).toBe('Grok 4.7 Fast');
    // Antigravity: the name `agy models` prints after the id.
    expect(modelLabel('gemini-4-neon', 'Gemini 4 Neon')).toBe('Gemini 4 Neon');
    // OpenCode 1: `name` of `models --verbose`; OpenCode 2: a session's model option.
    expect(modelLabel('opencode/big-pickle', 'Big Pickle')).toBe('Big Pickle');
    expect(modelLabel('opencode/hy4-flash-free', 'Hy4 flash Free')).toBe('Hy4 flash Free');
    expect(modelLabel('opencode/mimo-v2.6-flash-free', 'MiMo-V2.6-Flash Free')).toBe(
      'MiMo-V2.6-Flash Free',
    );
  });

  it('writes a name properly when a tool gave its id or small letters', () => {
    // OpenCode 2.5.1's `models` prints ids alone, before any session named them.
    expect(modelLabel('opencode/muse-ember-1.1-free', 'muse-ember-1.1-free')).toBe(
      'Muse Ember 1.1 Free',
    );
    expect(modelLabel('opencode/big-pickle', 'big-pickle')).toBe('Big Pickle');
    expect(modelLabel('opencode/deepseek-v4.1-flash-free', null)).toBe(
      'DeepSeek V4.1 Flash Free',
    );
    expect(modelLabel('opencode/nemotron-3.5-super-vl-free', 'nemotron-3.5-super-vl-free')).toBe(
      'Nemotron 3.5 Super VL Free',
    );
    expect(modelLabel('opencode/subq-savant-1.4-free', 'subq-savant-1.4-free')).toBe(
      'SubQ Savant 1.4 Free',
    );
    expect(modelLabel('opencode/hy4-flash-free', 'hy4-flash-free')).toBe('Hy4 Flash Free');
    // Codex writes some names in small letters; Cursor may print an id with no name.
    expect(modelLabel('gpt-5.3-codex', 'gpt-5.3-codex')).toBe('GPT-5.3-Codex');
    expect(modelLabel('gpt-5.3-codex-mini', null)).toBe('GPT-5.3-Codex-Mini');
    expect(modelLabel('auto', 'auto')).toBe('Auto');
    // A turn's model, known by its id alone: the date stays, nothing is rounded.
    expect(modelLabel('claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001')).toBe(
      'Claude Haiku 4.5 20251001',
    );
    expect(modelNameFromId('grok-code-fast-1')).toBe('Grok Code Fast 1');
    expect(modelNameFromId('provider/gemini-2-5-pro')).toBe('Gemini 2.5 Pro');
    expect(modelNameFromId('claude-fable-5-2[1m]')).toBe('Claude Fable 5.2 [1m]');
    expect(modelNameFromId('o4-mini')).toBe('o4 Mini');
    expect(modelNameFromId('qwen3-coder-30b-a3b')).toBe('Qwen3 Coder 30B A3B');
    expect(modelNameFromId('mixtral-8x7b')).toBe('Mixtral 8x7B');
    expect(modelNameFromId('glm-4.6')).toBe('GLM 4.6');
    expect(modelNameFromId('gpt-oss-120b')).toBe('GPT-OSS-120B');
  });
});

const option = (
  id: string,
  label: string,
  risk: ControlOption['risk'] = 'none',
): ControlOption => ({
  id,
  label,
  hint: null,
  risk,
  group: null,
  unavailable: null,
});

const control = (
  id: string,
  role: SessionControl['role'],
  label: string,
  options: ControlOption[],
): SessionControl => ({
  id,
  role,
  label,
  options,
  value: options[0]?.id ?? '',
  defaultValue: options[0]?.id ?? '',
  applies: 'now',
});

describe('controls', () => {
  const raw: SessionControl[] = [
    control('model', 'model', 'Model', [
      option('claude-fable-5-2', 'Fable 5.2'),
      option('gpt-5.3-codex', 'gpt-5.3-codex'),
    ]),
    control('effort', 'effort', 'Reasoning Effort', [
      option('low', 'low'),
      option('xhigh', 'xhigh'),
      option('max', 'max'),
    ]),
    control('permissionMode', 'access', 'Permission mode', [
      option('manual', 'manual'),
      option('acceptEdits', 'acceptEdits', 'elevated'),
      option('bypassPermissions', 'bypassPermissions', 'unrestricted'),
    ]),
    control('agent', 'other', 'Agent', [
      option('build', 'build'),
      option('my-reviewer', 'my-reviewer'),
    ]),
  ];

  it('writes every noun and value, and changes nothing else', () => {
    const shown = presentControls('claude', raw);
    expect(shown.map((entry) => entry.label)).toEqual([
      'Model',
      'Reasoning effort',
      'Permission mode',
      'Agent',
    ]);
    expect(shown.map((entry) => entry.options.map((entry) => entry.label))).toEqual([
      ['Fable 5.2', 'GPT-5.3-Codex'],
      ['Low', 'Extra high', 'Max'],
      ['Manual', 'Accept edits', 'Bypass permissions'],
      ['Build', 'My reviewer'],
    ]);
    expect(shown.map((entry) => entry.options.map((entry) => entry.id))).toEqual(
      raw.map((entry) => entry.options.map((entry) => entry.id)),
    );
    expect(shown.map((entry) => entry.value)).toEqual(raw.map((entry) => entry.value));
    expect(shown[2]?.options.map((entry) => entry.risk)).toEqual([
      'none',
      'elevated',
      'unrestricted',
    ]);
  });

  it('can be applied at every boundary: twice gives the same', () => {
    const once = presentControls('claude', raw);
    expect(presentControls('claude', once)).toEqual(once);
  });

  it('leaves no identifier in anything it returns', () => {
    for (const entry of presentControls('claude', raw)) {
      expect(isIdentifier(entry.label), entry.label).toBe(false);
      for (const value of entry.options) expect(isIdentifier(value.label), value.label).toBe(false);
    }
  });
});

describe('plan windows', () => {
  const name = (id: string, label = '') => planWindowName({ id, label });

  it('reads the length from an id', () => {
    expect(name('five_hour')).toMatchObject({ span: { unit: 'hour', count: 5 }, scope: null });
    expect(name('seven_day')).toMatchObject({ span: { unit: 'weekly' }, scope: null });
    expect(name('daily')).toMatchObject({ span: { unit: 'daily' }, scope: null });
    expect(name('thirty_day')).toMatchObject({ span: { unit: 'monthly' }, scope: null });
  });

  it('reads what the window is for', () => {
    expect(name('seven_day_deep')).toMatchObject({ span: { unit: 'weekly' }, scope: 'Deep' });
    expect(name('seven_day_opus_4')).toMatchObject({ span: { unit: 'weekly' }, scope: 'Opus 4' });
    expect(name('five_hour_limit')).toMatchObject({
      span: { unit: 'hour', count: 5 },
      scope: null,
    });
  });

  it("reads a tool's short label", () => {
    expect(name('primary', '5h')).toMatchObject({ span: { unit: 'hour', count: 5 }, scope: null });
    expect(name('secondary', 'Weekly')).toMatchObject({ span: { unit: 'weekly' }, scope: null });
    expect(name('x', '30m')).toMatchObject({ span: { unit: 'minute', count: 30 } });
    expect(name('x', '3d')).toMatchObject({ span: { unit: 'day', count: 3 } });
    expect(name('x', '5-hour')).toMatchObject({ span: { unit: 'hour', count: 5 } });
    expect(name('bucket.primary', 'GPT-5.3-Codex-Spark 5h')).toMatchObject({
      span: { unit: 'hour', count: 5 },
      scope: 'GPT-5.3-Codex-Spark',
    });
    expect(name('bucket.primary', 'codex_other Weekly')).toMatchObject({
      span: { unit: 'weekly' },
      scope: 'Codex other',
    });
  });

  it('reads what a window counts when the tool says it counts credits', () => {
    expect(name('primary', 'Monthly credits')).toEqual({
      span: { unit: 'monthly' },
      scope: null,
      plain: 'Monthly credits',
      measure: 'credits',
    });
    expect(name('x', 'Monthly credit limit')).toMatchObject({
      span: { unit: 'monthly' },
      scope: null,
      measure: 'credits',
    });
    expect(name('primary', 'Monthly')).not.toHaveProperty('measure');
    // Without a length there is nothing to count against: the name stays plain words.
    expect(name('credits')).toEqual({ span: null, scope: null, plain: 'Credits' });
  });

  it('still reads as words when nothing says how long it lasts', () => {
    expect(name('overage_pool')).toEqual({ span: null, scope: null, plain: 'Overage pool' });
    expect(name('x', 'Spend cap')).toEqual({ span: null, scope: null, plain: 'Spend cap' });
  });
});

describe('plan names', () => {
  it('keeps a plan the tool names and writes an id as words', () => {
    expect(planName('X Premium')).toBe('X Premium');
    expect(planName('Pro')).toBe('Pro');
    expect(planName('free')).toBe('Free');
    expect(planName('edu_plus')).toBe('Edu plus');
    expect(planName('  ')).toBe('');
  });

  it("uses the tool's own name for an id when it has one", () => {
    expect(planName('edu_plus', { edu_plus: 'Edu Plus' })).toBe('Edu Plus');
    expect(planName('FREE', { free: 'Free' })).toBe('Free');
  });
});

describe('a line that something follows', () => {
  it('loses the final period of one sentence and keeps those of two', () => {
    expect(withoutFinalPeriod('The usage limit was reached.')).toBe('The usage limit was reached');
    expect(withoutFinalPeriod('The limit was reached. Try later.')).toBe(
      'The limit was reached. Try later.',
    );
    expect(withoutFinalPeriod('Wait…')).toBe('Wait…');
    expect(withoutFinalPeriod('Working...')).toBe('Working...');
    expect(withoutFinalPeriod('No period')).toBe('No period');
  });
});

describe('the name of an action in a step row', () => {
  it('keeps a tool’s own names and turns ids into words', () => {
    expect(actionName('Read')).toBe('Read');
    expect(actionName('WebFetch')).toBe('WebFetch');
    expect(actionName('browser_open')).toBe('Browser open');
    expect(actionName('apply-patch')).toBe('Apply patch');
    expect(actionName('shell')).toBe('Shell');
    expect(actionName('mcp__files__read_text')).toBe('Files: read text');
    expect(actionName('mcp__dev-browser__open')).toBe('Dev browser: open');
    expect(actionName('dev-browser.ask_person')).toBe('Dev browser: ask person');
    expect(actionName('app-fastmail.send_mail')).toBe('Fastmail: send mail');
    expect(actionName('mcp__app-sentry__search_issues')).toBe('Sentry: search issues');
  });

  it('knows a target that only repeats the action', () => {
    expect(repeatsAction('dev-browser.ask_person', 'ask_person')).toBe(true);
    expect(repeatsAction('mcp__files__read_text', 'Read text')).toBe(true);
    expect(repeatsAction('browser_open', 'browser_open')).toBe(true);
    expect(repeatsAction('Read', 'src/greet.ts')).toBe(false);
    expect(repeatsAction('Bash', 'npm test')).toBe(false);
    expect(repeatsAction('dev-browser.navigate', 'http://localhost:5173/')).toBe(false);
    expect(repeatsAction('Read', '')).toBe(false);
  });
});

describe('the glyph of a value', () => {
  const glyphsOf = (providerId: string, held: SessionControl): Record<string, string> =>
    Object.fromEntries(valueGlyphs(providerId, held));

  it('says what a mode does to asking, by the tool that owns it', () => {
    expect(askingOf('claude', 'permissionMode', 'manual')).toBe('asks');
    expect(askingOf('claude', 'permissionMode', 'acceptEdits')).toBe('edits');
    expect(askingOf('claude', 'permissionMode', 'plan')).toBe('plans');
    expect(askingOf('claude', 'permissionMode', 'auto')).toBe('decides');
    expect(askingOf('claude', 'permissionMode', 'bypassPermissions')).toBe('never');
    expect(askingOf('codex', 'approvalPolicy', 'on-request')).toBe('decides');
    expect(askingOf('grok', 'permissionMode', 'always-approve')).toBe('never');
    expect(askingOf('antigravity', 'permissionMode', 'request-review')).toBe('asks');
    // The same id is another tool's word: nothing is carried across.
    expect(askingOf('codex', 'permissionMode', 'plan')).toBeNull();
    expect(askingOf('a-new-tool', 'permissionMode', 'auto')).toBeNull();
  });

  it('gives no glyph to a value that is none of the five', () => {
    expect(askingOf('claude', 'permissionMode', 'dontAsk')).toBeNull();
    expect(askingOf('codex', 'approvalPolicy', 'on-failure')).toBeNull();
    expect(askingOf('codex', 'sandbox', 'read-only')).toBeNull();
    expect(askingOf('codex', 'sandbox', 'workspace-write')).toBeNull();
    expect(askingOf('opencode', 'permissionMode', 'config')).toBeNull();
  });

  it("lets the tool's own mark decide which value never asks", () => {
    // Marked without limits: drawn as that, whatever the table or the name says.
    expect(askingOf('codex', 'sandbox', 'danger-full-access', 'unrestricted')).toBe('never');
    expect(askingOf('claude', 'permissionMode', 'manual', 'unrestricted')).toBe('never');
    expect(askingOf('a-new-tool', 'mode', 'anything', 'unrestricted')).toBe('never');
    // Not marked: never drawn as the value that stops asking.
    expect(askingOf('claude', 'permissionMode', 'bypassPermissions', 'none')).toBeNull();
    expect(askingOf('grok', 'permissionMode', 'always-approve', 'elevated')).toBeNull();
    // A careful value keeps its glyph under any other mark.
    expect(askingOf('claude', 'permissionMode', 'acceptEdits', 'elevated')).toBe('edits');
  });

  it('draws the rows of an access menu', () => {
    const modes = control('permissionMode', 'access', 'Permission mode', [
      option('manual', 'Manual'),
      option('acceptEdits', 'Accept edits', 'elevated'),
      option('plan', 'Plan'),
      option('auto', 'Auto', 'elevated'),
      option('dontAsk', "Don't ask"),
      option('bypassPermissions', 'Bypass permissions', 'unrestricted'),
    ]);
    expect(glyphsOf('claude', modes)).toEqual({
      manual: 'hand',
      acceptEdits: 'pencil',
      plan: 'list-checks',
      auto: 'sparkles',
      bypassPermissions: 'zap',
    });
    const sandbox = control('sandbox', 'access', 'Sandbox', [
      option('read-only', 'Read only'),
      option('workspace-write', 'Workspace write'),
      option('danger-full-access', 'Full access', 'unrestricted'),
    ]);
    expect(glyphsOf('codex', sandbox)).toEqual({ 'danger-full-access': 'zap' });
    // The words are not touched by any of this.
    expect(modes.options.map((entry) => entry.label)).toContain("Don't ask");
  });

  it('gives none to a model, an effort level or any other control', () => {
    const models = control('model', 'model', 'Model', [option('a', 'A'), option('b', 'B')]);
    expect(glyphsOf('claude', models)).toEqual({});
    const agent = control('agent', 'other', 'Agent', [
      option('plan', 'Plan'),
      option('build', 'Build'),
    ]);
    expect(glyphsOf('opencode', agent)).toEqual({});
    // An effort level does nothing to asking.
    const effort = control('effort', 'effort', 'Effort', [
      option('low', 'Low'),
      option('high', 'High'),
    ]);
    expect(glyphsOf('claude', effort)).toEqual({});
  });
});

describe('a choice once it was taken', () => {
  it('turns the verb to the past and keeps the rest', () => {
    expect(settledChoice('Allow')).toBe('Allowed');
    expect(settledChoice('Allow for this session')).toBe('Allowed for this session');
    expect(settledChoice('Allow in this thread')).toBe('Allowed in this thread');
    expect(settledChoice('Always allow npm run *')).toBe('Always allowed npm run *');
    expect(settledChoice('Always allow on this site')).toBe('Always allowed on this site');
    expect(settledChoice('Always block example.com')).toBe('Always blocked example.com');
    expect(settledChoice('Allow and switch to Accept edits')).toBe(
      'Allowed and switched to Accept edits',
    );
    expect(settledChoice('Deny')).toBe('Denied');
    expect(settledChoice('Deny and stop')).toBe('Denied and stopped');
    expect(settledChoice('Start')).toBe('Started');
    expect(settledChoice('Keep planning')).toBe('Kept planning');
    expect(settledChoice('Not now')).toBe('Left for later');
  });

  it('does the same in Spanish', () => {
    expect(settledChoice('Permitir')).toBe('Permitido');
    expect(settledChoice('Permitir en esta sesión')).toBe('Permitido en esta sesión');
    expect(settledChoice('Permitir siempre el acceso a C:/work')).toBe(
      'Permitido siempre el acceso a C:/work',
    );
    expect(settledChoice('Permitir y cambiar a Accept edits')).toBe(
      'Permitido y cambiado a Accept edits',
    );
    expect(settledChoice('Denegar y detener')).toBe('Denegado y detenido');
    expect(settledChoice('Seguir planificando')).toBe('Se siguió planificando');
    expect(settledChoice('Ahora no')).toBe('Dejado para después');
  });

  it("leaves a tool's own sentence alone", () => {
    expect(settledChoice('Yes, and do not ask again')).toBeNull();
    expect(settledChoice('Allowance')).toBeNull();
    expect(settledChoice('Denying')).toBeNull();
    expect(settledChoice('')).toBeNull();
  });
});

describe('an app action asking first', () => {
  it('reads as what will happen, in the app’s own words', () => {
    expect(appAction('send_mail')).toEqual({ words: 'send mail', verb: true });
    expect(appAction('deleteEvent')).toEqual({ words: 'delete event', verb: true });
    expect(appAction('mail_settings')).toEqual({ words: 'mail settings', verb: false });
    expect(appAction('send_html_mail')).toEqual({ words: 'send HTML mail', verb: true });
  });

  it('shows the arguments as labelled lines, never as code', () => {
    const words = { yes: 'Yes', no: 'No' };
    const body = 'x'.repeat(5000);
    const { lines, hidden } = argumentLines(
      {
        to: ['ana@example.com', 'bo@example.com'],
        cc: [],
        subject: 'Invoice March',
        html_body: body,
        urgent: true,
        reply_to: { name: 'Ana', email: 'ana@example.com' },
        attachments: [{ name: 'a.pdf', size: 12 }],
        draft_id: null,
      },
      words,
    );
    expect(hidden).toBe(0);
    expect(lines.map((line) => line.label)).toEqual([
      'To',
      'Subject',
      'HTML body',
      'Urgent',
      'Reply to · name',
      'Reply to · email',
      'Attachments',
    ]);
    expect(lines[0]?.value).toBe('ana@example.com, bo@example.com');
    expect(lines[2]?.value).toHaveLength(4001);
    expect(lines[2]?.value.endsWith('…')).toBe(true);
    expect(lines[3]?.value).toBe('Yes');
    expect(lines[6]?.value).toBe('a.pdf · 12');
    // Nothing reads as JSON.
    for (const line of lines) expect(line.value).not.toMatch(/[{}"]/);
  });

  it('keeps the card short when a tool takes many arguments', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`field_${i}`, `v${i}`]));
    const { lines, hidden } = argumentLines(many, { yes: 'Yes', no: 'No' });
    expect(lines).toHaveLength(24);
    expect(hidden).toBe(6);
    expect(argumentLines(null, { yes: 'Yes', no: 'No' })).toEqual({ lines: [], hidden: 0 });
  });
});

describe('an app’s action on a Spanish screen', () => {
  it('says a known verb and noun in Spanish, and nothing it would have to guess', () => {
    expect(appActionSpanish('send_mail')).toBe('enviar correo');
    expect(appActionSpanish('createTask')).toBe('crear una tarea');
    expect(appActionSpanish('archive')).toBe('archivar');
    // A word the tables do not know, or more than a verb and a noun: no Spanish is made up.
    expect(appActionSpanish('send_fax')).toBeNull();
    expect(appActionSpanish('list_unread_mail_threads')).toBeNull();
    expect(appActionSpanish('frobnicate')).toBeNull();
  });

  it('names a connected app’s step, and only a connected app’s', () => {
    expect(appStepSpanish('app-fastmail.send_mail')).toBe('Fastmail: enviar correo');
    expect(appStepSpanish('mcp__app-fastmail__send_mail')).toBe('Fastmail: enviar correo');
    expect(appStepSpanish('app-fastmail.send_fax')).toBeNull();
    expect(appStepSpanish('complot-browser.type')).toBeNull();
  });

  it('labels the arguments in Spanish, in words where the table has none', () => {
    const { lines } = argumentLines(
      {
        to: 'billing@client.example',
        subject: 'Re: Factura 2041',
        body: 'Pagada hoy.',
        ref_code: 'x',
      },
      { yes: 'Sí', no: 'No' },
      argumentLabelSpanish,
    );
    expect(lines.map((line) => line.label)).toEqual(['Para', 'Asunto', 'Mensaje', 'Ref code']);
    expect(argumentLabelSpanish('replyTo')).toBe('Responder a');
  });
});
