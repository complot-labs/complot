import { describe, expect, it } from 'vitest';
import type { ControlOption, SessionControl } from './sessions';
import {
  actionName,
  asWords,
  effortLabel,
  humanize,
  isIdentifier,
  modeLabel,
  modelLabel,
  modelNameFromId,
  planWindowName,
  presentControls,
  repeatsAction,
  sentenceCase,
  toolWords,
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

  it('makes a name from the id when the id is all there is', () => {
    expect(modelLabel('claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001')).toBe(
      'Claude Haiku 4.5',
    );
    expect(modelLabel('gpt-5.3-codex', 'gpt-5.3-codex')).toBe('GPT-5.3-Codex');
    expect(modelLabel('gpt-5.3-codex-mini', null)).toBe('GPT-5.3-Codex-Mini');
    expect(modelNameFromId('grok-code-fast-1')).toBe('Grok Code Fast 1');
    expect(modelNameFromId('provider/gemini-2-5-pro')).toBe('Gemini 2.5 Pro');
    expect(modelNameFromId('claude-fable-5-2[1m]')).toBe('Claude Fable 5.2 [1m]');
    expect(modelNameFromId('o4-mini')).toBe('o4 Mini');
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

  it('still reads as words when nothing says how long it lasts', () => {
    expect(name('overage_pool')).toEqual({ span: null, scope: null, plain: 'Overage pool' });
    expect(name('x', 'Spend cap')).toEqual({ span: null, scope: null, plain: 'Spend cap' });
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
