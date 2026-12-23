import type { Contract } from '../../shared/contract';
import { POCKET_KEYS, POCKET_LIMITS, POCKET_SCREEN, type PocketKey } from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import type { EventName, MethodName, PeerGate } from '../../shared/rpc/spec';
import type { ProviderLimits, ProviderStatus } from '../../shared/sessions';
import type { UpdateState } from '../../shared/updates';
import * as s from './shapes';
import type { Visit } from './visit';

/**
 * The closed list: everything a paired phone may call or hear, each with its reason, and
 * everything it may not, each with its own. The types below ask for a line for every method and
 * every event of the contract, and `gate.test.ts` for every one a running host answers: whoever
 * adds one decides here whether a phone gets it.
 *
 * An open method says what it takes, field by field (`shapes.ts`), and what must be true of it
 * (`check`): the values it is run with are the gate's own. `out` takes from the answer what is
 * nobody's business outside this computer: accounts, environments, addresses with a sign-in in
 * them, where programs are.
 */
interface Open {
  readonly why: string;
  readonly takes: s.Shape<unknown>;
  /** What the shape cannot know: that it exists, that it is his, that it asks no more than it may. */
  readonly check?: (params: never, visit: Visit) => unknown;
  readonly out?: (answer: never, visit: Visit) => unknown;
  /** Answered by the visit itself, not by a domain. */
  readonly here?: (params: never, visit: Visit) => unknown;
  /** A list or a whole that changes little: a page that comes back hears `same`. */
  readonly keeps?: true;
}
interface Closed {
  readonly closed: string;
}
type Rule = Open | Closed;

const ID = s.shape({ id: s.id });
const NAMED = s.shape({ id: s.word });
const THREAD = s.shape({ threadId: s.id });
const FOLDER = s.shape({ folder: s.word });
const TEXT = s.text(200_000);
const VIA = s.maybe(s.oneOf('press', 'key'));
const DRAWN = s.maybe(s.shape({ itemId: s.uuid, turnId: s.uuid }));
const PICTURES = s.list(
  s.shape({ kind: s.oneOf('image', 'file'), path: s.word, name: s.word }),
  10,
);
const CONTROLS = s.map(s.word, 64);
/** A field of a change that a phone never fills: it stays as it is. */
const KEPT = s.orNull(s.oneOf(null));
const REPO = s.shape({ host: s.oneOf('github'), owner: s.id, name: s.word });
const SHA: s.Shape<string> = (value, name) =>
  typeof value === 'string' && /^[0-9a-f]{7,64}$/i.test(value)
    ? value
    : s.refuse(`${name} is not a commit`);
/** A branch as git may be given one: never an option, never two words. */
const REF: s.Shape<string> = (value, name) =>
  typeof value === 'string' && /^(?!-)[^\s~^:?*[\\]{1,250}$/.test(value) && !value.includes('..')
    ? value
    : s.refuse(`${name} is not a branch`);
const SNAPSHOT: s.Shape<string> = (value, name) =>
  typeof value === 'string' &&
  /^refs\/complot\/snapshots\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9._-]{1,80}$/.test(value)
    ? value
    : s.refuse(`${name} is not a snapshot`);
const FILE_ID: s.Shape<string> = (value, name) =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
    ? value
    : s.refuse(`${name} is not a file's name`);
/** A point of a page as its pictures show it. Whether it is on the page is asked there. */
const AT = s.within(0, 10_000);
const BY = s.within(-10_000, 10_000);
const ANSWER = s.shape({
  choiceId: s.orNull(s.word),
  text: s.orNull(s.text(20_000)),
  picks: s.map(s.list(s.word, 50), 50),
  texts: s.maybe(s.map(s.text(20_000), 50)),
  note: s.maybe(s.orNull(s.text(20_000))),
});
const SHIP_ACTIONS = [
  'commit',
  'commitPush',
  'commitPushOpen',
  'push',
  'pushOpen',
  'open',
  'pull',
  'merge',
] as const;

/** What a thread changed, and nothing else of its repository: no commit or range by name. */
const SCOPE: s.Shape<unknown> = (value, name) => {
  switch ((value as { kind?: unknown } | null)?.kind) {
    case 'uncommitted':
    case 'staged':
    case 'unstaged':
      return s.shape({ kind: s.word })(value, name);
    case 'branch':
      return s.shape({ kind: s.word, base: s.orNull(REF) })(value, name);
    case 'snapshots':
      return s.shape({ kind: s.word, from: SNAPSHOT, to: s.orNull(SNAPSHOT) })(value, name);
    default:
      return s.refuse(`${name} is not a scope`);
  }
};

const THREAD_SCOPE: s.Shape<unknown> = (value, name) => {
  switch ((value as { kind?: unknown } | null)?.kind) {
    case 'project':
      return s.shape({ kind: s.word, projectId: s.id })(value, name);
    case 'agent':
      return s.shape({ kind: s.word, agentId: s.id })(value, name);
    default:
      return s.shape({ kind: s.oneOf('scratch') })(value, name);
  }
};

/** The pull request as the phone showed it: which one, at which commit. */
const PULL: s.Shape<unknown> = (value, name) => {
  const { number, headSha } = (value ?? {}) as { number?: unknown; headSha?: unknown };
  return { number: s.whole(1, 1e9)(number, name), headSha: SHA(headSha, name) };
};

/** Only what the person saw is read of the plan; the rest is made anew in the host. */
const PLAN: s.Shape<unknown> = (value, name) => {
  const plan = (value ?? {}) as { action?: unknown; facts?: Loose | null };
  return {
    action: s.oneOf(...SHIP_ACTIONS)(plan.action, `${name}.action`),
    head: s.orNull(SHA)(plan.facts?.head, `${name}.head`),
    branch: s.orNull(s.word)(plan.facts?.branch, `${name}.branch`),
    pull: s.orNull(PULL)(plan.facts?.pullRequest, `${name}.pullRequest`),
  };
};

type Id = { readonly id: string };
type OfThread = { readonly threadId: string };
type OfFolder = { readonly folder: string };
type OfTab = { readonly tabId: string };
type Point = { readonly x: number; readonly y: number };
type Attached = { readonly attachments?: readonly { readonly path: string }[] };
type Loose = Record<string, unknown>;

// ---------------------------------------------------------------- what is taken out

