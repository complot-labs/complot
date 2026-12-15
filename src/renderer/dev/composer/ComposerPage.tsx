import { type ReactNode, useMemo, useRef, useState } from 'react';
import type {
  ContextUsage,
  ProviderId,
  ProviderStatus,
  SessionControl,
  ThreadState,
} from '../../../shared/sessions';
import {
  Composer,
  type ComposerDraft,
  type ComposerHandle,
  type ComposerMessage,
  type WorkspaceChoice,
} from '../../features/composer';
import { createStore, useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { IconButton } from '../../ui/IconButton';
import { Segmented } from '../../ui/Segmented';
import { Page, Section } from '../gallery/parts';
import { STAGE, Toolbar } from '../gallery/Toolbar';
import {
  attachSource,
  BRANCHES,
  CONTROLS,
  commandsFor,
  DRAFT_ATTACHED,
  DRAFT_LONG,
  DRAFT_SHORT,
  DRAFT_TEXT,
  notInstalled,
  PROJECTS,
  PROVIDERS,
  searchFiles,
  type ToolId,
  withUnavailable,
  withValues,
} from './fixtures';

const stageWidth = createStore<number>(STAGE.max);

interface DemoProps {
  /** Names the specimen for screenshots and tests. */
  readonly id: string;
  readonly tool: ToolId | null;
  readonly providers?: readonly ProviderStatus[];
  readonly controls?: readonly SessionControl[];
  readonly state?: ThreadState;
  readonly started?: boolean;
  readonly draft?: ComposerDraft;
  readonly context?: ContextUsage | null;
  readonly canSwitch?: boolean;
  /** A begun conversation: the other ready tools' models hand it over. */
  readonly handOff?: boolean;
  readonly strip?: boolean;
  readonly microphone?: boolean;
  readonly recording?: boolean;
  /** Sends take this long and then fail or succeed. */
  readonly send?: 'slow' | 'fails';
  readonly width?: number;
  readonly onSent?: (message: ComposerMessage) => void;
  readonly note?: (text: string) => void;
}

/** One composer over in-memory state: what its owner would hold for a thread. */
function Demo({
  id,
  tool: firstTool,
  providers = PROVIDERS,
  controls: firstControls,
  state,
  started,
  draft,
  context,
  canSwitch,
  handOff,
  strip,
  microphone,
  recording,
  send,
  width,
  onSent,
  note,
}: DemoProps) {
  const [tool, setTool] = useState(firstTool);
  const [controls, setControls] = useState<readonly SessionControl[]>(
    firstControls ?? (firstTool === null ? [] : CONTROLS[firstTool]),
  );
  const [project, setProject] = useState<string | null>('p1');
  const [workspace, setWorkspace] = useState<WorkspaceChoice>('worktree');
  const [branch, setBranch] = useState<string | null>('main');
  const handle = useRef<ComposerHandle>(null);
  const commands = useMemo(
    () => (tool === null ? [] : commandsFor(tool, (command) => note?.(`command ${command}`))),
    [tool, note],
  );

  return (
    <div
      data-specimen={id}
      className="flex w-full min-w-0 flex-col"
      style={width === undefined ? undefined : { width, maxWidth: '100%' }}
    >
      <Composer
        ref={handle}
        threadId={id}
        providers={providers}
        providerId={tool as ProviderId | null}
        controls={controls}
        onControlChange={(controlId, value) => {
          setControls((before) =>
            before.map((entry) => (entry.id === controlId ? { ...entry, value } : entry)),
          );
          note?.(`${controlId} = ${value}`);
        }}
        canSwitchProvider={canSwitch === true}
        onProviderChange={({ providerId, modelId }) => {
          const next = providerId as ToolId;
          setTool(next);
          setControls(withValues(CONTROLS[next], { model: modelId }));
          note?.(`tool = ${providerId}, model = ${modelId}`);
        }}
        {...(handOff === true
          ? {
              onHandOff: ({ providerId, modelId }: { providerId: string; modelId: string }) =>
                note?.(`hand off to ${providerId}, model = ${modelId}`),
            }
          : {})}
        loadControls={(providerId) =>
          new Promise((resolve) => {
            setTimeout(() => resolve(CONTROLS[providerId as ToolId]), 80);
          })
        }
        onOpenProviderSettings={(providerId) => note?.(`open settings of ${providerId ?? 'tools'}`)}
        state={state ?? 'idle'}
        started={started === true}
        context={context ?? null}
        files={searchFiles}
        commands={commands}
        attach={attachSource}
        initialDraft={draft}
        onDraftChange={(next, thread) =>
          note?.(
            `draft of ${thread}: ${next === null ? 'empty' : `${next.text.length} characters`}`,
          )
        }
        onSend={(message) => {
          onSent?.(message);
          note?.(`send (${message.whenBusy}): ${message.text.slice(0, 60)}`);
          if (send === undefined) return;
          return new Promise<void>((resolve, reject) => {
            setTimeout(
              () =>
                send === 'fails' ? reject(new Error('The tool is not answering.')) : resolve(),
              1500,
            );
          });
        }}
        onStop={() => note?.('stop')}
        microphone={
          microphone === true ? (
            <IconButton label="Dictate" icon="mic" tooltipSide="top" />
          ) : undefined
        }
        recording={
          recording === true ? (
            <span className="flex items-center gap-8 text-meta text-ink-3">
              <span data-numeric="">0:07</span>
              <IconButton label="Stop dictating" icon="square" tooltipSide="top" />
            </span>
          ) : undefined
        }
        {...(strip === true
          ? {
              contextStrip: {
                project: {
                  value: project,
                  options: PROJECTS,
                  onChange: setProject,
                  onAdd: () => note?.('add a folder'),
                },
                workspace: { value: workspace, onChange: setWorkspace },
                ...(workspace === 'worktree'
                  ? {
                      branch: {
                        value: branch,
                        options: () =>
                          new Promise((resolve) => {
                            setTimeout(() => resolve(BRANCHES), 60);
                          }),
                        onChange: setBranch,
                      },
                    }
                  : {}),
              },
            }
          : {})}
      />
    </div>
  );
}

function Case({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <span className="text-meta text-ink-3">{label}</span>
      {children}
    </div>
  );
}

const TOOLS: readonly { readonly value: ToolId; readonly label: string }[] = [
  { value: 'claude', label: 'One access control' },
  { value: 'codex', label: 'Two access controls' },
  { value: 'opencode', label: 'Variant, long list' },
  { value: 'grok', label: 'No effort, no approvals' },
  { value: 'cursor', label: 'A mode of its own' },
];

const STATES: readonly { readonly value: ThreadState; readonly label: string }[] = [
  { value: 'idle', label: 'Idle' },
  { value: 'running', label: 'Running' },
  { value: 'waiting', label: 'Waiting' },
];

const HALF: ContextUsage = { usedTokens: 124_000, windowTokens: 200_000 };

/** The live composer: pick a tool and a thread state, type, attach, send; the log shows what goes out. */
function Live() {
  const [tool, setTool] = useState<ToolId>('claude');
  const [state, setState] = useState<ThreadState>('idle');
  const [log, setLog] = useState<readonly string[]>([]);
  const note = useMemo(
    () => (text: string) => setLog((before) => [text, ...before].slice(0, 6)),
    [],
  );
  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-wrap items-center gap-12">
        <Segmented label="Tool" value={tool} onValueChange={setTool} options={TOOLS} />
        <Segmented label="Thread" value={state} onValueChange={setState} options={STATES} />
        <Button size={28} variant="outline" onClick={() => setLog([])}>
          Clear log
        </Button>
      </div>
      <Demo
        key={tool}
        id="live"
        tool={tool}
        state={state}
        started={state !== 'idle'}
        context={HALF}
        canSwitch={state === 'idle'}
        strip={state === 'idle'}
        microphone
        note={note}
      />
      <ol data-log="" className="flex min-h-96 flex-col gap-2 text-meta text-ink-3">
        {log.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a log of identical lines is still a list of lines
          <li key={index} className="truncate">
            {line}
          </li>
        ))}
      </ol>
    </div>
  );
}

