import { useEffect, useState } from 'react';
import type { Project } from '../../../../shared/projects';
import type { ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { PAGE_IDS } from '../../../../shared/settings-schema';
import { CONTROLS, PROVIDERS } from '../../../dev/composer/fixtures';
import { Button } from '../../../ui';
import { showToolUpdates } from '../../toolUpdates/store';
import {
  archivedThreads,
  freezeToolDefaults,
  gitIdentity,
  hosting,
  limits,
  machine,
  projects,
  providers,
  siteRules,
  tabMemory,
} from '../data/stores';
import { setSamples } from '../data/usage-samples';
import { openSettings } from '../dialog-store';
import { setFact } from '../runtime';

/**
 * The Settings dialog over data that never came from this computer: every
 * state a tool can be in, usage ahead of and behind the clock, projects,
 * site rules. `#/dev/settings`; the buttons open the real dialog.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function tools(): ProviderStatus[] {
  const [first, second, third, fourth, fifth] = PROVIDERS;
  const list: ProviderStatus[] = [];
  if (first) {
    list.push({ ...first, account: { label: 'ada@example.com', plan: 'Max' }, version: '2.1.0' });
  }
  if (second) {
    list.push({
      ...second,
      account: { label: 'ada@example.com', plan: 'Plus' },
      version: '0.150.0',
    });
  }
  if (third) {
    list.push({
      ...third,
      state: 'signedOut',
      reason: 'Sign in from a terminal with the tool’s own login command',
      account: null,
      version: '1.4.2',
    });
  }
  if (fourth) {
    list.push({
      ...fourth,
      state: 'error',
      // The words a driver writes when the tool closes before it answers its check.
      reason: `${fourth.name} did not answer: exit code 2`,
      account: null,
      version: '0.9.1',
    });
  }
  if (fifth) {
    list.push({
      ...fifth,
      state: 'notInstalled',
      reason: 'Not found in PATH or in the usual folders',
      account: null,
      version: null,
      path: null,
      capabilities: [],
    });
  }
  return list;
}

/**
 * Updates of the fixture tools: one the app can run, one installed another way, one whose
 * update failed, and one up to date. The notice counts the three that have one.
 */
function freezeToolUpdates(list: readonly ProviderStatus[]): void {
  const [first, second, third, fourth] = list;
  const tool = (provider: ProviderStatus | undefined, latest: string, extra = {}) =>
    provider === undefined || provider.version === null
      ? []
      : [
          {
            providerId: provider.id,
            installed: provider.version,
            latest,
            available: latest !== provider.version,
            updatable: true,
            terminalId: null,
            running: false,
            failure: null,
            error: null,
            ...extra,
          },
        ];
  const tools = [
    ...tool(first, '2.1.5'),
    ...tool(second, '0.174.0', { updatable: false }),
    ...tool(third, third?.version ?? ''),
    ...tool(fourth, '1.0.0', { failure: { kind: 'exit', code: 1 } }),
  ];
  const fresh = tools.filter((entry) => entry.available);
  showToolUpdates({
    enabled: true,
    checking: false,
    checkedAt: Date.now() - 12 * MINUTE,
    tools,
    unannounced: {
      key: fresh.map((entry) => `${entry.providerId}@${entry.latest}`).join(','),
      count: fresh.length,
    },
  });
}

function usage(list: readonly ProviderStatus[], now: number): ProviderLimits[] {
  const [first, second] = list;
  const out: ProviderLimits[] = [];
  if (first) {
    out.push({
      providerId: first.id,
      account: null,
      state: 'warning',
      updatedAt: now - 2 * MINUTE,
      unavailable: null,
      windows: [
        {
          id: 'five_hour',
          label: '5-hour',
          usedPercent: 62,
          resetsAt: now + 72 * MINUTE,
          durationMs: 5 * HOUR,
        },
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 31,
          resetsAt: now + 4 * 24 * HOUR + 3 * HOUR,
          durationMs: 7 * 24 * HOUR,
        },
      ],
    });
    // Real readings of this window: the pace they show runs out before it resets.
    setSamples(first.id, 'five_hour', [
      { at: now - 50 * MINUTE, usedPercent: 30, resetsAt: now + 72 * MINUTE },
      { at: now - 20 * MINUTE, usedPercent: 50, resetsAt: now + 72 * MINUTE },
      { at: now - 2 * MINUTE, usedPercent: 62, resetsAt: now + 72 * MINUTE },
    ]);
  }
  if (second) {
    out.push({
      providerId: second.id,
      account: null,
      state: 'unknown',
      updatedAt: now - 2 * MINUTE,
      unavailable: 'This tool reports usage only after its first turn',
      windows: [],
    });
  }
  return out;
}

