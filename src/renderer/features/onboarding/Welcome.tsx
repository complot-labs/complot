/**
 * The welcome screen: one calm dialog, three short steps the person can skip.
 * Loaded only when it opens (first run, or Settings › About).
 *
 *   1. Your tools: what is installed, its version and whether it is signed
 *      in, with Sign in beside a tool that is not (its own sign-in, run by
 *      the app in the background); for a tool not installed, the exact
 *      command that installs it (copied, never run). Nobody has to sign in.
 *   2. Your first project: a folder from the system's dialog, or one of the
 *      repositories found in the usual folders, looked for only on request.
 *   3. How it looks: theme and accent, applied as they are picked.
 *
 * Then straight into a new thread, with the composer focused.
 */
import '../settings/pages/pages.css';
import './onboarding.css';
import { useEffect, useId, useRef, useState } from 'react';
import type { FoundRepository } from '../../../shared/onboarding';
import type { Project } from '../../../shared/projects';
import type { ProviderStatus } from '../../../shared/sessions';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Badge, Button, CopyButton, Dialog, Icon, Spinner, type Tone, Tooltip } from '../../ui';
import { onSignInEnded, SignInButton, SignInFlow, useSignInWay } from '../accounts';
import { openThing } from '../notify/seams';
import { AccentControl, ThemeControl } from '../settings/pages/appearance';
import { setupCommand } from './commands';
import { stepMarks } from './steps';
import { closeWelcome } from './store';
import { onboardingStrings } from './strings';

type Words = (typeof onboardingStrings)['en'];

const STATE_TONE: Readonly<Record<ProviderStatus['state'], Tone>> = {
  ready: 'ok',
  signedOut: 'warn',
  notInstalled: 'neutral',
  unsupported: 'neutral',
  error: 'bad',
  checking: 'neutral',
};

function stateWord(s: Words, state: ProviderStatus['state']): string {
  switch (state) {
    case 'ready':
      return s.ready;
    case 'signedOut':
      return s.signedOut;
    case 'notInstalled':
      return s.notInstalled;
    case 'unsupported':
      return s.unsupported;
    case 'error':
      return s.failed;
    case 'checking':
      return s.toolChecking;
  }
}

// ------------------------------------------------------------------ tools

/** The tools as the host sees them; `undefined` until it answers. Kept by the screen, so the stepper knows. */
function useProviders() {
  const [providers, setProviders] = useState<readonly ProviderStatus[] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    host
      .call('sessions.providers')
      .then((list) => {
        if (live) setProviders(list);
      })
      .catch(() => {
        if (live) setProviders([]);
      });
    const off = host.on('sessions.providersChanged', setProviders);
    return () => {
      live = false;
      off();
    };
  }, []);
  return [providers, setProviders] as const;
}

