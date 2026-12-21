/** Finding the tool, probing it, its controls and the per-session configuration. */

import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildControls, resolveValues } from './controls.ts';
import { resolveExecutable } from './executable.ts';
import type { CodexDriver } from './index.ts';
import type { Model } from './protocol.ts';
import { loadFixture } from './replay.ts';
import { buildInput, sandboxPolicyFor, sessionConfig, TOOL_SERVER_TIMEOUT_SEC } from './session.ts';
import { codexStrings } from './strings.ts';
import { Collector, replayDriver } from './test-support.ts';

let driver: CodexDriver | null = null;
afterEach(async () => {
  await driver?.dispose();
  driver = null;
});

/** The tool's real answers to `model/list` and `config/read` from a recording. */
function recordedCatalog(): { models: Model[]; defaults: { model: string; effort: string } } {
  const session = loadFixture('one-word').filter((entry) => entry.conn === 2);
  const answer = (method: string) => {
    const request = session.find((entry) => entry.dir === 'out' && entry.msg.method === method);
    return session.find(
      (entry) =>
        entry.dir === 'in' && entry.msg.method === undefined && entry.msg.id === request?.msg.id,
    )?.msg.result as Record<string, unknown>;
  };
  const config = (
    answer('config/read') as { config: { model: string; model_reasoning_effort: string } }
  ).config;
  return {
    models: (answer('model/list') as { data: Model[] }).data,
    defaults: { model: config.model, effort: config.model_reasoning_effort },
  };
}

describe('probe', () => {
  it('reports the version, the plan and what this version can do', async () => {
    const replayed = replayDriver(loadFixture('one-word'));
    driver = replayed.driver;
    const status = await driver.probe();
    expect(status).toMatchObject({
      state: 'ready',
      reason: null,
      version: '0.172.0',
      // Codex reports the plan as `free`; the tool's own name for it is "Free".
      account: { label: 'masked', plan: 'Free' },
    });
    expect([...status.capabilities].sort()).toEqual(
      [
        'approvals',
        'fork',
        'images',
        'instructions',
        'interrupt',
        'limits',
        'questions',
        'resume',
        'steer',
        'tools',
      ].sort(),
    );
    expect(status.missing).toEqual({});
  });

  it('says the tool is not installed when nothing is found', async () => {
    const replayed = replayDriver([], { executableOverride: join('Z:', 'nowhere', 'codex.exe') });
    driver = replayed.driver;
    const status = await driver.probe();
    expect(status.state).toBe('notInstalled');
    expect(status.reason).toContain('nowhere');
  });
});

