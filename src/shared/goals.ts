/**
 * Goals: what a person hands the chief of staff that takes more than one task. The chief writes
 * the plan once; the app runs it in plain code: it starts what can start, several tasks at once,
 * waits for what has to wait, tries a failed task again in another way, and wakes the chief only
 * to check a result or to decide. A task's owner is an agent, or a project of the Code section,
 * where the task is a thread in a worktree of its own.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */
import type { AgentColor } from './agents';
import type { RepoRef } from './hosting';
import type { ProviderId } from './sessions';
import { integer } from './setting';

export type GoalErrorCode =
  | 'goals.not_found'
  /** What was asked does not apply to the task as it stands. The message says why. */
  | 'goals.refused';

/** Who does a task: an agent, or a thread of Code in a project. */
export type TaskOwner =
  | { readonly kind: 'agent'; readonly agentId: string; readonly name: string }
  | { readonly kind: 'code'; readonly projectId: string; readonly name: string };

/**
 * Where a task stands. `waiting`: not started (`hold` says for what). `working`: its owner is on
 * it. `answered`: its result is in and the chief has not read it. `done`: read, and it holds.
 * `failed`: tried again and failed. `stopped`: the person or the chief stopped it.
 */
export type TaskState = 'waiting' | 'working' | 'answered' | 'done' | 'failed' | 'stopped';

/** What a task waits for, or what its owner waits for while it works. */
export type TaskHold =
  /** Other tasks of the plan, by number. */
  | { readonly kind: 'after'; readonly tasks: readonly number[] }
  /** Its turn: its owner is on another task, or as many tasks run as may run at once. */
  | { readonly kind: 'turn' }
  /** Its owner's plan limit; `until`: when it resets, if known. */
  | { readonly kind: 'limit'; readonly name: string; readonly until: number | null }
  | { readonly kind: 'signIn'; readonly name: string }
  | { readonly kind: 'paused'; readonly agentId: string; readonly name: string }
  /** The person has not said yet whether this chief may start threads in that project. */
  | { readonly kind: 'allow'; readonly projectId: string; readonly name: string }
  /** Working: its owner asks the person something. `text`: what, in its own words. */
  | {
      readonly kind: 'person';
      readonly verb: 'answer' | 'review' | 'takeOver';
      readonly questionId: string | null;
      readonly text: string | null;
    }
  /** A Code task whose turn is over: the project's own checks run. */
  | { readonly kind: 'checks' };

/** What a thread of Code made of its task. */
export interface CodeResult {
  readonly branch: string | null;
  readonly files: number;
  readonly added: number;
  readonly removed: number;
  /** Paths, the first of them. */
  readonly paths: readonly string[];
  /** The project's own checks over its last turn; `null`: it has none, or nothing changed. */
  readonly checks: {
    readonly passed: readonly string[];
    readonly failed: readonly string[];
  } | null;
  readonly pullRequest: {
    readonly repo: RepoRef;
    readonly number: number;
    /** `null` when the service could not be asked. */
    readonly title: string | null;
    readonly url: string;
    readonly state: 'open' | 'draft' | 'merged' | 'closed' | null;
  } | null;
}

/** An earlier try of a task, and why it was not the last. */
export interface TaskTry {
  readonly owner: TaskOwner;
  readonly how: 'failed' | 'limited' | 'sentBack' | 'moved';
  /** The tool's or the chief's words, short. */
  readonly why: string | null;
  readonly at: number;
}

export interface GoalTask {
  /** 1 for the first: how the plan, the chief and the person name it. */
  readonly number: number;
  readonly title: string;
  /** Everything its owner was told to do. */
  readonly task: string;
  /** What "done" means for it. */
  readonly done: string;
  /** Tasks whose results it needs. */
  readonly after: readonly number[];
  readonly owner: TaskOwner;
  readonly state: TaskState;
  readonly hold: TaskHold | null;
  /** Its result in its owner's words. */
  readonly result: string | null;
  /** A Code task's facts, once its thread ended a turn. */
  readonly code: CodeResult | null;
  /** Why it failed, in the tool's own words when it gave some. */
  readonly error: string | null;
  /** Where the work is: the agent's conversation, or the thread of Code; the turn that ended it. */
  readonly threadId: string | null;
  readonly turnId: string | null;
  /** The person's words added to it, oldest first. */
  readonly words: readonly string[];
  /** `stopped` because the chief found it is not needed: what comes after goes on without it. */
  readonly skipped: boolean;
  readonly tries: readonly TaskTry[];
  readonly startedAt: number | null;
  readonly endedAt: number | null;
}

export interface Goal {
  readonly id: string;
  /** The chief that leads it. */
  readonly agentId: string;
  /** Its conversation, and the notice there that the plan is drawn at. */
  readonly threadId: string;
  readonly itemId: string | null;
  readonly title: string;
  readonly state: 'running' | 'done' | 'stopped';
  readonly tasks: readonly GoalTask[];
  /** Projects its tasks need and the person has not said yes to. */
  readonly asks: readonly { readonly projectId: string; readonly name: string }[];
  /**
   * The chief could not read the results (its turn failed or was stopped) and nothing else moves:
   * the person can ask again. `null` otherwise.
   */
  readonly held: { readonly error: string | null } | null;
  /** The chief is reading results now. */
  readonly reading: boolean;
  /**
   * What the chief's last word leaves for the person to answer or do, a line each, until they
   * write in that conversation or say it is done (`settle`).
   */
  readonly needs: readonly string[];
  /** The chief's last word in its conversation; `null` while there is none. */
  readonly wordItemId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
}

