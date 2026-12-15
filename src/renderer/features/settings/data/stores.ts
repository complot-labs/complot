import type { SiteRule, TabMemory } from '../../../../shared/browser';
import type { HostingConnection } from '../../../../shared/hosting';
import type { GlobalGitIdentity, MachineInfo } from '../../../../shared/machine';
import type { Project } from '../../../../shared/projects';
import type {
  ProviderLimits,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { getSetting } from '../../../lib/settings';
import { createStore } from '../../../lib/store';
import { usageStore } from '../../usage/store';
import { liveChanged, setFact } from '../runtime';
import { createResource, errorText } from './resource';
import { onSettingsOpen } from './start';
import { recordLimits } from './usage-samples';

/**
 * What the pages read from the host. Each store fills in when the dialog
 * opens and follows the host's events while it is open.
 */

export const providers = createResource<readonly ProviderStatus[]>(() =>
  host.call('sessions.providers'),
);
export const limits = createResource<readonly ProviderLimits[]>(() => host.call('sessions.limits'));
export const projects = createResource<readonly Project[]>(() => host.call('projects.list'));
export const hosting = createResource<HostingConnection>(() => host.call('hosting.connection'));
export const machine = createResource<MachineInfo>(() => host.call('machine.info'));
export const gitIdentity = createResource<GlobalGitIdentity>(() =>
  host.call('machine.gitIdentity'),
);
export const archivedThreads = createResource<readonly Thread[]>(async () =>
  (await host.call('sessions.threads', { scope: null, archived: true })).filter(
    (thread) => thread.archivedAt !== null,
  ),
);
export const siteRules = createResource<readonly SiteRule[]>(() =>
  host.call('browser.siteRules', { profile: 'person' }),
);
export const tabMemory = createResource<readonly TabMemory[]>(() => host.call('browser.memory'));

/** Reads, one tool at a time, what new threads start with: a tool's own words are searchable. */
async function loadReadyDefaults(): Promise<void> {
  for (const provider of providers.store.get().value ?? []) {
    if (provider.state !== 'ready' || toolDefaults.get()[provider.id] !== undefined) continue;
    await loadToolDefaults(provider.id);
  }
}

/** How long looking at every tool again may take (the host bounds each look at 20 s). */
export const LOOK_LIMIT_MS = 30_000;

/** Asks every tool again: what is installed, who is signed in, how much is used. */
export async function refreshAccounts(): Promise<void> {
  const before = providers.store.get().updatedAt;
  try {
    // A look at every tool is bounded at 20 s per tool in the host: the call may take that long.
    providers.set(
      await host.call('sessions.refreshProviders', undefined, { timeoutMs: LOOK_LIMIT_MS }),
    );
  } catch {
    // The plain read says why.
    if (providers.store.get().updatedAt === before) await providers.refresh();
  }
  await host.call('sessions.windowFocused').catch(() => undefined);
  await limits.refresh();
}

function upsert(list: readonly Project[], project: Project): Project[] {
  return list.some((entry) => entry.id === project.id)
    ? list.map((entry) => (entry.id === project.id ? project : entry))
    : [...list, project];
}

/** Pages and cards about projects exist only while there is one to speak of. */
function projectFacts(): void {
  const list = projects.store.get().value ?? [];
  setFact('projects', list.length > 0);
  setFact(
    'repositories',
    list.some((project) => project.exists && project.git.isRepository),
  );
}

onSettingsOpen(() => {
  // Accounts and usage change while the dialog is closed (a turn, a reset, another account):
  // both are read on every open, and what the ring already holds shows at once, so the card
  // never says an older figure than the ring and the composer.
  const ring = usageStore.get();
  if (ring.limits !== undefined && (limits.store.get().updatedAt ?? 0) < (ring.receivedAt ?? 0)) {
    limits.set(ring.limits);
  }
  void providers.refresh();
  void limits.refresh();
  projects.ensure();
  hosting.ensure();
  machine.ensure();
  gitIdentity.ensure();
  void archivedThreads.refresh();
  void siteRules.refresh();

  const watch = [
    providers.store.subscribe(() => {
      liveChanged();
      void loadReadyDefaults();
    }),
    limits.store.subscribe(() => {
      const value = limits.store.get().value;
      if (value !== undefined) recordLimits(value);
    }),
    projects.store.subscribe(() => {
      projectFacts();
      liveChanged();
    }),
    archivedThreads.store.subscribe(() =>
      setFact('archived-threads', (archivedThreads.store.get().value?.length ?? 0) > 0),
    ),
    host.on('sessions.providersChanged', (next) => providers.set(next)),
    host.on('sessions.limitsChanged', (next) => limits.set(next)),
    host.on('projects.changed', (project) => {
      const list = projects.store.get().value;
      if (list !== undefined) projects.set(upsert(list, project));
    }),
    host.on('projects.removed', ({ id }) => {
      const list = projects.store.get().value;
      if (list !== undefined) projects.set(list.filter((entry) => entry.id !== id));
    }),
    host.on('hosting.connectionChanged', (next) => hosting.set(next)),
    host.on('machine.gitIdentityChanged', (next) => gitIdentity.set(next)),
  ];
  void loadReadyDefaults();
  projectFacts();
  setFact('archived-threads', (archivedThreads.store.get().value?.length ?? 0) > 0);
  return () => {
    for (const stop of watch) stop();
  };
});

// Whether the window can take a material: the system has them from Windows 11 22H2 on.
onSettingsOpen(() => {
  const data = (
    navigator as Navigator & {
      userAgentData?: {
        platform?: string;
        getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }>;
      };
    }
  ).userAgentData;
  // A material already chosen keeps its row, whatever the system says.
  if (getSetting('appearance.material') !== 'none') setFact('window-material', true);
  if (data?.platform === 'Windows' && data.getHighEntropyValues !== undefined) {
    data
      .getHighEntropyValues(['platformVersion'])
      .then((values) => {
        // Windows 11 reports 13 and up; 22H2 is 15.
        const major = Number.parseInt(values.platformVersion?.split('.')[0] ?? '', 10);
        if (Number.isFinite(major) && major >= 15) setFact('window-material', true);
      })
      .catch(() => undefined);
  }
  return () => {};
});

