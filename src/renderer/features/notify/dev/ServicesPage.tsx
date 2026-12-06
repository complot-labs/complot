/**
 * Development page for the app services (`#/dev/services`): the usage ring
 * and its popover, the composer's warning line, the limit card on a real demo
 * thread, the notification sounds and decisions, the palette's mixed results
 * and the welcome screen. Text here is for developers and skips i18n.
 *
 * Usage starts from fixtures (two tools, one near its limit, one window of a
 * model family full); "Live usage" reads the host instead, for the demo tool's
 * `limit` keyword.
 */
import { type ReactNode, useEffect, useState } from 'react';
import type { Decision } from '../../../../shared/notify';
import type { Item, ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { onWindowVisibility } from '../../../lib/visibility';
import { Button, commandPalette } from '../../../ui';
import { ContinuingLine, useContinuations, useLimitActions } from '../../limits';
import { Onboarding } from '../../onboarding/Onboarding';
import { openWelcome } from '../../onboarding/store';
import { durationText } from '../../settings/data/usage-model';
import { openSettings } from '../../settings/dialog-store';
import { NoticeLine, ThreadScope } from '../../thread';
import { showUpdateState } from '../../updates/store';
import { UsageIndicator, UsageList, UsageWarning } from '../../usage';
import { freezeUsage } from '../../usage/store';
import { usageStrings } from '../../usage/strings';
import { registerOpener } from '../seams';
import { playSound, soundProbe } from '../sounds';

const HOUR = 3_600_000;
const NOW = Date.now();

const provider = (id: string, name: string, state: ProviderStatus['state'] = 'ready') =>
  ({
    id,
    name,
    state,
    reason: null,
    version: '1.4.2',
    path: null,
    account: null,
    capabilities: ['limits'],
    missing: {},
  }) satisfies ProviderStatus;

const PROVIDERS: readonly ProviderStatus[] = [
  provider('demo', 'Demo'),
  provider('other', 'Other demo'),
];

const LIMITS: readonly ProviderLimits[] = [
  {
    providerId: 'demo',
    account: null,
    state: 'reached',
    windows: [
      { id: 'five_hour', label: '5-hour', usedPercent: 62, resetsAt: NOW + 72 * 60_000 },
      { id: 'seven_day', label: 'Weekly', usedPercent: 41, resetsAt: NOW + 3 * 24 * HOUR },
      { id: 'seven_day_deep', label: '', usedPercent: 100, resetsAt: NOW + 2 * HOUR + 40 * 60_000 },
    ],
    updatedAt: NOW - 2 * 60_000,
    unavailable: null,
  },
  {
    providerId: 'other',
    account: null,
    state: 'warning',
    // A window counted in credits, labelled as a tool reports it: the longest
    // name the popover and the composer's warning have to hold.
    windows: [
      {
        id: 'monthly',
        label: 'Monthly credit limit',
        usedPercent: 93,
        resetsAt: NOW + 9 * 24 * HOUR,
      },
    ],
    updatedAt: NOW - 2 * 60_000,
    unavailable: null,
  },
];

const LIMIT_NOTICE: Item = {
  id: 'dev-limit-reached',
  seq: 0,
  turnId: null,
  at: NOW,
  kind: 'notice',
  notice: {
    level: 'error',
    code: 'limitReached',
    text: 'The usage limit was reached.',
    resetsAt: NOW + 2 * HOUR + 40 * 60_000,
  },
};

function Block({
  shot,
  title,
  children,
}: {
  readonly shot: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section data-shot={shot} className="flex flex-col gap-12 rounded-lg hairline p-16">
      <h2 className="text-meta text-ink-3">{title}</h2>
      {children}
    </section>
  );
}

/** The limit card on a real demo thread: its choices, then "Continuing at … · Cancel". */
function LimitCard({ threadId }: { readonly threadId: string }) {
  const actions = useLimitActions(threadId);
  return (
    <div className="flex flex-col gap-8" data-limit-thread={threadId}>
      <ThreadScope {...actions}>
        <NoticeLine item={LIMIT_NOTICE as Extract<Item, { kind: 'notice' }>} />
      </ThreadScope>
      <ContinuingLine threadId={threadId} />
    </div>
  );
}

/** Every continuation the host keeps, by thread (survives restarts). */
function Continuations() {
  const list = useContinuations();
  return (
    <output className="font-code text-micro text-ink-3" data-continuations="">
      {list.map((entry) => `${entry.threadId} @ ${new Date(entry.at).toISOString()}`).join(', ')}
    </output>
  );
}

export function ServicesPage() {
  // The popover drawn open below is the app's own: its last line follows the language too.
  const usageWords = useStrings(usageStrings);
  const language = useLanguage();
  // Fixtures before anything below mounts; the toggle switches before the pieces remount.
  const [live, setLive] = useState(() => {
    freezeUsage({ limits: LIMITS, providers: PROVIDERS });
    return false;
  });
  const toggleLive = (): void => {
    freezeUsage(live ? { limits: LIMITS, providers: PROVIDERS } : null);
    setLive(!live);
  };
  const [threadId, setThreadId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<readonly Decision[]>([]);
  const [probe, setProbe] = useState(() => JSON.stringify(soundProbe()));

  const [opened, setOpened] = useState('');
  const [samples, setSamples] = useState(false);
  // What the palette or a notification opens, shown here (the Code section registers its own).
  useEffect(() => registerOpener('thread', ({ threadId: id }) => setOpened(`thread ${id}`)), []);

  const newThread = async (title: string, model = 'demo-swift'): Promise<string> => {
    const info = await host.call('machine.info');
    const thread = await host.call('sessions.createThread', {
      scope: { kind: 'scratch' },
      cwd: info.dataDir,
      providerId: 'demo',
      controls: { model },
      title,
      instructions: null,
    });
    return thread.id;
  };

  const startThread = async (): Promise<void> => {
    setThreadId(await newThread('Limit demo', 'demo-deep'));
  };

  /**
   * The demo tool asks for an approval once the window is away: unfocused, or
   * hidden by its close button (or by a test). Waits on the window's own
   * events, so nothing runs until then.
   */
  const [armed, setArmed] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const askWhenAway = async (): Promise<void> => {
    const id = await newThread('Request demo');
    setAsking(id);
    setArmed(true);
    await new Promise<void>((resolve) => {
      let off = (): void => undefined;
      const away = (): void => {
        window.removeEventListener('blur', away);
        off();
        resolve();
      };
      off = onWindowVisibility((visibility) => {
        if (visibility === 'hidden') away();
      });
      window.addEventListener('blur', away);
    });
    setArmed(false);
    await host.call('sessions.send', {
      threadId: id,
      text: 'approve',
      attachments: [],
      whenBusy: 'queue',
    });
  };

  /** Ends the demo turn that waits on its request, so quitting has nothing to ask about. */
  const stopAsking = async (): Promise<void> => {
    if (asking === null) return;
    await host.call('sessions.interrupt', { threadId: asking });
    setAsking(null);
  };

  const sendLimit = async (): Promise<void> => {
    if (threadId === null) return;
    await host.call('sessions.send', {
      threadId,
      text: 'limit',
      attachments: [],
      whenBusy: 'queue',
    });
  };

  const readDecisions = async (): Promise<void> => {
    setDecisions(await host.call('notify.decisions'));
  };

  const openPalette = async (): Promise<void> => {
    if (!samples) {
      await newThread('Fix the login form');
      await newThread('Speed up the settings search');
      setSamples(true);
    }
    commandPalette.open();
  };

  return (
    <div className="flex flex-col gap-16 p-24" data-services-page="">
      <header className="flex flex-wrap items-center gap-8">
        <h1 className="text-ui font-medium text-ink">App services</h1>
        <Button size={28} variant={live ? 'primary' : 'outline'} onClick={toggleLive}>
          {live ? 'Live usage' : 'Fixture usage'}
        </Button>
        <Button size={28} variant="outline" onClick={() => openSettings('notifications')}>
          Notifications settings
        </Button>
        <Button
          size={28}
          variant="outline"
          onClick={() => showUpdateState({ kind: 'ready', version: '0.9.0' })}
        >
          Pretend an update is ready
        </Button>
      </header>

      {
        <div key={live ? 'live' : 'fixture'} className="flex flex-col gap-16">
          <Block shot="usage" title="Usage ring (demo, other, all) and its popover">
            <div className="flex items-center gap-16" data-usage-rings="">
              <UsageIndicator providerId="demo" />
              <UsageIndicator providerId="other" />
              <UsageIndicator />
            </div>
            {!live && (
              <div
                className="ui-popover ui-glass usage-popover"
                data-weight="thick"
                data-static-popover=""
              >
                <UsageList limits={LIMITS} providers={PROVIDERS} now={Date.now()} single={false} />
                <p className="usage-updated">
                  {usageWords.updated(durationText(2 * 60_000, language))}
                </p>
              </div>
            )}
          </Block>

          <Block shot="warning" title="Composer warning line (demo, other)">
            <UsageWarning providerId="demo" />
            <UsageWarning providerId="other" />
          </Block>

          <Block shot="limit" title="Limit card on a demo thread">
            {threadId === null ? (
              <Button size={28} variant="outline" onClick={() => void startThread()}>
                Start a demo thread
              </Button>
            ) : (
              <>
                <LimitCard threadId={threadId} />
                <Button size={28} variant="quiet" onClick={() => void sendLimit()}>
                  Send “limit” to the demo tool
                </Button>
              </>
            )}
            <Continuations />
          </Block>
        </div>
      }

      <Block shot="notify" title="Notifications: sounds and decisions">
        <div className="flex flex-wrap items-center gap-8">
          <Button
            size={28}
            variant="outline"
            onClick={() =>
              void playSound('finished').then(() => setProbe(JSON.stringify(soundProbe())))
            }
          >
            Play “finished”
          </Button>
          <Button
            size={28}
            variant="outline"
            onClick={() =>
              void playSound('needsYou').then(() => setProbe(JSON.stringify(soundProbe())))
            }
          >
            Play “needs you”
          </Button>
          <Button
            size={28}
            variant="quiet"
            onClick={() =>
              void playSound('finished', 0).then(() => setProbe(JSON.stringify(soundProbe())))
            }
          >
            Play muted
          </Button>
          <Button size={28} variant="quiet" onClick={() => setProbe(JSON.stringify(soundProbe()))}>
            Read the audio graph
          </Button>
          <Button size={28} variant="quiet" onClick={() => void readDecisions()}>
            Read decisions
          </Button>
          <Button
            size={28}
            variant="outline"
            onClick={() => void askWhenAway()}
            data-armed={armed ? '' : undefined}
          >
            {armed ? 'Waiting for the window to be away…' : 'Ask once the window is away'}
          </Button>
          {asking !== null && !armed && (
            <Button size={28} variant="quiet" onClick={() => void stopAsking()}>
              Stop the demo request
            </Button>
          )}
        </div>
        <output className="font-code text-micro text-ink-3" data-sound-probe="">
          {probe}
        </output>
        <ul className="flex flex-col gap-4 font-code text-micro text-ink-2" data-decisions="">
          {decisions.map((decision) => (
            <li key={`${decision.at}-${decision.title}`}>
              {decision.kind} · {decision.reason} · {decision.title}
            </li>
          ))}
        </ul>
      </Block>

      <Block shot="palette" title="Palette with sample threads (type to search)">
        <Button size={28} variant="outline" onClick={() => void openPalette()}>
          Open the palette
        </Button>
        <output className="font-code text-micro text-ink-3" data-opened="">
          {opened}
        </output>
      </Block>

      <Block shot="welcome" title="Welcome screen">
        <Button size={28} variant="outline" onClick={openWelcome}>
          Show the welcome screen
        </Button>
      </Block>
      <Onboarding />
    </div>
  );
}