/** One tool: its name and version, whether it is signed in, and what to do when it is not. */
function ToolRow({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(onboardingStrings);
  // A tool the app signs in to has Sign in in place of its sign-in command.
  const way = useSignInWay(provider.id);
  const command = provider.state === 'signedOut' && way !== null ? null : setupCommand(provider);
  const badge = provider.state === 'ready' || provider.reason === null;
  const signIn = provider.state === 'signedOut' && way !== null;
  return (
    <li className="welcome-tool" data-tool={provider.id}>
      <div className="welcome-tool-row">
        <ProviderMark id={provider.id} size={14} />
        <span className="welcome-tool-name">{provider.name}</span>
        {provider.version !== null && (
          <span className="welcome-tool-version" data-numeric="">
            {provider.version}
          </span>
        )}
        {/* The state is said once: by the tool's own line when it has one. */}
        {(badge || signIn) && (
          <span className="welcome-tool-state">
            {badge && (
              <Badge tone={STATE_TONE[provider.state]}>{stateWord(s, provider.state)}</Badge>
            )}
            {signIn && <SignInButton provider={provider} />}
          </span>
        )}
      </div>
      {provider.state !== 'ready' && provider.reason !== null && (
        <p className="welcome-tool-reason">{provider.reason}</p>
      )}
      {command !== null && (
        <div className="welcome-command">
          <code className="welcome-command-text">{command}</code>
          <CopyButton text={command} size={24} />
        </div>
      )}
      <div className="welcome-sign-in">
        <SignInFlow provider={provider} place="inline" />
      </div>
    </li>
  );
}

function ToolsStep({
  providers,
  onProviders,
}: {
  readonly providers: readonly ProviderStatus[] | undefined;
  readonly onProviders: (list: readonly ProviderStatus[]) => void;
}) {
  const s = useStrings(onboardingStrings);
  const [checking, setChecking] = useState(false);

  const refresh = (): void => {
    setChecking(true);
    host
      .call('sessions.refreshProviders', undefined, { timeoutMs: 60_000 })
      .then(onProviders)
      .catch(() => undefined)
      .finally(() => setChecking(false));
  };

  // A sign-in that ended: the list reads the tools again, so the row says who is in.
  useEffect(
    () =>
      onSignInEnded(() => {
        host
          .call('sessions.providers')
          .then(onProviders)
          .catch(() => undefined);
      }),
    [onProviders],
  );

  if (providers === undefined) {
    return (
      <p className="welcome-note welcome-wait">
        <Spinner size={14} />
        {s.checking}
      </p>
    );
  }
  const commands = providers.some((provider) => setupCommand(provider) !== null);
  return (
    <>
      <p className="welcome-text">{s.toolsLead}</p>
      <ul className="welcome-tools">
        {providers.map((provider) => (
          <ToolRow key={provider.id} provider={provider} />
        ))}
      </ul>
      {!providers.some((provider) => provider.state === 'ready') && (
        <p className="welcome-note">{s.noneReady}</p>
      )}
      <div className="welcome-row">
        {/* Pulled out by its own padding: the glyph stands on the column's left edge. */}
        <Button
          size={28}
          variant="quiet"
          icon="refresh"
          className="-ml-12"
          onClick={refresh}
          loading={checking}
        >
          {s.refresh}
        </Button>
        {commands && (
          <Button
            size={28}
            variant="quiet"
            icon="square-terminal"
            onClick={() => host.call('onboarding.openTerminal').catch(() => undefined)}
          >
            {s.openTerminal}
          </Button>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- project

const samePath = (a: string, b: string): boolean =>
  a.replaceAll('\\', '/').toLowerCase() === b.replaceAll('\\', '/').toLowerCase();

/** The projects there were before the welcome opened. Kept by the screen, so the stepper knows. */
function useExistingProjects(): readonly Project[] {
  const [existing, setExisting] = useState<readonly Project[]>([]);
  useEffect(() => {
    let live = true;
    host
      .call('projects.list')
      .then((list) => {
        if (live) setExisting(list);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return existing;
}

function ProjectStep({
  existing,
  onAdded,
}: {
  readonly existing: readonly Project[];
  readonly onAdded: (projectId: string) => void;
}) {
  const s = useStrings(onboardingStrings);
  const [added, setAdded] = useState<readonly Project[]>([]);
  const [found, setFound] = useState<readonly FoundRepository[] | null>(null);
  const [scanning, setScanning] = useState(false);

  const known = (path: string): boolean =>
    [...existing, ...added].some((project) => samePath(project.path, path));

  const add = async (path: string): Promise<void> => {
    try {
      const project = await host.call('projects.add', { path, name: null });
      setAdded((list) => [...list.filter((entry) => entry.id !== project.id), project]);
      onAdded(project.id);
    } catch {
      // The projects domain says why in its own error report.
    }
  };

  const choose = (): void => {
    host
      .call('onboarding.pickFolder', undefined, { timeoutMs: 30 * 60_000 })
      .then((path) => (path === null ? undefined : add(path)))
      .catch(() => undefined);
  };

  const scan = (): void => {
    setScanning(true);
    host
      .call('onboarding.scan', undefined, { timeoutMs: 60_000 })
      .then(setFound)
      .catch(() => setFound([]))
      .finally(() => setScanning(false));
  };

  const offered = (found ?? []).filter(
    (repo) => !existing.some((p) => samePath(p.path, repo.path)),
  );
  return (
    <>
      <p className="welcome-text">{s.projectLead}</p>
      <div className="welcome-row">
        <Button size={28} variant="outline" icon="folder-open" onClick={choose}>
          {s.chooseFolder}
        </Button>
        {found === null && (
          <Tooltip label={s.scanNote}>
            <Button size={28} variant="quiet" icon="search" onClick={scan} loading={scanning}>
              {s.scan}
            </Button>
          </Tooltip>
        )}
      </div>
      {added.length > 0 && (
        <ul className="welcome-list">
          {added.map((project) => (
            <li key={project.id} className="welcome-item" data-added="">
              <Icon name="circle-check" size={14} />
              <span className="welcome-item-name">{project.name}</span>
              <span className="welcome-item-path">{project.path}</span>
            </li>
          ))}
        </ul>
      )}
      {found !== null && offered.length === 0 && <p className="welcome-note">{s.scanNone}</p>}
      {offered.length > 0 && (
        <ul className="welcome-list">
          {offered.map((repo) => {
            const done = known(repo.path);
            return (
              <li key={repo.path} className="welcome-item">
                <Icon name="folder-git" size={14} />
                <span className="welcome-item-name">{repo.name}</span>
                <span className="welcome-item-path">{repo.path}</span>
                <Button
                  size={24}
                  variant="quiet"
                  disabled={done}
                  onClick={() => void add(repo.path)}
                >
                  {done ? s.added : s.add}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {existing.length > 0 && <p className="welcome-note">{s.existing(existing.length)}</p>}
    </>
  );
}

// ------------------------------------------------------------------ looks

function LooksStep() {
  const s = useStrings(onboardingStrings);
  const themeId = useId();
  const accentId = useId();
  return (
    <>
      {/* No lead: the theme and the accent show what they do as they are picked. */}
      <div className="welcome-field">
        <span id={themeId} className="welcome-label">
          {s.theme}
        </span>
        <ThemeControl labelId={themeId} />
      </div>
      <div className="welcome-field">
        <span id={accentId} className="welcome-label">
          {s.accent}
        </span>
        <AccentControl labelId={accentId} />
      </div>
    </>
  );
}

// ----------------------------------------------------------------- screen

const STEPS = ['stepTools', 'stepProject', 'stepLooks'] as const;

export default function Welcome({ initialStep = 0 }: { readonly initialStep?: number }) {
  const s = useStrings(onboardingStrings);
  const [step, setStep] = useState(Math.min(2, Math.max(0, initialStep)));
  const [projectId, setProjectId] = useState<string | null>(null);
  const [providers, setProviders] = useProviders();
  const existing = useExistingProjects();
  // A step passed without what it is for (a tool that is ready, a project) was skipped, not done.
  const marks = stepMarks(step, [
    providers?.some((provider) => provider.state === 'ready') === true,
    projectId !== null || existing.length > 0,
    true,
  ]);
  // The focus starts on the way forward, not on the first step's tab.
  const forward = useRef<HTMLButtonElement>(null);

  const finish = (start: boolean): void => {
    closeWelcome();
    if (start) openThing({ kind: 'newThread', projectId });
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) finish(false);
      }}
      title={s.title}
      size="md"
      bare
      className="welcome"
      initialFocus={forward}
    >
      <header className="welcome-head">
        <p className="welcome-title" aria-hidden="true">
          {s.title}
        </p>
        <ol className="welcome-steps">
          {STEPS.map((key, index) => (
            <li key={key}>
              <button
                type="button"
                className="welcome-step"
                aria-current={index === step ? 'step' : undefined}
                data-done={marks[index] === 'done' ? '' : undefined}
                onClick={() => setStep(index)}
              >
                <span className="welcome-step-n" data-numeric="">
                  {marks[index] === 'done' ? <Icon name="check" size={12} /> : index + 1}
                </span>
                {s[key]}
              </button>
            </li>
          ))}
        </ol>
      </header>
      <div className="welcome-body" key={step}>
        {step === 0 && <ToolsStep providers={providers} onProviders={setProviders} />}
        {step === 1 && <ProjectStep existing={existing} onAdded={setProjectId} />}
        {step === 2 && <LooksStep />}
      </div>
      <footer className="welcome-foot">
        {/* Nothing is left to skip on the last step. The label stands on the column's left edge. */}
        {step < STEPS.length - 1 && (
          <Button variant="quiet" className="-ml-20" onClick={() => finish(false)}>
            {s.skip}
          </Button>
        )}
        <span className="welcome-foot-end">
          {step > 0 && (
            <Button variant="quiet" onClick={() => setStep(step - 1)}>
              {s.back}
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button ref={forward} variant="primary" onClick={() => setStep(step + 1)}>
              {s.next}
            </Button>
          ) : (
            <Button ref={forward} variant="primary" onClick={() => finish(true)}>
              {s.start}
            </Button>
          )}
        </span>
      </footer>
    </Dialog>
  );
}
