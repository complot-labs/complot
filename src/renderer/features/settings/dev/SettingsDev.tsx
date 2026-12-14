import { useEffect, useState } from 'react';
import type { Project } from '../../../../shared/projects';
import type { ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { PAGES } from '../../../../shared/settings-schema';
import { CONTROLS, PROVIDERS } from '../../../dev/composer/fixtures';
import { useLanguage, useStrings } from '../../../lib/i18n';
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
import { type SettingsDevWords, settingsDevStrings } from './strings';

/**
 * The Settings dialog over data that never came from this computer: every
 * state a tool can be in, usage ahead of and behind the clock, projects,
 * site rules. `#/dev/settings`; the buttons open the real dialog.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * One tool per state a card can be in, each alone: an update the app can run (Claude), one
 * installed another way (Codex), signed out (OpenCode), a failed update (Grok), a failed check
 * (Antigravity), not installed (Cursor).
 */
function tools(w: SettingsDevWords): ProviderStatus[] {
  const byId = new Map(PROVIDERS.map((provider) => [provider.id, provider]));
  const list: ProviderStatus[] = [];
  const add = (id: string, patch: Partial<ProviderStatus>) => {
    const provider = byId.get(id);
    if (provider !== undefined) list.push({ ...provider, ...patch });
  };
  add('claude', { account: { label: 'ada@example.com', plan: 'Max' }, version: '2.1.0' });
  add('codex', { account: { label: 'ada@example.com', plan: 'Plus' }, version: '0.150.0' });
  add('opencode', { state: 'signedOut', reason: w.signedOut, account: null, version: '1.4.2' });
  add('grok', { account: { label: 'ada@example.com', plan: null }, version: '0.9.1' });
  add('antigravity', { state: 'error', reason: w.noAnswer, account: null, version: '1.4.4' });
  add('cursor', {
    state: 'notInstalled',
    reason: w.notInstalled,
    account: null,
    version: null,
    path: null,
    capabilities: [],
  });
  return list;
}

/** The lines these tools would update with, as `src/host/toolUpdates/plans.ts` writes them typed. */
const UPDATE_COMMANDS: Readonly<Record<string, string>> = {
  claude: String.raw`& 'C:\Users\ada\.local\bin\claude.exe' update`,
  grok: 'npm install -g @xai-official/grok@latest',
};

/**
 * Updates of the fixture tools: one the app can run, one installed another way, one whose
 * update failed. The notice counts the three that have one.
 */
function freezeToolUpdates(list: readonly ProviderStatus[]): void {
  const tool = (id: string, latest: string, extra = {}) => {
    const provider = list.find((entry) => entry.id === id);
    return provider === undefined || provider.version === null
      ? []
      : [
          {
            providerId: provider.id,
            name: provider.name,
            installed: provider.version,
            latest,
            available: latest !== provider.version,
            updatable: true,
            command: UPDATE_COMMANDS[provider.id] ?? null,
            phase: null,
            hold: null,
            after: null,
            progress: null,
            updatedTo: null,
            failure: null,
            error: null,
            ...extra,
          },
        ];
  };
  const tools = [
    ...tool('claude', '2.1.5'),
    ...tool('codex', '0.174.0', { updatable: false, command: null }),
    ...tool('grok', '1.0.0', { phase: 'failed', failure: { kind: 'inUse', code: 1 } }),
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

function usage(
  list: readonly ProviderStatus[],
  now: number,
  w: SettingsDevWords,
): ProviderLimits[] {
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
    // A figure the tool did not give again: it says how old it is, and why on hover.
    out.push({
      providerId: second.id,
      account: null,
      state: 'ok',
      updatedAt: now - 2 * HOUR,
      checkedAt: now - MINUTE,
      error: w.usageTimedOut,
      unavailable: null,
      windows: [
        {
          id: 'primary',
          label: 'Monthly credits',
          usedPercent: 64,
          resetsAt: now + 9 * 24 * HOUR,
          durationMs: 30 * 24 * HOUR,
        },
      ],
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

function freeze(w: SettingsDevWords): void {
  const now = Date.now();
  const list = tools(w);
  providers.freeze(list);
  limits.freeze(usage(list, now, w));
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
  // The tools say what they say in the language set, as the real drivers do.
  const w = useStrings(settingsDevStrings);
  const language = useLanguage();
  useEffect(() => {
    freeze(w);
    setReady(true);
  }, [w]);
  return (
    <div className="flex flex-col gap-12 p-24 text-ui">
      <p className="text-ink-3">
        The Settings dialog over fixtures: nothing here was read from this computer.
      </p>
      <div className="flex flex-wrap gap-8">
        {ready &&
          // Each page by its own title, in the language set: behind the dialog's scrim too.
          PAGES.map((page) => (
            <Button
              key={page.id}
              size={28}
              variant="outline"
              data-open={page.id}
              onClick={() => openSettings(page.id)}
            >
              {page.label(language)}
            </Button>
          ))}
      </div>
    </div>
  );
}