describe('controls', () => {
  it('offers the visible models by display name and the efforts the model lists', () => {
    const { models, defaults } = recordedCatalog();
    const controls = buildControls(models, defaults, {}, codexStrings.en);
    const [model, effort, approval, sandbox] = controls;
    expect(model?.label).toBe('Model');
    expect(model?.options.map((option) => [option.id, option.label])).toEqual([
      ['gpt-6-luna', 'GPT-6-Luna'],
      ['gpt-5.6-luna', 'GPT-5.6-Luna'],
    ]);
    // The configured model is not in the tool's list, so the tool's own default is used.
    expect(model?.value).toBe('gpt-6-luna');
    expect(effort?.label).toBe('Reasoning effort');
    expect(effort?.options.map((option) => option.label)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(effort?.value).toBe('xhigh');
    expect(approval?.label).toBe('Approval policy');
    expect(approval?.options.map((option) => [option.id, option.risk])).toEqual([
      ['untrusted', 'none'],
      ['on-request', 'elevated'],
      ['never', 'unrestricted'],
    ]);
    expect(approval?.value).toBe('untrusted');
    expect(sandbox?.label).toBe('Sandbox');
    expect(sandbox?.options.map((option) => [option.id, option.risk])).toEqual([
      ['read-only', 'none'],
      ['workspace-write', 'none'],
      ['danger-full-access', 'unrestricted'],
    ]);
    expect(sandbox?.value).toBe('workspace-write');
    expect(controls.every((control) => control.applies === 'nextTurn')).toBe(true);
  });

  it('names its controls in the interface language; the values keep the words of the tool', () => {
    const { models, defaults } = recordedCatalog();
    const es = buildControls(models, defaults, {}, codexStrings.es);
    expect(es.map((control) => control.label)).toEqual([
      'Modelo',
      'Esfuerzo de razonamiento',
      'Política de aprobación',
      'Sandbox',
    ]);
    const en = buildControls(models, defaults, {}, codexStrings.en);
    expect(es.map((control) => control.options.map((option) => option.label))).toEqual(
      en.map((control) => control.options.map((option) => option.label)),
    );
  });

  it('never resolves to a value the tool did not list', () => {
    const { models, defaults } = recordedCatalog();
    expect(
      resolveValues(models, defaults, {
        model: 'gpt-reserve',
        effort: 'ultra',
        approvalPolicy: 'always',
        sandbox: 'none',
      }),
    ).toEqual({
      model: 'gpt-6-luna',
      effort: 'xhigh',
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
    });
  });

  it('offers a hidden model when the person’s configuration selects it', () => {
    const { models } = recordedCatalog();
    const controls = buildControls(
      models,
      { model: 'gpt-5.6-terra', effort: null },
      {},
      codexStrings.en,
    );
    expect(controls[0]?.value).toBe('gpt-5.6-terra');
    expect(controls[1]?.options.map((option) => option.id)).toContain('ultra');
  });
});

describe('finding the tool', () => {
  const npm = join('C:', 'Users', 'person', 'AppData', 'Roaming', 'npm');
  const vendor = join(
    npm,
    'node_modules',
    '@openai',
    'codex',
    'node_modules',
    '@openai',
    'codex-win32-x64',
    'vendor',
    'x86_64-pc-windows-msvc',
    'bin',
    'codex.exe',
  );
  const base = { platform: 'win32' as const, arch: 'x64', realpath: (path: string) => path };

  it('starts the real executable inside the npm package, not its launcher', () => {
    const files = new Set([join(npm, 'codex.cmd'), vendor]);
    const found = resolveExecutable({
      ...base,
      override: null,
      env: { PATH: [join('C:', 'Windows'), npm].join(delimiter) },
      isFile: (path) => files.has(path),
    });
    expect(found?.path).toBe(vendor);
    expect(found?.env.CODEX_MANAGED_BY_NPM).toBe('1');
  });

  it('puts the person’s override first, and maps a launcher override to its executable', () => {
    const own = join('D:', 'tools', 'codex.exe');
    const files = new Set([own, vendor, join(npm, 'codex.cmd')]);
    const isFile = (path: string) => files.has(path);
    expect(resolveExecutable({ ...base, override: own, env: {}, isFile })?.path).toBe(own);
    expect(
      resolveExecutable({ ...base, override: join(npm, 'codex.cmd'), env: {}, isFile })?.path,
    ).toBe(vendor);
    expect(
      resolveExecutable({ ...base, override: join('D:', 'missing.exe'), env: {}, isFile }),
    ).toBeNull();
  });

  it('falls back to a codex.exe on the PATH', () => {
    const exe = join('D:', 'bin', 'codex.exe');
    const found = resolveExecutable({
      ...base,
      override: null,
      env: { PATH: join('D:', 'bin') },
      isFile: (path) => path === exe,
    });
    expect(found).toEqual({ path: exe, env: {} });
  });
});

describe('session configuration', () => {
  it('passes tool servers through per-session overrides, secrets through the environment', () => {
    const seen = new Collector();
    const { config, env } = sessionConfig(
      seen.options({
        additionalDirectories: [join('D:', 'shared')],
        toolServers: [
          {
            name: 'complot tools',
            url: 'http://127.0.0.1:4000/mcp',
            headers: { Authorization: 'Bearer abc123', 'X-Pane': 'p1' },
          },
        ],
      }),
    );
    expect(config).toEqual({
      'sandbox_workspace_write.writable_roots': [join('D:', 'shared')],
      'mcp_servers.complot_tools': {
        url: 'http://127.0.0.1:4000/mcp',
        bearer_token_env_var: 'COMPLOT_TOOL_SERVER_0_TOKEN',
        env_http_headers: { 'X-Pane': 'COMPLOT_TOOL_SERVER_0_HEADER_0' },
        // A call may wait on the person; the tool's own default (60 s) would cut it off.
        tool_timeout_sec: TOOL_SERVER_TIMEOUT_SEC,
      },
    });
    expect(TOOL_SERVER_TIMEOUT_SEC).toBeGreaterThanOrEqual(600);
    expect(env).toEqual({
      COMPLOT_TOOL_SERVER_0_TOKEN: 'abc123',
      COMPLOT_TOOL_SERVER_0_HEADER_0: 'p1',
    });
    expect(JSON.stringify(config)).not.toContain('abc123');
  });

  it('approves the app’s own servers by their own config field, and only those', () => {
    const seen = new Collector();
    const { config } = sessionConfig(
      seen.options({
        controls: { approvalPolicy: 'untrusted' },
        toolServers: [
          {
            name: 'complot-memory',
            url: 'http://127.0.0.1:4000/mcp/memory',
            headers: { Authorization: 'Bearer abc123' },
            own: true,
          },
          { name: 'app-notes', url: 'https://notes.example/mcp', headers: {} },
        ],
      }),
    );
    // `default_tools_approval_mode` is a field of the installed tool's server
    // config (0.172.0); `approve` is one of its values (auto, prompt, writes, approve).
    expect(config['mcp_servers.complot-memory']).toMatchObject({
      default_tools_approval_mode: 'approve',
    });
    expect(config['mcp_servers.app-notes']).not.toHaveProperty('default_tools_approval_mode');
  });

  it('approves only the named looking tools of a side panel server, each by its own entry', () => {
    const seen = new Collector();
    const { config } = sessionConfig(
      seen.options({
        controls: { approvalPolicy: 'untrusted' },
        toolServers: [
          {
            name: 'complot-panel',
            url: 'http://127.0.0.1:4000/mcp/panel',
            headers: { Authorization: 'Bearer abc123' },
            allowAhead: ['read', 'screenshot'],
            preload: true,
          },
        ],
      }),
    );
    // `tools.<tool>.approval_mode` is the installed tool's per-tool server config (0.179.0):
    // the rest of the server keeps the approval policy, so no server-wide approval.
    const entry = config['mcp_servers.complot-panel'];
    expect(entry).toMatchObject({
      tools: { read: { approval_mode: 'approve' }, screenshot: { approval_mode: 'approve' } },
    });
    expect(entry).not.toHaveProperty('default_tools_approval_mode');
  });

  it('builds the message: text, attached paths and fenced selections, then images', () => {
    const input = buildInput({
      text: 'Look',
      attachments: [
        { kind: 'image', path: 'a.png', name: 'a.png' },
        { kind: 'file', path: 'src/x.ts', name: 'x.ts' },
        {
          kind: 'selection',
          path: 'src/y.ts',
          startLine: 3,
          endLine: 4,
          text: 'const a = "```";',
          note: null,
        },
      ],
    });
    expect(input).toEqual([
      {
        type: 'text',
        text: 'Look\n\nAttached file: src/x.ts\n\nSelected lines 3-4 of src/y.ts:\n````\nconst a = "```";\n````',
        text_elements: [],
      },
      { type: 'localImage', path: 'a.png' },
    ]);
  });

  it('maps each sandbox mode to the tool’s policy and keeps a matching one', () => {
    expect(sandboxPolicyFor('read-only', [], null)).toEqual({
      type: 'readOnly',
      networkAccess: false,
    });
    expect(sandboxPolicyFor('danger-full-access', [], null)).toEqual({ type: 'dangerFullAccess' });
    const current = sandboxPolicyFor('workspace-write', ['D:/x'], null);
    expect(sandboxPolicyFor('workspace-write', [], current)).toBe(current);
  });
});