/** The path has the person's folder in it, and the reason may name who is signed in. */
const noAccount = (status: ProviderStatus): ProviderStatus => {
  const { own: _own, ...rest } = status;
  return { ...rest, path: null, account: null, reason: null };
};
const noAccounts = (list: readonly ProviderStatus[]): ProviderStatus[] => list.map(noAccount);
const noLimitAccounts = (list: readonly ProviderLimits[]): ProviderLimits[] =>
  list.map(({ plan: _plan, ...limits }) => ({ ...limits, account: null, error: null }));

/** Remotes may hold a sign-in in their address; scripts, what a project runs here. */
const bareProject = (project: Loose): Loose => ({
  ...project,
  git: { ...(project.git as Loose), remotes: [] },
  settings: { ...(project.settings as Loose), setupScript: null, copyFiles: [], runScripts: null },
  detectedScripts: [],
});
/** Who an agent is and how it stands; its instructions and folders stay here. */
const bareAgent = (agent: Loose): Loose => {
  const { personSetup: _own, ...rest } = agent;
  return { ...rest, instructions: '', workspace: '', folders: [] };
};
const bareTerminal = (terminal: Loose): Loose => ({ ...terminal, pid: 0, shellId: '' });
/** A pull request is read by its number and its work; who opened it is the person's own account. */
const barePull = (pull: unknown): unknown =>
  typeof pull === 'object' && pull !== null ? { ...pull, author: null } : pull;
const barePlan = (plan: Loose): Loose => {
  const facts = plan.facts as Loose;
  return { ...plan, facts: { ...facts, pullRequest: barePull(facts.pullRequest) } };
};
/** What git and a project's hooks printed stays on the computer; what went wrong is told. */
const GIT_SAID = 'Git stopped on an error; its words are on the computer';
const bareFault = (fault: { readonly code: string; readonly message: string }): Loose => ({
  code: fault.code,
  message: fault.code === 'git.failed' ? GIT_SAID : fault.message,
  data: null,
});
const bareShipped = (result: Loose): Loose => ({
  ...result,
  error:
    result.error === null ? null : bareFault(result.error as { code: string; message: string }),
  pullRequest: barePull(result.pullRequest),
  next: barePlan(result.next as Loose),
});

// -------------------------------------------------------------------- what is closed

const never = (closed: string): Closed => ({ closed });
const SETTINGS = never('Settings are changed on the computer');
const SYSTEM = never('Opens, runs or tells something of the computer itself');
const ACCOUNT = never('Accounts and sign-ins stay on the computer');
const TOOLS = never('Tools are installed and updated on the computer');
const FILES = never('Files of the computer: a phone gets those of a thread, by their own way');
const BROWSER = never('A phone has an agent’s page by its own way (`pocket.screenLook`)');
const WINDOW = never('Only the window draws or keeps this');
const LATER = never('Not on the phone’s page: it is done on the computer');
const LOSES = never('Can lose work: it is confirmed at the computer');
const OWNER = never('Who may come in is decided on the computer, never from a phone');
const NOWHERE = never('It reads or writes a folder by name');
const VOICE = never('A phone has its own dictation');

/** The step and the version: never an address, nor words of an error. */
const bareUpdate = (state: UpdateState): UpdateState =>
  state.kind === 'error' ? { kind: 'idle', checkedAt: state.checkedAt } : state;

const read = (why: string, takes: s.Shape<unknown> = s.nothing): Open => ({
  why,
  takes,
  keeps: true,
});

async function ofThread(params: OfThread, visit: Visit): Promise<unknown> {
  await visit.thread(params.threadId);
  return params;
}

async function ofFolder(params: OfFolder, visit: Visit): Promise<unknown> {
  return { ...params, folder: await visit.folder(params.folder) };
}

async function toThread(params: OfThread & Attached, visit: Visit): Promise<unknown> {
  const thread = await visit.thread(params.threadId);
  await visit.pictures(params.attachments, thread);
  return params;
}

