import { useMemo, useState } from 'react';
import { agyStrings } from '../../../host/sessions/drivers/antigravity/strings';
import { codexStrings } from '../../../host/sessions/drivers/codex/strings';
import { cursorStrings } from '../../../host/sessions/drivers/cursor/strings';
import type { Item, PersonRequest, ProviderStatus } from '../../../shared/sessions';
import type { UpdateState } from '../../../shared/updates';
import { agentsStore } from '../../features/agents/store';
import { codeStrings } from '../../features/code/strings';
import { Composer } from '../../features/composer';
import { NoticeLine, RequestCard, ThreadScope } from '../../features/thread';
import { showUpdateState } from '../../features/updates/store';
import type {
  DictationError,
  DictationNotice,
  DictationPhase,
} from '../../features/voice/dictation';
import { RecorderStrip } from '../../features/voice/RecorderStrip';
import type { Dictation } from '../../features/voice/useDictation';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui';
import { CONTROLS, PROVIDERS } from '../composer/fixtures';
import { Page, Section, Specimen } from '../gallery/parts';

/**
 * States a scripted run cannot reach with the scripted tool alone, held still for a picture
 * (`#/dev/states`): the recorder strip at each moment of a take, every state of the app's own
 * update, a tool's one-time setup in that tool's words, and the tools an agent cannot run on.
 * Nothing here opens the microphone, looks for an update or starts a tool. The product's own
 * components follow the language; the page's headings are for the team.
 */

const nothing = (): void => undefined;

/** Two seconds of speech: one value per 50 ms, a few words with breaths between them. */
const LEVELS: readonly number[] = Array.from({ length: 96 }, (_, index) => {
  const word = Math.sin(index / 5.5) * Math.sin(index / 2.3);
  const breath = index % 31 > 26 ? 0.04 : 1;
  return Math.max(0.02, Math.min(1, Math.abs(word) * 0.78 * breath + 0.03));
});

function take(
  phase: DictationPhase,
  extra: {
    readonly notice?: DictationNotice;
    readonly error?: DictationError;
    readonly elapsedMs?: number;
    readonly quiet?: boolean;
    readonly fetch?: { readonly received: number; readonly total: number };
  } = {},
): Dictation {
  return {
    enabled: true,
    phase,
    active: true,
    level: extra.quiet === true ? 0.02 : 0.4,
    levels: extra.quiet === true ? LEVELS.map(() => 0.02) : LEVELS,
    elapsedMs: extra.elapsedMs ?? 12_400,
    partial: '',
    fetch: extra.fetch ?? null,
    notice: extra.notice ?? null,
    error: extra.error ?? null,
    start: nothing,
    stop: nothing,
    cancel: nothing,
    toggle: nothing,
    press: nothing,
    release: nothing,
    retry: nothing,
    dismiss: nothing,
    claim: () => nothing,
    attachLive: () => nothing,
  };
}

const TAKES: readonly {
  readonly id: string;
  readonly label: string;
  readonly dictation: Dictation;
}[] = [
  {
    id: 'fetching',
    label: 'First press: the voice model is on its way',
    dictation: take('fetching', { fetch: { received: 310_000_000, total: 741_604_224 } }),
  },
  { id: 'recording', label: 'Recording', dictation: take('recording') },
  {
    id: 'silence',
    label: 'Recording, nothing heard',
    dictation: take('recording', { notice: 'silence', quiet: true, elapsedMs: 6_000 }),
  },
  {
    id: 'transcribing',
    label: 'Stopped: turning the take into text',
    dictation: take('finishing', { elapsedMs: 74_000 }),
  },
  {
    id: 'loading',
    label: 'Stopped: the speech model is still loading',
    dictation: take('finishing', { notice: 'loading', elapsedMs: 3_000 }),
  },
  {
    id: 'no-microphone',
    label: 'No microphone',
    dictation: take('error', {
      error: { code: 'no_microphone', detail: 'NotFoundError', canRetry: false },
    }),
  },
  {
    id: 'engine-stopped',
    label: 'The engine stopped, the take is kept',
    dictation: take('error', {
      error: { code: 'engine_stopped', detail: 'exit 3221225477', canRetry: true },
    }),
  },
];