const THREADS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'thread-one', label: 'Thread one' },
  { value: 'thread-two', label: 'Thread two' },
];

/** Two threads, one composer: the owner keeps each thread's draft and hands it back. */
function Threads() {
  const [thread, setThread] = useState('thread-one');
  const [controls, setControls] = useState(CONTROLS.claude);
  const drafts = useRef(new Map<string, ComposerDraft>());
  return (
    <div data-specimen="threads" className="flex w-full min-w-0 flex-col gap-8">
      <Segmented
        label="Thread"
        value={thread}
        onValueChange={setThread}
        options={THREADS}
        className="self-start"
      />
      <Composer
        threadId={thread}
        providers={PROVIDERS}
        providerId={'claude' as ProviderId}
        controls={controls}
        onControlChange={(controlId, value) =>
          setControls((before) =>
            before.map((entry) => (entry.id === controlId ? { ...entry, value } : entry)),
          )
        }
        files={searchFiles}
        attach={attachSource}
        initialDraft={drafts.current.get(thread)}
        onDraftChange={(draft, owner) => {
          if (draft === null) drafts.current.delete(owner);
          else drafts.current.set(owner, draft);
        }}
        onSend={() => {}}
      />
    </div>
  );
}

const WIDTHS = [260, 300, 360, 480, 560, 736] as const;