export const CALLS: { readonly [M in MethodName<Contract>]: Rule } = {
  'system.info': SYSTEM,
  'system.busy': SYSTEM,

  'settings.getAll': SETTINGS,
  'settings.set': SETTINGS,
  'settings.reset': SETTINGS,

  // ------------------------------------------------------------- conversations
  'sessions.providers': {
    ...read('Which tools a new thread can be started with'),
    out: (answer: readonly ProviderStatus[]) => noAccounts(answer),
  },
  'sessions.refreshProviders': TOOLS,
  'sessions.controls': read(
    'A tool’s own words for its models, effort and permissions',
    s.shape({ providerId: s.id, values: CONTROLS }),
  ),
  'sessions.defaults': read('What a new thread starts with', s.shape({ providerId: s.id })),
  'sessions.setDefaults': SETTINGS,
  'sessions.threads': read(
    'The threads, for the lists',
    s.shape({ scope: s.orNull(THREAD_SCOPE), archived: s.flag }),
  ),
  'sessions.thread': read('One thread', ID),
  'sessions.createThread': NOWHERE,
  'sessions.updateThread': {
    why: 'A thread read is no longer unread; its controls, as its box has them',
    takes: s.shape({
      id: s.id,
      title: s.orNull(s.oneOf(null)),
      cwd: s.orNull(s.oneOf(null)),
      archived: s.orNull(s.oneOf(null)),
      unread: s.orNull(s.flag),
      controls: s.orNull(CONTROLS),
    }),
    check: async (params: Id & { readonly controls: Record<string, string> | null }, visit) => {
      const thread = await visit.thread(params.id);
      if (params.controls !== null) {
        if (thread.scope.kind === 'agent') s.refuse('An agent is set on the computer');
        await visit.controls(thread.providerId, params.controls, thread.controls);
      }
      return params;
    },
  },
  'sessions.removeThread': LOSES,
  'sessions.forkThread': LATER,
  'sessions.items': read(
    'A conversation, its last part first',
    s.shape({
      threadId: s.id,
      beforeSeq: s.orNull(s.whole(0, Number.MAX_SAFE_INTEGER)),
      limit: s.whole(1, 200),
    }),
  ),
  'sessions.send': {
    why: 'A message to a thread',
    takes: s.shape({
      threadId: s.id,
      text: TEXT,
      attachments: PICTURES,
      whenBusy: s.oneOf('auto', 'queue', 'steer'),
      drawn: DRAWN,
    }),
    check: toThread,
  },
  'sessions.interrupt': { why: 'Stop', takes: THREAD, check: ofThread },
  'sessions.offerSetup': TOOLS,
  'sessions.answer': {
    why: 'What a tool asks is answered, with its own choices',
    takes: s.shape({ threadId: s.id, requestId: s.word, answer: ANSWER, via: VIA }),
    check: ofThread,
  },
  'sessions.settleLapsed': {
    why: 'What a tool was asking when the app closed',
    takes: s.shape({
      threadId: s.id,
      requestId: s.word,
      act: s.oneOf('answer', 'askAgain', 'dismiss'),
      answer: s.orNull(ANSWER),
      via: VIA,
    }),
    check: ofThread,
  },
  'sessions.editQueued': {
    why: 'A message that waits its turn is changed or taken out',
    takes: s.shape({
      threadId: s.id,
      queuedId: s.word,
      text: s.orNull(TEXT),
      attachments: s.maybe(PICTURES),
    }),
    check: toThread,
  },
  'sessions.limits': {
    ...read('How much of each plan is used'),
    out: (answer: readonly ProviderLimits[]) => noLimitAccounts(answer),
  },
  'sessions.refreshLimits': TOOLS,
  'sessions.generate': NOWHERE,
  'sessions.windowFocused': WINDOW,
  'sessions.sendQueued': {
    why: 'A message that waits goes now',
    takes: s.shape({ threadId: s.id, queuedId: s.word }),
    check: ofThread,
  },
  'sessions.toolOutput': {
    why: 'The whole of a step’s output',
    takes: s.shape({ threadId: s.id, itemId: s.word }),
    check: ofThread,
  },
  'sessions.commands': LATER,
  'sessions.earlierSessions': NOWHERE,

  // ----------------------------------------------------------------------- git
  'git.installation': SYSTEM,
  'git.inspect': LATER,
  'git.status': { why: 'What a thread’s folder has changed', takes: FOLDER, check: ofFolder },
  'git.head': LATER,
  'git.watch': {
    why: 'News of the folders on the phone’s screen',
    takes: s.shape({
      folders: s.list(s.word, POCKET_LIMITS.watched),
      fetch: s.orNull(s.oneOf(null)),
    }),
    check: (params: { readonly folders: readonly string[] }, visit) => visit.follow(params.folders),
  },
  'git.diff': {
    why: 'The files a thread changed',
    takes: s.shape({ folder: s.word, scope: SCOPE }),
    check: ofFolder,
  },
  'git.fileDiff': {
    why: 'What it changed in one of them',
    takes: s.shape({
      folder: s.word,
      scope: SCOPE,
      path: s.word,
      force: s.flag,
      context: s.orNull(s.whole(0, 25)),
      ignoreWhitespace: s.flag,
    }),
    check: async (params: OfFolder & { readonly path: string }, visit) => {
      const folder = await visit.folder(params.folder);
      return { ...params, folder, path: visit.inside(folder, params.path) };
    },
  },
  'git.fileContent': FILES,
  'git.picture': FILES,
  'git.log': LATER,
  'git.snapshot': WINDOW,
  'git.pruneSnapshots': LOSES,
  'git.branches': LATER,
  'git.createBranch': LATER,
  'git.switchBranch': LATER,
  'git.renameBranch': LATER,
  'git.deleteBranch': LOSES,
  'git.worktrees': LATER,
  'git.createWorktree': LATER,
  'git.removeWorktree': LOSES,
  'git.pruneWorktrees': LOSES,
  'git.worktreeUsage': LATER,
  'git.identity': ACCOUNT,
  'git.setIdentity': ACCOUNT,
  'git.stage': LATER,
  'git.unstage': LATER,
  'git.commit': LATER,
  'git.discard': LOSES,
  'git.abortOperation': LOSES,
  'git.fetch': LATER,
  'git.push': LATER,
  'git.pull': LATER,
  'git.nextStep': {
    why: 'The one thing to do next with a thread’s work',
    takes: FOLDER,
    check: ofFolder,
    out: (answer: Loose) => barePlan(answer),
  },
  'git.ship': {
    why: 'Commit, push, open and merge a pull request, as the window’s one button',
    takes: s.shape({
      folder: s.word,
      plan: PLAN,
      options: s.shape({
        operationId: s.orNull(s.id),
        threadId: s.orNull(s.id),
        newBranch: s.orNull(s.flag),
        branchName: s.orNull(REF),
        commitMessage: s.orNull(s.shape({ subject: s.text(1000), body: s.text(20_000) })),
        pullRequest: s.orNull(s.shape({ title: s.text(1000), body: s.text(60_000) })),
        draft: s.orNull(s.flag),
        paths: s.orNull(s.list(s.word, 2000)),
      }),
    }),
    check: (params: never, visit) => visit.ship(params),
    out: (answer: Loose) => bareShipped(answer),
  },
  'git.draftTexts': LATER,
  'git.cancel': {
    why: 'Stops a commit or a push this phone began',
    takes: s.shape({ operationId: s.id }),
    check: (params: { readonly operationId: string }, visit) =>
      visit.phone.operations.has(params.operationId)
        ? params
        : s.refuse('This phone began nothing by that name'),
  },

  // ------------------------------------------------------------------ projects
  'projects.list': {
    ...read('The projects'),
    out: (answer: readonly Loose[]) => answer.map(bareProject),
  },
  'projects.get': LATER,
  'projects.add': NOWHERE,
  'projects.rename': LATER,
  'projects.remove': LOSES,
  'projects.reorder': LATER,
  'projects.pin': LATER,
  'projects.touch': LATER,
  'projects.refresh': LATER,
  'projects.updateSettings': SETTINGS,

  // ------------------------------------------------------------- pull requests
  'hosting.connection': ACCOUNT,
  'hosting.sources': ACCOUNT,
  'hosting.connect': ACCOUNT,
  'hosting.cancelConnect': ACCOUNT,
  'hosting.disconnect': ACCOUNT,
  'hosting.repository': NOWHERE,
  'hosting.pullRequestForBranch': LATER,
  'hosting.pullRequests': LATER,
  'hosting.pullRequest': {
    why: 'A thread’s pull request',
    takes: s.shape({ repo: REPO, number: s.whole(1, 1e9) }),
    check: (params: never, visit) => visit.pull(params, null),
    out: (answer: unknown) => barePull(answer),
  },
  'hosting.createPullRequest': LATER,
  'hosting.updatePullRequest': LATER,
  'hosting.mergePullRequest': LATER,
  'hosting.closePullRequest': LOSES,
  'hosting.markReady': LATER,
  'hosting.updateBranch': LATER,
  'hosting.requestReview': LATER,
  'hosting.comment': LATER,
  'hosting.reply': LATER,
  'hosting.checkLog': LATER,
  'hosting.link': LATER,
  'hosting.unlink': LATER,
  'hosting.links': read(
    'Which thread has which pull request',
    s.shape({ threadId: s.orNull(s.id) }),
  ),
  'hosting.nudge': LATER,

  'tools.activity': WINDOW,
  'tools.toolsets': WINDOW,
  'tools.grants': SETTINGS,

  'browser.tabs': BROWSER,
  'browser.tab': BROWSER,
  'browser.open': BROWSER,
  'browser.close': BROWSER,
  'browser.navigate': BROWSER,
  'browser.go': BROWSER,
  'browser.zoom': BROWSER,
  'browser.find': BROWSER,
  'browser.stopFind': BROWSER,
  'browser.devtools': BROWSER,
  'browser.takeOver': BROWSER,
  'browser.handBack': BROWSER,
  'browser.dismissRequest': BROWSER,
  'browser.siteRules': BROWSER,
  'browser.setSiteRule': BROWSER,
  'browser.memory': BROWSER,
  'browser.clearProfile': BROWSER,

  'files.roots': FILES,
  'files.list': FILES,
  'files.stat': FILES,
  'files.resolve': FILES,
  'files.search': FILES,
  'files.cancelSearch': FILES,
  'files.read': FILES,
  'files.readImage': FILES,
  'files.write': FILES,
  'files.create': FILES,
  'files.rename': FILES,
  'files.trash': FILES,
  'files.reveal': FILES,
  'files.folders': FILES,
  'files.openFolder': FILES,
  'files.openDefault': FILES,
  'files.editors': FILES,
  'files.open': FILES,
  'files.watch': FILES,
  'files.unwatch': FILES,

  // ----------------------------------------------------------------- terminals
  'terminal.shells': SYSTEM,
  'terminal.create': never('A phone starts no shell'),
  'terminal.list': never('Only the terminals of the Terminals view, from desk.list'),
  'terminal.attach': {
    why: 'The screen of a terminal of the Terminals view',
    takes: ID,
    check: (params: Id, visit) => visit.attach(params),
    out: (answer: Loose) => ({ ...answer, info: bareTerminal(answer.info as Loose) }),
  },
  'terminal.detach': {
    why: 'It is no longer on the phone’s screen',
    takes: ID,
    check: (params: Id, visit) => visit.detach(params),
  },
  'terminal.write': {
    why: 'What the person types in it',
    takes: s.shape({ id: s.id, data: s.text(64 * 1024) }),
    check: async (params: Id & { readonly data: string }, visit) => {
      await visit.terminal(params.id);
      visit.typed(params.data.length);
      return params;
    },
  },
  'terminal.resize': never('A terminal keeps the size it has on the computer'),
  'terminal.ack': {
    // The door reads for the phone (`visit.ts`): a slow network never holds a shell back.
    why: 'Taken and let fall: the terminal’s own view sends it',
    takes: s.shape({ id: s.id, seq: s.whole(0, Number.MAX_SAFE_INTEGER) }),
    here: () => undefined,
  },
  'terminal.rename': LATER,
  'terminal.clear': LATER,
  'terminal.kill': LOSES,
  'terminal.close': LOSES,
  'terminal.scripts': NOWHERE,
  'terminal.runScript': NOWHERE,

  // -------------------------------------------------------------------- agents
  'agents.taskAgain': LATER,
  'agents.list': {
    ...read('The agents'),
    out: (answer: readonly Loose[]) => answer.map(bareAgent),
  },
  'agents.get': LATER,
  'agents.create': LATER,
  'agents.update': {
    why: 'The model and the effort of an agent, as its room has them; all else is set there',
    takes: s.shape({
      id: s.id,
      patch: s.shape({
        name: KEPT,
        role: KEPT,
        color: KEPT,
        faceSeed: KEPT,
        instructions: KEPT,
        providerId: s.orNull(s.id),
        controls: CONTROLS,
        browserMode: KEPT,
        tools: KEPT,
        folders: KEPT,
        pinned: KEPT,
      }),
    }),
    check: async (
      params: Id & {
        readonly patch: {
          readonly providerId: string | null;
          readonly controls: Readonly<Record<string, string>>;
        };
      },
      visit,
    ) => {
      await visit.agentModel(params.id, params.patch.providerId, params.patch.controls);
      return params;
    },
    out: (answer: Loose) => bareAgent(answer),
  },
  'agents.reorder': LATER,
  'agents.duplicate': LATER,
  'agents.remove': LOSES,
  'agents.pause': LATER,
  'agents.resume': LATER,
  'agents.exportAgent': FILES,
  'agents.importAgent': FILES,
  'agents.statuses': read('What each agent is doing'),
  'agents.conversations': read(
    'An agent’s conversations',
    s.shape({ agentId: s.id, archived: s.flag }),
  ),
  'agents.newConversation': LATER,
  'agents.archiveConversation': LATER,
  'agents.send': {
    why: 'A message to an agent',
    takes: s.shape({
      agentId: s.id,
      threadId: s.orNull(s.id),
      text: TEXT,
      whenBusy: s.oneOf('auto', 'queue', 'steer'),
      attachments: s.maybe(PICTURES),
      drawn: DRAWN,
    }),
    check: async (params: Attached, visit) => {
      await visit.pictures(params.attachments, null);
      return params;
    },
  },
  'agents.instructions': SETTINGS,
  'agents.memories': LATER,
  'agents.addMemory': LATER,
  'agents.updateMemory': LATER,
  'agents.removeMemory': LOSES,
  'agents.undoRemember': LATER,
  'agents.questions': read('What agents ask', s.shape({ agentId: s.orNull(s.id) })),
  'agents.question': LATER,
  'agents.answerQuestion': {
    why: 'An agent’s question is answered',
    takes: s.shape({ id: s.word, answer: s.text(20_000), via: VIA }),
  },
  'agents.dismissQuestion': { why: 'Or left', takes: NAMED },
  'agents.answerAsk': {
    why: 'What an agent asks leave for, with its own choices',
    takes: s.shape({ id: s.word, choiceId: s.word, note: s.orNull(s.text(20_000)), via: VIA }),
  },
  'agents.messages': LATER,
  'agents.routines': LATER,
  'agents.createRoutine': LATER,
  'agents.updateRoutine': LATER,
  'agents.removeRoutine': LOSES,
  'agents.setRoutineActive': LATER,
  'agents.runRoutine': LATER,
  'agents.runs': LATER,
  'agents.endRoutine': LATER,
  'agents.answerLife': LATER,
  'agents.schedule': LATER,
  'agents.readSchedule': LATER,
  'agents.previewSchedule': LATER,
  'agents.scheduler': LATER,
  'agents.apps': ACCOUNT,
  'agents.addApp': ACCOUNT,
  'agents.updateApp': ACCOUNT,
  'agents.removeApp': ACCOUNT,
  'agents.testApp': ACCOUNT,
  'agents.grantApp': ACCOUNT,
  'agents.toolApps': ACCOUNT,
  'agents.connectApp': ACCOUNT,
  'agents.connectOwnApp': ACCOUNT,
  'agents.reconnectApp': ACCOUNT,
  'agents.cancelSignIn': ACCOUNT,
  'agents.connectAppKey': ACCOUNT,
  'agents.findConnectors': ACCOUNT,
  'agents.connectFound': ACCOUNT,
  'agents.connectStore': ACCOUNT,
  'agents.connectMail': ACCOUNT,
  'agents.connectAddress': ACCOUNT,
  'agents.signInSite': ACCOUNT,
  'agents.finishSiteSignIn': ACCOUNT,
  'agents.signOutSite': ACCOUNT,
  'agents.watches': LATER,
  'agents.createWatch': LATER,
  'agents.updateWatch': LATER,
  'agents.removeWatch': LOSES,
  'agents.setWatchActive': LATER,
  'agents.watchLooks': LATER,
  'agents.openWatchPage': BROWSER,
  'agents.power': SYSTEM,
  'agents.readAddress': never('Reads an address of the network from inside it'),
  'agents.setPrimary': SETTINGS,
  'agents.createPrimary': LATER,
  'agents.delegations': LATER,
  'agents.proposals': LATER,
  'agents.acceptProposal': LATER,
  'agents.dismissProposal': LATER,
  'agents.briefingPreset': SETTINGS,
  'agents.briefNow': LATER,
  'agents.briefings': LATER,
  'agents.attention': read('What waits for the person, across the agents'),
  'agents.checkIns': LATER,
  'agents.rooms': LATER,
  'agents.createRoom': LATER,
  'agents.updateRoom': LATER,
  'agents.removeRoom': LOSES,
  'agents.roomMessages': LATER,
  'agents.postToRoom': LATER,
  'agents.greet': LATER,
  'agents.greetings': LATER,
  'agents.drafts': read(
    'The letters agents prepared',
    s.shape({ limit: s.orNull(s.whole(1, 100)) }),
  ),
  'agents.editDraft': LATER,
  'agents.sendDraft': { why: 'A letter goes only by the person’s press', takes: NAMED },
  'agents.nudges': LATER,
  'agents.answerNudge': LATER,
  'agents.presenceTest': WINDOW,

  'voice.state': VOICE,
  'voice.prepare': VOICE,
  'voice.retryGpu': VOICE,

  'machine.info': SYSTEM,
  'machine.openFolder': SYSTEM,
  'machine.gitIdentity': ACCOUNT,
  'machine.setGitIdentity': ACCOUNT,

  'notify.notify': WINDOW,
  'notify.report': WINDOW,
  'notify.attention': WINDOW,
  'notify.opened': WINDOW,
  'notify.decisions': WINDOW,

  'limits.continuations': LATER,
  'limits.continueAt': LATER,
  'limits.cancel': LATER,
  'limits.brief': LATER,
  'limits.handOff': LATER,
  'limits.moveThread': LATER,

  'updates.state': { ...read('Whether a newer Complot waits to be installed'), out: bareUpdate },
  'updates.report': never('Main says it, nobody else'),
  'updates.check': {
    why: 'Looks at the one address the app looks at by itself',
    takes: s.nothing,
  },
  // It takes no version and no address: what is installed is what the app itself found in its own
  // releases, downloaded and checked. The page asks first, since nobody may be at the computer.
  'updates.install': {
    why: 'Away from the computer, it is the only way to a newer version',
    takes: s.nothing,
  },

  'onboarding.pickFolder': SYSTEM,
  'onboarding.scan': FILES,
  'onboarding.openTerminal': SYSTEM,

  // ---------------------------------------------------------------------- code
  'code.workspaces': read('Where each thread works'),
  'code.startThread': {
    why: 'Something new in a project',
    takes: s.shape({
      projectId: s.id,
      workspace: s.oneOf('root', 'worktree', 'default'),
      baseRef: s.orNull(REF),
      providerId: s.id,
      controls: CONTROLS,
      firstMessage: TEXT,
      attachments: PICTURES,
      drawn: DRAWN,
    }),
    check: async (
      params: Attached & {
        readonly projectId: string;
        readonly providerId: string;
        readonly controls: Readonly<Record<string, string>>;
      },
      visit,
    ) => {
      await visit.project(params.projectId);
      await visit.controls(params.providerId, params.controls, null);
      await visit.pictures(params.attachments, null);
      return params;
    },
  },
  'code.prepareSpare': WINDOW,
  'code.releaseSpare': WINDOW,
  'code.resolveWorkspace': LATER,
  'code.stopPreparation': {
    why: 'Stops the copy being made for a thread, or starts without waiting for it',
    takes: s.shape({ threadId: s.id, startNow: s.flag }),
    check: ofThread,
  },
  'code.sendLater': {
    why: 'A message to a thread whose copy is being made',
    takes: s.shape({ threadId: s.id, text: TEXT, attachments: PICTURES }),
    check: toThread,
  },
  'code.editLater': {
    why: 'A message that waits for a thread’s copy is changed or taken out',
    takes: s.shape({
      threadId: s.id,
      id: s.word,
      text: s.orNull(TEXT),
      attachments: s.maybe(PICTURES),
    }),
    check: toThread,
  },
  'code.dependencies': NOWHERE,
  'code.pin': LATER,
  'code.forkThread': LATER,
  'code.archive': LATER,
  'code.removalPreview': LOSES,
  'code.remove': LOSES,
  'code.removeProject': LOSES,
  'code.removalFailures': WINDOW,
  'code.turns': { why: 'Which turns changed files', takes: THREAD, check: ofThread },
  'code.turnChanges': {
    why: 'The files a turn changed',
    takes: s.shape({ threadId: s.id, turnId: s.id }),
    check: ofThread,
  },
  'code.undoTurn': LOSES,
  'code.putBack': LOSES,
  'code.undoPreview': LATER,
  'code.drafts': WINDOW,
  'code.setDraft': WINDOW,
  'code.storeImage': never('A picture of the phone’s has its own way (`/door/picture`)'),
  'code.suggestions': LATER,
  'code.refreshChanges': WINDOW,
  'code.recountChanges': {
    why: 'A thread’s count of changes, read again',
    takes: THREAD,
    check: ofThread,
  },
  'code.startGroup': LATER,
  'code.groups': LATER,
  'code.groupResults': LATER,
  'code.discardPreview': LOSES,
  'code.keepRuns': LOSES,

  'dock.layout': WINDOW,
  'dock.saveLayout': WINDOW,
  'dock.history': BROWSER,
  'dock.clearHistory': BROWSER,
  'dock.storeCapture': WINDOW,

  'device.detect': WINDOW,
  'device.status': WINDOW,
  'device.show': WINDOW,
  'device.seen': WINDOW,
  'device.markSeen': WINDOW,
  'device.phones': WINDOW,
  'device.setPhones': WINDOW,

  'ship.watchState': LATER,
  'ship.setWatch': SETTINGS,
  'ship.typing': WINDOW,
  'ship.pendingMerge': {
    why: 'Whether its pull request merges by itself when its checks pass',
    takes: THREAD,
    check: ofThread,
  },
  'ship.mergeWhenPassed': {
    why: 'Merge it then: the person’s press, for the commit they saw',
    takes: s.shape({
      threadId: s.id,
      repo: REPO,
      number: s.whole(1, 1e9),
      method: s.oneOf('squash', 'merge', 'rebase'),
      expectedHead: SHA,
    }),
    check: (params: OfThread, visit) => visit.pull(params as never, params.threadId),
  },
  'ship.dropPendingMerge': { why: 'Takes that back', takes: THREAD, check: ofThread },

  'media.access': FILES,
  'media.open': FILES,
  'media.reveal': FILES,
  'media.copyFile': FILES,
  'media.saveCopy': FILES,

  'toolUpdates.state': TOOLS,
  'toolUpdates.check': TOOLS,
  'toolUpdates.update': TOOLS,
  'toolUpdates.updateAll': TOOLS,
  'toolUpdates.cancel': TOOLS,
  'toolUpdates.dismiss': TOOLS,
  'toolUpdates.output': TOOLS,
  'toolUpdates.visible': TOOLS,

  'accounts.ways': ACCOUNT,
  'accounts.signIns': ACCOUNT,
  'accounts.signIn': ACCOUNT,
  'accounts.answer': ACCOUNT,
  'accounts.cancel': ACCOUNT,
  'accounts.openPage': ACCOUNT,
  'accounts.dismiss': ACCOUNT,
  'accounts.labels': ACCOUNT,
  'accounts.setLabel': ACCOUNT,
  'accounts.homes': ACCOUNT,
  'accounts.addHome': ACCOUNT,
  'accounts.removeHome': ACCOUNT,
  'accounts.checkHome': ACCOUNT,
  'accounts.defaults': ACCOUNT,
  'accounts.setDefault': ACCOUNT,
  'accounts.refreshUsage': ACCOUNT,

  'checks.turns': LATER,
  'checks.output': LATER,
  'checks.run': LATER,
  'checks.stop': LATER,
  'checks.send': LATER,
  'checks.message': LATER,
  'checks.project': LATER,
  'checks.setProject': SETTINGS,

  'preview.offers': WINDOW,
  'preview.state': WINDOW,
  'preview.setClosed': WINDOW,
  'preview.status': WINDOW,

  'work.overview': LATER,
  'work.read': LATER,
  'work.ask': LATER,
  'work.merge': LATER,
  'work.undoMerge': LOSES,
  'work.base': LATER,
  'work.updateBase': LATER,
  'work.startList': LATER,
  'work.tasks': LATER,
  'work.dropTasks': LATER,
  'work.resumeTasks': LATER,
  'work.issues': LATER,
  'work.find': LATER,
  'work.findIn': LATER,

  'goals.list': LATER,
  'goals.change': LATER,
  'goals.add': LATER,
  'goals.stop': LATER,
  'goals.settle': LATER,
  'goals.readAgain': LATER,
  'goals.allow': LATER,
  'goals.startedInCode': LATER,
  'goals.codeAccess': SETTINGS,
  'goals.setCodeAccess': SETTINGS,
  'goals.teams': LATER,
  'goals.startTeam': LATER,

  // ---------------------------------------------------------------------- desk
  'desk.tools': read('The tools a terminal can have, for their names'),
  'desk.list': read('The terminals'),
  'desk.open': never('A terminal is opened on the computer: it can install a tool'),
  'desk.wake': {
    // Which one, and nothing else: what it runs, where, and how large is what the computer kept.
    why: 'Starts an asleep one again, as it was',
    takes: s.shape({ id: s.id, cols: s.maybe(s.whole(2, 1000)), rows: s.maybe(s.whole(1, 500)) }),
    check: async (params: Id, visit) => {
      const { tool } = await visit.desk(params.id);
      // Woken without its tool, a terminal installs it first: that is the computer's to do.
      await visit.installed(tool);
      return { id: params.id };
    },
  },
  'desk.comeBack': never('The window alone brings terminals back, as it shows their places'),
  'desk.early': never('The window alone: what is typed in a place before there is a program in it'),
  'desk.earlier': never('It may start a tool, to go through what it keeps on the computer'),
  'desk.rename': LATER,
  'desk.hide': LATER,
  'desk.seen': { why: 'The person looked at it', takes: ID },
  'desk.close': LOSES,
  'desk.closed': LATER,
  'desk.reopen': LATER,
  'desk.toChat': LATER,
  'desk.fromChat': LATER,
  'desk.layout': WINDOW,
  'desk.saveLayout': WINDOW,

  // -------------------------------------------------------------------- pocket
  'pocket.state': OWNER,
  'pocket.turnOn': OWNER,
  'pocket.turnOff': OWNER,
  'pocket.refresh': OWNER,
  'pocket.openStep': OWNER,
  'pocket.tellPublicName': OWNER,
  'pocket.invite': OWNER,
  'pocket.endInvite': OWNER,
  'pocket.answer': OWNER,
  'pocket.remove': OWNER,
  'pocket.awake': SYSTEM,
  'pocket.look': {
    ...read('How the page is drawn: the few settings it needs, to read'),
    here: (_params, visit) => visit.phone.look(),
  },
  'pocket.watch': {
    why: 'What is on its screen',
    takes: s.shape({
      threadIds: s.list(s.id, POCKET_LIMITS.watched),
      terminalIds: s.list(s.id, POCKET_LIMITS.watched),
    }),
    here: (params: never, visit) => visit.watch(params),
  },
  'pocket.file': {
    why: 'A picture or a file of a thread, under a name of the page’s own making',
    takes: s.shape({
      id: FILE_ID,
      threadId: s.id,
      path: s.text(4096),
      width: s.orNull(s.whole(16, 2048)),
    }),
    here: (params: never, visit) => visit.phone.nameFile(params),
  },
  'pocket.pushKey': {
    why: 'The key its notifications are signed with',
    takes: s.nothing,
    here: (_params, visit) => visit.phone.pushKey(),
  },
  'pocket.subscribe': {
    why: 'Its own notifications on',
    takes: s.shape({ endpoint: s.text(2048), p256dh: s.word, auth: s.word }),
    here: (params: never, visit) => visit.phone.subscribe(params),
  },
  'pocket.unsubscribe': {
    why: 'And off',
    takes: s.nothing,
    here: (_params, visit) => visit.phone.unsubscribe(),
  },
  'pocket.screenLook': {
    why: 'The page an agent works on, by the agent’s id: never the person’s own pages',
    takes: s.shape({
      agentId: s.orNull(s.id),
      width: s.whole(POCKET_SCREEN.minWidth, POCKET_SCREEN.maxWidth),
    }),
    check: async (params: { readonly agentId: string | null }, visit) => {
      if (params.agentId !== null) await visit.agent(params.agentId);
      return params;
    },
    here: (params: { readonly agentId: string | null; readonly width: number }, visit) =>
      visit.phone.screen.look(params.agentId, params.width),
  },
  'pocket.screenTake': {
    why: 'The person has the page in their hands, as in the window; the agent waits',
    takes: s.shape({ tabId: s.id }),
    here: ({ tabId }: OfTab, visit) => visit.phone.screen.take(tabId),
  },
  'pocket.screenGive': {
    why: 'And gives it back',
    takes: s.shape({ tabId: s.id, signedIn: s.maybe(s.flag) }),
    here: ({ tabId, signedIn }: OfTab & { readonly signedIn?: boolean }, visit) =>
      visit.phone.screen.give(tabId, signedIn ?? true),
  },
  'pocket.screenTap': {
    why: 'A press on the page in its hands',
    takes: s.shape({ tabId: s.id, x: AT, y: AT }),
    here: ({ tabId, x, y }: OfTab & Point, visit) => visit.phone.screen.tap(tabId, x, y),
  },
  'pocket.screenScroll': {
    why: 'A drag on it',
    takes: s.shape({ tabId: s.id, x: AT, y: AT, dx: BY, dy: BY }),
    here: (
      { tabId, x, y, dx, dy }: OfTab & Point & { readonly dx: number; readonly dy: number },
      visit,
    ) => visit.phone.screen.scroll(tabId, x, y, dx, dy),
  },
  'pocket.screenType': {
    why: 'What the person writes in it',
    takes: s.shape({
      tabId: s.id,
      remove: s.whole(0, POCKET_SCREEN.remove),
      text: s.text(POCKET_SCREEN.text),
    }),
    here: (
      { tabId, remove, text }: OfTab & { readonly remove: number; readonly text: string },
      visit,
    ) => visit.phone.screen.type(tabId, remove, text),
  },
  'pocket.screenKey': {
    why: 'One of a few keys, none with Ctrl or Alt',
    takes: s.shape({ tabId: s.id, key: s.oneOf(...POCKET_KEYS) }),
    here: ({ tabId, key }: OfTab & { readonly key: PocketKey }, visit) =>
      visit.phone.screen.key(tabId, key),
  },
  'pocket.screenChoose': {
    why: 'One option of a list of the page',
    takes: s.shape({ tabId: s.id, index: s.whole(0, 10_000) }),
    here: ({ tabId, index }: OfTab & { readonly index: number }, visit) =>
      visit.phone.screen.choose(tabId, index),
  },
  'pocket.screenGo': {
    why: 'Back, forward, again',
    takes: s.shape({ tabId: s.id, action: s.oneOf('back', 'forward', 'reload', 'stop') }),
    here: (
      { tabId, action }: OfTab & { readonly action: 'back' | 'forward' | 'reload' | 'stop' },
      visit,
    ) => visit.phone.screen.go(tabId, action),
  },
  'pocket.screenOpen': {
    why: 'An address of the web; none of this computer nor of its network',
    takes: s.shape({ tabId: s.id, url: s.text(POCKET_SCREEN.address) }),
    here: ({ tabId, url }: OfTab & { readonly url: string }, visit) =>
      visit.phone.screen.open(tabId, url),
  },
};