/** What the person changes on a task. */
export type TaskChange =
  | { readonly kind: 'give'; readonly to: OwnerChoice }
  | { readonly kind: 'stop' }
  /** A word for its owner: with the task when it starts, or on top of what it did. */
  | { readonly kind: 'say'; readonly text: string }
  /** Once more, from the start of the task. */
  | { readonly kind: 'again' };

/** An owner as the person picks it. */
export type OwnerChoice =
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'code'; readonly projectId: string };

/** A thread of Code an agent started: what Code marks it with, and where to go back to. */
export interface StartedInCode {
  readonly threadId: string;
  readonly agentId: string;
  /** The plan and the task it belongs to, when it is one of a plan. */
  readonly goalId: string | null;
  readonly task: number | null;
  readonly title: string;
  readonly projectName: string;
  readonly state: 'working' | 'answered' | 'failed' | 'stopped';
  readonly hold: TaskHold | null;
  readonly code: CodeResult | null;
  readonly error: string | null;
}

/** What the person lets an agent do in Code. */
export interface CodeAccess {
  readonly agentId: string;
  /** It may start threads at all. The chief may from the start; any other agent once turned on. */
  readonly on: boolean;
  /** Projects it may start threads in without asking again. */
  readonly projects: readonly { readonly projectId: string; readonly name: string }[];
  /** The tool and controls its threads start with; `null`: what the person's own new threads do. */
  readonly tool: {
    readonly providerId: ProviderId;
    readonly controls: Readonly<Record<string, string>>;
  } | null;
}

export const TEAM_IDS = ['ship', 'research', 'repository', 'inbox'] as const;
export type TeamId = (typeof TEAM_IDS)[number];

/** A team that is ready to start with one press, made of what the person has. */
export interface ReadyTeam {
  readonly id: TeamId;
  /** What it does, in a few words ("Ship a feature"). */
  readonly title: string;
  /** Who is in it: each an agent it makes, or a project's threads of Code. */
  readonly members: readonly {
    readonly kind: 'agent' | 'code';
    readonly name: string;
    readonly role: string;
    readonly faceSeed: string;
    readonly color: AgentColor;
  }[];
  /** Projects it can start on, the last used first; empty when it needs none. */
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}

export interface GoalsDomain {
  methods: {
    /** Every plan that runs, then the latest that ended. */
    list: { params: undefined; result: readonly Goal[] };
    change: {
      params: { readonly goalId: string; readonly task: number; readonly change: TaskChange };
      result: Goal;
    };
    /** A task the person adds; it starts at once. */
    add: {
      params: { readonly goalId: string; readonly text: string; readonly to: OwnerChoice };
      result: Goal;
    };
    /** Stops every task that runs and ends the plan. What was made stays. */
    stop: { params: { readonly goalId: string }; result: Goal };
    /** One thing the plan left for the person is done, or needs nothing any more. */
    settle: { params: { readonly goalId: string; readonly need: string }; result: Goal };
    /** Asks the chief again to read the results it could not read (`held`). */
    readAgain: { params: { readonly goalId: string }; result: Goal };
    /** The person's answer to "start threads in this project?". A no stops the tasks that asked. */
    allow: {
      params: { readonly goalId: string; readonly projectId: string; readonly yes: boolean };
      result: Goal;
    };

    /** Threads of Code that agents started. */
    startedInCode: { params: undefined; result: readonly StartedInCode[] };
    codeAccess: { params: { readonly agentId: string }; result: CodeAccess };
    setCodeAccess: {
      params: {
        readonly agentId: string;
        /** Left out: as it is. */
        readonly on?: boolean;
        readonly project?: { readonly projectId: string; readonly allowed: boolean };
        /** `null`: what the person's own new threads do. */
        readonly tool?: CodeAccess['tool'];
      };
      result: CodeAccess;
    };

    /** The teams that apply to what is on this computer and connected. */
    teams: { params: undefined; result: readonly ReadyTeam[] };
    /** Makes the team's agents (and the chief, when there is none). Answers with the chief's id. */
    startTeam: {
      params: {
        readonly id: TeamId;
        readonly projectId: string | null;
        readonly providerId: ProviderId;
        readonly controls: Readonly<Record<string, string>>;
      };
      result: { readonly chiefId: string; readonly agentIds: readonly string[] };
    };
  };
  events: {
    changed: Goal;
    removed: { readonly id: string };
    startedInCode: StartedInCode;
    codeAccessChanged: CodeAccess;
  };
}

export const GOAL_LIMITS = {
  /** Tasks in one plan. */
  tasks: 20,
  title: 80,
  text: 8000,
  done: 600,
  /** A result kept with the plan; the whole of it is in its owner's conversation. */
  result: 12_000,
  word: 4000,
  /** Plans one chief runs at once. */
  running: 4,
} as const;

export const goalsSettings = {
  /** Tasks of the chief's plans that work at once. */
  atOnce: integer(4, { min: 1, max: 12 }),
};