export function ComposerPage() {
  const stage = useStore(stageWidth);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-none flex-col gap-8 px-16 py-8 hairline-b">
        <Toolbar stage={stage} onStageChange={(width) => stageWidth.set(width)} />
      </header>
      <div data-gallery-scroll="" className="min-h-0 flex-1 scroll-y">
        <div
          className="@container mx-auto min-h-full"
          style={stage >= STAGE.max ? undefined : { maxWidth: stage }}
          data-stage={stage >= STAGE.max ? 'full' : stage}
        >
          <Page
            title="Composer"
            lead="The editor and the row of controls under it, built from what each tool reports. Every noun and value in a control is the tool's own."
          >
            <Section
              title="Live"
              note="Type @ or /, paste a picture, drop files, press Up when empty."
            >
              <Live />
            </Section>

            <Section title="Tools" note="The same component over four different control sets.">
              <Case label="One access control, an effort control">
                <Demo id="tool-claude" tool="claude" context={HALF} />
              </Case>
              <Case label="Two access controls, careful values">
                <Demo id="tool-codex" tool="codex" context={HALF} />
              </Case>
              <Case label="A variant in place of effort, a long grouped list, one more control">
                <Demo id="tool-opencode" tool="opencode" />
              </Case>
              <Case label="No effort levels; it cannot ask before it acts and takes no pictures">
                <Demo id="tool-grok" tool="grok" />
              </Case>
              <Case label="A begun conversation: the other ready tools' models hand it over">
                <Demo id="tool-handoff" tool="claude" started handOff context={HALF} />
              </Case>
            </Section>

            <Section title="Content">
              <Case label="With text">
                <Demo id="text" tool="claude" draft={DRAFT_TEXT} context={HALF} />
              </Case>
              <Case label="With attachments: a mention, a picture, a file, a folder, a folded paste">
                <Demo id="attached" tool="claude" draft={DRAFT_ATTACHED} context={HALF} />
              </Case>
              <Case label="A long draft: grows to 40 % of the window, then scrolls">
                <Demo id="long" tool="codex" draft={DRAFT_LONG} />
              </Case>
            </Section>

            <Section
              title="Access"
              note="Only a value that stops asking reads in the warning tone."
            >
              <Case label="Elevated">
                <Demo
                  id="elevated"
                  tool="claude"
                  controls={withValues(CONTROLS.claude, { permissionMode: 'acceptEdits' })}
                />
              </Case>
              <Case label="Unrestricted, both controls">
                <Demo
                  id="unrestricted"
                  tool="codex"
                  controls={withValues(CONTROLS.codex, {
                    approvalPolicy: 'never',
                    sandbox: 'danger-full-access',
                  })}
                />
              </Case>
              <Case label="An option that cannot be picked says why">
                <Demo
                  id="unavailable"
                  tool="claude"
                  controls={withUnavailable(
                    CONTROLS.claude,
                    'permissionMode',
                    'auto',
                    'Auto mode is turned off in the settings of this tool',
                  )}
                />
              </Case>
            </Section>

            <Section title="States">
              <Case label="A turn runs, nothing typed: Stop">
                <Demo id="running" tool="claude" state="running" started context={HALF} />
              </Case>
              <Case label="A turn runs, text typed, the tool can be steered: queue or steer">
                <Demo
                  id="running-text"
                  tool="claude"
                  state="running"
                  started
                  draft={DRAFT_SHORT}
                  context={HALF}
                />
              </Case>
              <Case label="A turn runs, text typed, the tool cannot be steered: queue">
                <Demo id="running-queue" tool="codex" state="running" started draft={DRAFT_SHORT} />
              </Case>
              <Case label="Waiting for an answer: the editor stays usable, a send queues">
                <Demo id="waiting" tool="claude" state="waiting" started draft={DRAFT_SHORT} />
              </Case>
              <Case label="Sending takes a moment (press Send)">
                <Demo id="sending" tool="claude" draft={DRAFT_SHORT} send="slow" />
              </Case>
              <Case label="Sending fails: the message comes back (press Send)">
                <Demo id="send-fails" tool="claude" draft={DRAFT_SHORT} send="fails" />
              </Case>
              <Case label="Context nearly full">
                <Demo
                  id="context-full"
                  tool="claude"
                  context={{ usedTokens: 193_000, windowTokens: 200_000 }}
                />
              </Case>
              <Case label="With the microphone slot">
                <Demo id="microphone" tool="claude" microphone context={HALF} />
              </Case>
              <Case label="Recording: the slot takes the right group">
                <Demo id="recording" tool="claude" recording context={HALF} />
              </Case>
              <Case label="A thread that has not started: where it will run">
                <Demo id="strip" tool="claude" canSwitch strip />
              </Case>
              <Case label="Each thread keeps its own draft, chips included">
                <Threads />
              </Case>
            </Section>

            <Section title="Blocked" note="A reason and the one action that fixes it.">
              <Case label="No tool set up">
                <Demo id="no-tool" tool={null} providers={[]} />
              </Case>
              <Case label="Signed out">
                <Demo id="signed-out" tool="antigravity" />
              </Case>
              <Case label="Signed out, in a thread that may still change tool">
                <Demo id="signed-out-switch" tool="antigravity" canSwitch />
              </Case>
              <Case label="Not installed">
                <Demo id="not-installed" tool="codex" providers={[notInstalled('codex')]} />
              </Case>
            </Section>

            <Section title="Widths" note="Labels, then marks and glyphs, then the overflow menu.">
              {WIDTHS.map((width) => (
                <Case key={width} label={`${width} px`}>
                  <Demo id={`w${width}-claude`} tool="claude" width={width} context={HALF} />
                  <Demo id={`w${width}-codex`} tool="codex" width={width} context={HALF} />
                  <Demo id={`w${width}-opencode`} tool="opencode" width={width} />
                </Case>
              ))}
            </Section>
          </Page>
        </div>
      </div>
    </div>
  );
}