function project(id: string, name: string, scripts: boolean): Project {
  return {
    id,
    name,
    path: `D:\\work\\${name}`,
    pinned: false,
    order: 0,
    createdAt: 0,
    lastOpenedAt: null,
    exists: true,
    git: {
      isRepository: true,
      root: `D:\\work\\${name}`,
      isSubfolder: false,
      defaultBranch: 'main',
      remotes: [],
      repo: null,
      detectedAt: 0,
    },
    settings: {
      defaultWorkspace: 'worktree',
      baseBranch: null,
      setupScript: scripts ? 'pnpm install' : null,
      copyFiles: scripts ? ['.env*'] : [],
      runScripts: null,
    },
    detectedScripts: scripts
      ? [
          { name: 'dev', command: 'pnpm dev' },
          { name: 'test', command: 'pnpm test' },
        ]
      : [],
  };
}

function freeze(): void {
  const now = Date.now();
  const list = tools();
  providers.freeze(list);
  limits.freeze(usage(list, now));
  projects.freeze([project('p1', 'harbor', true), project('p2', 'lantern', false)]);
  hosting.freeze({ state: 'notConnected', reason: 'never', source: null });
  machine.freeze({
    electron: '45.0.0',
    chromium: '140.0.0.0',
    node: '22.0.0',
    sqlite: '3.50.0',
    system: 'Windows 11 Pro 10.0.26100',
    arch: 'x64',
    dataDir: 'C:\\Users\\ada\\AppData\\Roaming\\Complot',
    logsDir: 'C:\\Users\\ada\\AppData\\Roaming\\Complot\\logs',
    worktreesDir: 'C:\\Users\\ada\\AppData\\Roaming\\Complot\\worktrees',
  });
  gitIdentity.freeze({ available: true, name: 'Ada Example', email: 'ada@example.com' });
  archivedThreads.freeze([]);
  siteRules.freeze([
    { profile: 'person', origin: 'https://example.com', rule: 'allow', createdAt: now },
    { profile: 'person', origin: 'https://docs.example.org', rule: 'deny', createdAt: now },
  ]);
  tabMemory.freeze([
    { tabId: 't1', profile: 'person', pid: 1, workingSetMB: 212, cpuPercent: 1, asleep: false },
    { tabId: 't2', profile: 'person', pid: 2, workingSetMB: 96, cpuPercent: 0, asleep: false },
  ]);
  const defaults: Record<
    string,
    { controls: (typeof CONTROLS)[keyof typeof CONTROLS]; error: null }
  > = {};
  for (const tool of list) {
    const controls = (
      CONTROLS as Readonly<Record<string, (typeof CONTROLS)[keyof typeof CONTROLS]>>
    )[tool.id];
    if (tool.state === 'ready' && controls !== undefined)
      defaults[tool.id] = { controls, error: null };
  }
  freezeToolDefaults(defaults);
  freezeToolUpdates(list);
  setFact('projects', true);
  setFact('repositories', true);
  setFact('window-material', true);
}

export function SettingsDev() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    freeze();
    setReady(true);
  }, []);
  return (
    <div className="flex flex-col gap-12 p-24 text-ui">
      <p className="text-ink-3">
        The Settings dialog over fixtures: nothing here was read from this computer.
      </p>
      <div className="flex flex-wrap gap-8">
        {ready &&
          PAGE_IDS.map((page) => (
            <Button
              key={page}
              size={28}
              variant="outline"
              data-open={page}
              onClick={() => openSettings(page)}
            >
              {page}
            </Button>
          ))}
      </div>
    </div>
  );
}