function VoiceStrips() {
  return (
    <div className="flex max-w-column flex-col gap-24">
      {TAKES.map(({ id, label, dictation }) => (
        <Specimen key={id} label={label} column>
          <div data-specimen={`voice-${id}`} className="flex w-full min-w-0 flex-col">
            <Composer
              threadId={`states-voice-${id}`}
              providers={PROVIDERS}
              providerId="claude"
              controls={CONTROLS.claude}
              onControlChange={nothing}
              onSend={nothing}
              recording={<RecorderStrip dictation={dictation} />}
            />
          </div>
        </Specimen>
      ))}
    </div>
  );
}

const HOUR = 3_600_000;

function updates(now: number): readonly { readonly id: string; readonly state: UpdateState }[] {
  return [
    { id: 'none', state: { kind: 'none' } },
    { id: 'idle-never', state: { kind: 'idle', checkedAt: null } },
    { id: 'idle', state: { kind: 'idle', checkedAt: now - 3 * HOUR } },
    { id: 'checking', state: { kind: 'checking', checkedAt: now - 3 * HOUR } },
    { id: 'downloading-unknown', state: { kind: 'downloading', version: '0.9.0', percent: null } },
    { id: 'downloading', state: { kind: 'downloading', version: '0.9.0', percent: 42 } },
    { id: 'ready', state: { kind: 'ready', version: '0.9.0' } },
    { id: 'restarting', state: { kind: 'restarting', version: '0.9.0' } },
    {
      id: 'error',
      state: {
        kind: 'error',
        message: 'The update could not be verified',
        checkedAt: now - 5 * 60_000,
        installer: 'https://updates.example.test/Complot-Setup-0.9.0.exe',
      },
    },
    // The updater gave no reason; the release had been read, so its installer is known.
    {
      id: 'error-silent',
      state: {
        kind: 'error',
        message: '',
        checkedAt: now - 5 * 60_000,
        installer: 'https://updates.example.test/Complot-Setup-0.9.0.exe',
      },
    },
    // No reason and no release read (the feed did not answer): trying again is what is left.
    {
      id: 'error-unread',
      state: { kind: 'error', message: '', checkedAt: now - 5 * 60_000, installer: null },
    },
  ];
}

function Updates() {
  const [now] = useState(() => Date.now());
  const [shown, setShown] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-8">
      {updates(now).map(({ id, state }) => (
        <Button
          key={id}
          size={28}
          variant="outline"
          data-update-state={id}
          onClick={() => {
            showUpdateState(state);
            setShown(id);
          }}
        >
          {id}
        </Button>
      ))}
      <output className="text-meta text-ink-3" data-update-shown="">
        {shown}
      </output>
    </div>
  );
}

const T0 = Date.UTC(2026, 11, 5, 15, 0, 0);

/** The two kinds of setup Codex offers, in its own words (they are the tool's, in any language). */
const SETUP_ELEVATED = 'Set up default sandbox (requires Administrator permissions)';
const SETUP_UNELEVATED = 'Use non-admin sandbox (higher risk if prompt injected)';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