// ----------------------------------------------------- what new threads start with

export interface ToolDefaults {
  /** The tool's controls, resolved for the values new threads start with. */
  readonly controls: readonly SessionControl[] | undefined;
  readonly error: string | null;
}

export const toolDefaults = createStore<Readonly<Record<string, ToolDefaults>>>({});
let defaultsFrozen = false;

function putDefaults(providerId: string, next: ToolDefaults): void {
  toolDefaults.set((previous) => ({ ...previous, [providerId]: next }));
  liveChanged();
}

const loading = new Map<string, Promise<void>>();

/** Reads what new threads of a tool start with, as the tool's own controls. */
export function loadToolDefaults(providerId: string): Promise<void> {
  if (defaultsFrozen) return Promise.resolve();
  const running = loading.get(providerId);
  if (running !== undefined) return running;
  const next = readToolDefaults(providerId).finally(() => loading.delete(providerId));
  loading.set(providerId, next);
  return next;
}

async function readToolDefaults(providerId: string): Promise<void> {
  try {
    const values = await host.call('sessions.defaults', { providerId });
    const controls = await host.call('sessions.controls', { providerId, values });
    putDefaults(providerId, { controls, error: null });
  } catch (error) {
    putDefaults(providerId, {
      controls: toolDefaults.get()[providerId]?.controls,
      error: errorText(error),
    });
  }
}

/** Changes one of them. The others are read again: a model has its own effort levels. */
export async function setToolDefault(
  providerId: string,
  controlId: string,
  value: string,
): Promise<void> {
  if (defaultsFrozen) return;
  const current = toolDefaults.get()[providerId]?.controls ?? [];
  // The choice shows at once; the host's answer follows.
  putDefaults(providerId, {
    controls: current.map((control) =>
      control.id === controlId ? { ...control, value } : control,
    ),
    error: null,
  });
  try {
    // Only the changed value is sent first, so values that depend on it resolve to what the tool offers.
    const kept = await host.call('sessions.setDefaults', {
      providerId,
      controls: { [controlId]: value },
    });
    const controls = await host.call('sessions.controls', {
      providerId,
      values: { ...kept, [controlId]: value },
    });
    putDefaults(providerId, { controls, error: null });
  } catch (error) {
    putDefaults(providerId, { controls: current, error: errorText(error) });
  }
}

/** For development pages: holds these and stops reading the host. */
export function freezeToolDefaults(next: Readonly<Record<string, ToolDefaults>>): void {
  defaultsFrozen = true;
  toolDefaults.set(next);
  liveChanged();
}