interface Told {
  readonly why: string;
  readonly out?: (payload: never, visit: Visit) => unknown;
}
const follows = (what: MethodName<Contract>): Told => ({ why: `Follows ${what}` });
/** Told on the socket of the page that looks (`screens.ts`); nothing said to everyone is passed on. */
const ITS_OWN: Told = { why: 'Of the browser this page looks at', out: () => undefined };

export const TOPICS: { readonly [E in EventName<Contract>]: Told | Closed } = {
  'system.busyChanged': SYSTEM,
  'settings.changed': SETTINGS,
  'sessions.providersChanged': {
    ...follows('sessions.providers'),
    out: (payload: readonly ProviderStatus[]) => noAccounts(payload),
  },
  'sessions.threadChanged': follows('sessions.threads'),
  'sessions.threadRemoved': follows('sessions.threads'),
  'sessions.itemsChanged': {
    why: 'Only of the threads on the phone’s screen',
    out: (payload: OfThread, visit) => (visit.threads.has(payload.threadId) ? payload : undefined),
  },
  'sessions.limitsChanged': {
    ...follows('sessions.limits'),
    out: (payload: readonly ProviderLimits[]) => noLimitAccounts(payload),
  },
  'sessions.commandsChanged': LATER,
  'git.statusChanged': {
    why: 'Only of the folders this phone follows',
    out: (payload: OfFolder, visit) => (visit.folders.has(payload.folder) ? payload : undefined),
  },
  'git.output': never('The raw words of git and of its hooks'),
  'git.shipProgress': {
    why: 'How far a commit or a push of this phone’s is, or one in a folder it follows',
    out: (payload: OfFolder & { readonly operationId: string }, visit) =>
      visit.phone.operations.has(payload.operationId) || visit.folders.has(payload.folder)
        ? { ...payload, detail: null }
        : undefined,
  },
  'git.shipFinished': {
    why: 'How one of this phone’s ended',
    out: (payload: Loose, visit) =>
      visit.phone.operations.has(String(payload.operationId)) ? bareShipped(payload) : undefined,
  },
  'git.setupOutput': LATER,
  'git.setupFinished': LATER,
  'git.fetched': LATER,
  'projects.changed': {
    ...follows('projects.list'),
    out: (payload: Loose) => bareProject(payload),
  },
  'projects.removed': follows('projects.list'),
  'hosting.connectionChanged': ACCOUNT,
  'hosting.pullRequestChanged': {
    ...follows('hosting.pullRequest'),
    out: (payload: Loose) => ({ ...payload, pullRequest: barePull(payload.pullRequest) }),
  },
  'hosting.watch': LATER,
  'tools.activity': WINDOW,
  'tools.grantsChanged': SETTINGS,
  'browser.tabChanged': BROWSER,
  'browser.tabClosed': BROWSER,
  'browser.download': BROWSER,
  'browser.siteRulesChanged': BROWSER,
  'files.changed': FILES,
  'terminal.output': {
    why: 'Only of the terminals on the phone’s screen',
    out: (payload: Id, visit) => (visit.terminals.has(payload.id) ? payload : undefined),
  },
  'terminal.changed': {
    why: 'Only of those it reads',
    out: (payload: Loose, visit) =>
      visit.attached.has(String(payload.id)) ? bareTerminal(payload) : undefined,
  },
  'terminal.exited': {
    why: 'Only of those it reads',
    out: (payload: Id, visit) => (visit.attached.has(payload.id) ? payload : undefined),
  },
  'terminal.removed': WINDOW,
  'agents.changed': { ...follows('agents.list'), out: (payload: Loose) => bareAgent(payload) },
  'agents.removed': follows('agents.list'),
  'agents.statusChanged': follows('agents.statuses'),
  'agents.memoryChanged': LATER,
  'agents.questionChanged': follows('agents.questions'),
  'agents.messageChanged': LATER,
  'agents.routineChanged': LATER,
  'agents.routineRemoved': LATER,
  'agents.runChanged': LATER,
  'agents.schedulerChanged': LATER,
  'agents.appsChanged': ACCOUNT,
  'agents.watchChanged': LATER,
  'agents.watchRemoved': LATER,
  'agents.watchLook': LATER,
  'agents.delegationChanged': LATER,
  'agents.proposalChanged': LATER,
  'agents.briefingChanged': LATER,
  'agents.attentionChanged': follows('agents.attention'),
  'agents.checkInAdded': LATER,
  'agents.roomChanged': LATER,
  'agents.roomRemoved': LATER,
  'agents.roomMessage': LATER,
  'agents.greetingChanged': LATER,
  'agents.draftChanged': follows('agents.drafts'),
  'agents.nudgeChanged': LATER,
  'voice.changed': VOICE,
  'voice.progress': VOICE,
  'machine.gitIdentityChanged': ACCOUNT,
  'notify.shown': never('A phone is told by its own notifications'),
  'notify.attentionChanged': WINDOW,
  'notify.open': WINDOW,
  'limits.changed': LATER,
  'limits.ran': LATER,
  'updates.changed': { ...follows('updates.state'), out: bareUpdate },
  'updates.checkRequested': TOOLS,
  'updates.installRequested': TOOLS,
  'code.workspaceChanged': follows('code.workspaces'),
  'code.workspaceRemoved': follows('code.workspaces'),
  'code.removalFailed': WINDOW,
  'code.turnsChanged': follows('code.turns'),
  'code.groupChanged': LATER,
  'device.agentRotate': WINDOW,
  'ship.watchChanged': LATER,
  'ship.pendingMergeChanged': follows('ship.pendingMerge'),
  'ship.acted': LATER,
  'ship.linked': follows('hosting.links'),
  'toolUpdates.changed': TOOLS,
  'accounts.signInChanged': ACCOUNT,
  'accounts.signInEnded': ACCOUNT,
  'accounts.labelsChanged': ACCOUNT,
  'accounts.homesChanged': ACCOUNT,
  'accounts.defaultsChanged': ACCOUNT,
  'checks.changed': LATER,
  'checks.projectChanged': LATER,
  'preview.changed': WINDOW,
  'work.changed': LATER,
  'work.tasksChanged': LATER,
  'goals.changed': LATER,
  'goals.removed': LATER,
  'goals.startedInCode': LATER,
  'goals.codeAccessChanged': SETTINGS,
  'desk.changed': follows('desk.list'),
  'desk.removed': follows('desk.list'),
  'desk.toolsChanged': follows('desk.tools'),
  'pocket.changed': OWNER,
  'pocket.awakeChanged': SYSTEM,
  'pocket.lookChanged': follows('pocket.look'),
  'pocket.screenChanged': ITS_OWN,
  'pocket.screenActed': ITS_OWN,
};