function CodexSandbox() {
  const words = useStrings(codexStrings);
  const code = useStrings(codeStrings);
  const notice = (id: string, level: NoticeItem['notice']['level'], code: string, text: string) =>
    ({
      id,
      seq: 0,
      turnId: null,
      at: T0,
      kind: 'notice',
      notice: { level, code, text, resetsAt: null },
    }) satisfies NoticeItem;
  const request = useMemo<PersonRequest>(
    () => ({
      id: 'sandbox-states',
      type: 'question',
      title: words.sandboxSetup('notConfigured'),
      detail: null,
      questions: [],
      choices: [
        { id: 'elevated', label: SETUP_ELEVATED, role: 'allow' },
        { id: 'unelevated', label: SETUP_UNELEVATED, role: 'other' },
        { id: 'later', label: words.sandboxLater, role: 'deny', dismisses: true },
      ],
      state: 'pending',
      answeredWith: null,
    }),
    [words],
  );
  const later = useMemo<PersonRequest>(
    () => ({ ...request, id: 'sandbox-states-later', state: 'answered', answeredWith: 'later' }),
    [request],
  );
  return (
    <ThreadScope
      className="flex max-w-column flex-col gap-16"
      // The Code section's action on the "Not now" line; held still here, it asks nothing.
      noticeChoices={(item) =>
        item.notice.code === 'sandboxSkipped'
          ? [{ id: 'setup-again', label: code.setupAgain, onSelect: nothing }]
          : []
      }
    >
      <div data-specimen="codex-sandbox" className="flex flex-col gap-16">
        <NoticeLine
          item={notice(
            's-not-ready',
            'warn',
            'sandboxNotReady',
            words.sandboxNotReady('notConfigured'),
          )}
        />
        <RequestCard request={request} onAnswer={nothing} />
        <NoticeLine item={notice('s-ready', 'info', 'sandboxReady', words.sandboxReady)} />
        <NoticeLine
          item={notice(
            's-failed',
            'error',
            'sandboxSetupFailed',
            words.sandboxFailed('The setup was cancelled at the Windows prompt'),
          )}
        />
        <NoticeLine
          item={notice('s-unknown', 'warn', 'sandboxSetupUnknown', words.sandboxNoAnswer)}
        />
      </div>
      {/* "Not now", the line it leaves with its action, and what "Ask again" says. */}
      <div data-specimen="codex-sandbox-later" className="flex flex-col gap-16">
        <RequestCard request={later} onAnswer={nothing} />
        <NoticeLine item={notice('s-skipped', 'warn', 'sandboxSkipped', words.sandboxSkipped)} />
        <NoticeLine item={notice('s-again', 'info', 'sandboxOfferedAgain', words.sandboxAgain)} />
      </div>
    </ThreadScope>
  );
}

/**
 * The tools of the create dialog and of an agent's header, as six installed tools would report
 * themselves: the ones the page was started with stay first (the scripted tool answers for its
 * controls), then a tool that is ready and cannot carry an agent, with its own reason, one that
 * is signed out and one that is not installed.
 */
function AgentTools() {
  const agy = useStrings(agyStrings);
  const cursor = useStrings(cursorStrings);
  const codex = useStrings(codexStrings);
  const [seeded, setSeeded] = useState(false);
  const tool = (id: string, name: string, extra: Partial<ProviderStatus>): ProviderStatus => ({
    id,
    name,
    state: 'ready',
    reason: null,
    version: '1.0.0',
    path: null,
    account: null,
    capabilities: ['approvals', 'interrupt', 'images', 'resume', 'tools', 'instructions'],
    missing: {},
    ...extra,
  });
  const seed = (): void => {
    agentsStore.set((before) => ({
      ...before,
      providers: [
        ...before.providers.filter((entry) => entry.id === 'demo'),
        tool('antigravity', 'Antigravity', {
          version: '1.4.4',
          capabilities: ['approvals', 'interrupt'],
          missing: { instructions: agy.instructions, tools: agy.tools },
        }),
        tool('cursor', 'Cursor', {
          version: '2026.09.02',
          capabilities: ['approvals', 'interrupt', 'tools'],
          missing: { instructions: cursor.instructions },
        }),
        tool('codex', 'Codex', {
          state: 'signedOut',
          reason: codex.signedOut,
          capabilities: [],
        }),
      ],
    }));
    setSeeded(true);
  };
  return (
    <div className="flex items-center gap-8">
      <Button size={28} variant="outline" data-seed-agent-tools="" onClick={seed}>
        Seed the tools of Agents
      </Button>
      <output className="text-meta text-ink-3" data-agent-tools-seeded="">
        {seeded ? 'seeded' : ''}
      </output>
    </div>
  );
}

export function StatesPage() {
  return (
    <Page
      title="States for review"
      lead="States the scripted tool cannot reach, held still: the recorder strip, the app's update, a tool's own setup, the tools an agent cannot run on."
    >
      <Section
        title="Recorder strip"
        note="The message pill while it dictates, at each moment of a take."
      >
        <VoiceStrips />
      </Section>
      <Section title="Update" note="Each state as main reports it; Settings › About shows it.">
        <Updates />
      </Section>
      <Section
        title="A tool's one-time setup"
        note="Codex's Windows sandbox, in the driver's own lines: the notice, the question, and how it ends."
      >
        <CodexSandbox />
      </Section>
      <Section
        title="Tools of Agents"
        note="Seeds the list the create dialog and an agent's header choose from."
      >
        <AgentTools />
      </Section>
    </Page>
  );
}