const ruleOf = (method: string): Rule | undefined =>
  Object.hasOwn(CALLS, method) ? CALLS[method as MethodName<Contract>] : undefined;

const toldOf = (topic: string): Told | undefined => {
  const told = Object.hasOwn(TOPICS, topic) ? TOPICS[topic as EventName<Contract>] : undefined;
  return told === undefined || 'closed' in told ? undefined : told;
};

export const keeps = (method: string): boolean => {
  const rule = ruleOf(method);
  return rule !== undefined && 'why' in rule && rule.keeps === true;
};

/** Calls under way at once, for one page. */
const AT_ONCE = 40;
/** What is closed, asked for this often, ends the socket: a page of ours asks for none of it. */
const ASTRAY = 20;

/** The gate of one visit. `onAstray`: it keeps asking for what is closed. */
export function gateOf(visit: Visit, onAstray: () => void): PeerGate {
  let running = 0;
  let astray = 0;
  const closed = (): RpcError => {
    astray++;
    if (astray === ASTRAY) onAstray();
    // The same words for what does not exist and for what is not for a phone.
    return new RpcError('pocket.closed', 'This is not for a phone');
  };
  return {
    async call(method, params, run) {
      const rule = ruleOf(method);
      if (rule === undefined || 'closed' in rule) throw closed();
      if (running >= AT_ONCE) throw new RpcError('pocket.busy', 'Too much at once');
      running++;
      try {
        const taken = rule.takes(params, 'params');
        const checked = rule.check === undefined ? taken : await rule.check(taken as never, visit);
        const answer = await (rule.here === undefined
          ? run(method, checked)
          : rule.here(checked as never, visit));
        return rule.out === undefined ? answer : rule.out(answer as never, visit);
      } catch (error) {
        if (!(error instanceof RpcError)) throw error;
        const { code, message } = bareFault(error) as { code: RpcError['code']; message: string };
        throw new RpcError(code, message);
      } finally {
        running--;
      }
    },
    topic(topic) {
      if (toldOf(topic) !== undefined) return true;
      closed();
      return false;
    },
    event(topic, payload) {
      const told = toldOf(topic);
      if (told === undefined) return undefined;
      return told.out === undefined ? payload : told.out(payload as never, visit);
    },
  };
}
