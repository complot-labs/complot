/**
 * The tool's requests to the person: command and file-change approvals,
 * permission requests, questions and tool-server forms. Each becomes one
 * `PersonRequest` whose choices are the tool's own decisions, in its order,
 * and each answer goes back in the exact shape the tool expects.
 */

import type {
  PersonRequest,
  Question,
  RequestAnswer,
  RequestChoice,
  ToolDetail,
} from '../../../../shared/sessions.ts';
import type {
  CommandApprovalParams,
  ElicitationField,
  ElicitationParams,
  FileChangeApprovalParams,
  PermissionsApprovalParams,
  UserInputParams,
} from './protocol.ts';
import type { CodexStrings } from './strings.ts';
import { parsedCommand } from './tools.ts';

/** A request ready for the person, with how to answer the tool. */
export interface MappedRequest {
  readonly request: PersonRequest;
  /** The reply to the tool for the person's answer. */
  reply(answer: RequestAnswer): unknown;
  /** The reply when the person can no longer answer (the turn was stopped). */
  cancelled(): unknown;
}

/** `fileChange` → `File change`: a word of the tool this version has no words for, spaced for reading. */
export function decisionLabel(decision: string): string {
  const spaced = decision.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * A decision on the request card, in the verbs every tool's card uses (allow,
 * deny), with the scope this tool gives it. `cancel` refuses and stops the
 * turn, so it says both.
 */
function decisionWords(decision: string, strings: CodexStrings): string {
  switch (decision) {
    case 'accept':
      return strings.accept;
    case 'acceptForSession':
      return strings.acceptForSession;
    case 'decline':
      return strings.decline;
    case 'cancel':
      return strings.cancel;
    default:
      return decisionLabel(decision);
  }
}

function choice(id: string, label: string, role: RequestChoice['role']): RequestChoice {
  return { id, label, role };
}

function base(
  id: string,
  type: PersonRequest['type'],
  title: string,
  detail: ToolDetail | null,
  choices: readonly RequestChoice[],
  questions: readonly Question[] = [],
): PersonRequest {
  return {
    id,
    type,
    title,
    detail,
    questions,
    choices,
    state: 'pending',
    answeredWith: null,
  };
}

type CommandDecision = NonNullable<CommandApprovalParams['availableDecisions']>[number];

/** The decision's id as the person picks it (network amendments are numbered). */
function decisionId(decision: CommandDecision, networkIndex: number): string {
  if (typeof decision === 'string') return decision;
  if ('acceptWithExecpolicyAmendment' in decision) return 'acceptWithExecpolicyAmendment';
  return `applyNetworkPolicyAmendment:${networkIndex}`;
}

/** The decisions the tool would offer when it does not list them itself. */
function fallbackDecisions(params: CommandApprovalParams): CommandDecision[] {
  const decisions: CommandDecision[] = ['accept', 'acceptForSession'];
  const amendment = params.proposedExecpolicyAmendment ?? null;
  if (amendment && amendment.length > 0) {
    decisions.push({ acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment } });
  }
  for (const entry of params.proposedNetworkPolicyAmendments ?? []) {
    decisions.push({ applyNetworkPolicyAmendment: { network_policy_amendment: entry } });
  }
  decisions.push('decline', 'cancel');
  return decisions;
}

export function commandApproval(
  id: string,
  params: CommandApprovalParams,
  strings: CodexStrings,
): MappedRequest {
  // The tool lists, in order, the decisions it accepts for this prompt; only
  // those are offered. Older versions omit the list.
  const offered =
    params.availableDecisions && params.availableDecisions.length > 0
      ? params.availableDecisions
      : fallbackDecisions(params);
  const declines = offered.includes('decline');
  const byId = new Map<string, CommandDecision>();
  const choices: RequestChoice[] = [];
  let networkIndex = 0;
  for (const decision of offered) {
    const choiceId = decisionId(decision, networkIndex);
    if (byId.has(choiceId)) continue;
    byId.set(choiceId, decision);
    if (typeof decision === 'string') {
      const role =
        decision === 'accept'
          ? 'allow'
          : decision === 'acceptForSession'
            ? 'allowAlways'
            : decision === 'decline' || !declines
              ? 'deny'
              : 'other';
      choices.push(choice(choiceId, decisionWords(decision, strings), role));
    } else if ('acceptWithExecpolicyAmendment' in decision) {
      const words = decision.acceptWithExecpolicyAmendment.execpolicy_amendment.join(' ');
      choices.push(choice(choiceId, strings.acceptAlways(words), 'allowAlways'));
    } else {
      networkIndex++;
      const entry = decision.applyNetworkPolicyAmendment.network_policy_amendment;
      choices.push(
        choice(
          choiceId,
          entry.action === 'allow'
            ? strings.networkAllow(entry.host)
            : strings.networkDeny(entry.host),
          entry.action === 'allow' ? 'allowAlways' : 'deny',
        ),
      );
    }
  }
  // Refusing without a pick: decline where the tool offers it, else cancel.
  const refusal: CommandDecision = declines ? 'decline' : 'cancel';

  const host = params.networkApprovalContext;
  const command = params.command ?? null;
  const title =
    params.reason ??
    parsedCommand(params.commandActions) ??
    command ??
    (host ? `${host.protocol}://${host.host}` : decisionLabel(params.kind ?? 'command'));
  const detail: ToolDetail | null = command
    ? {
        type: 'command',
        command,
        cwd: params.cwd ?? null,
        output: '',
        truncated: false,
        exitCode: null,
      }
    : host
      ? { type: 'fetch', url: `${host.protocol}://${host.host}` }
      : null;

  return {
    request: base(id, 'approval', title, detail, choices),
    reply(answer) {
      const picked = answer.choiceId === null ? undefined : byId.get(answer.choiceId);
      return { decision: picked ?? refusal };
    },
    cancelled: () => ({ decision: 'cancel' }),
  };
}

export function fileChangeApproval(
  id: string,
  params: FileChangeApprovalParams,
  detail: ToolDetail | null,
  paths: readonly string[],
  strings: CodexStrings,
): MappedRequest {
  const decisions = ['accept', 'acceptForSession', 'decline', 'cancel'] as const;
  const roles: Record<(typeof decisions)[number], RequestChoice['role']> = {
    accept: 'allow',
    acceptForSession: 'allowAlways',
    decline: 'deny',
    cancel: 'other',
  };
  const title =
    params.reason ?? (paths.length > 0 ? paths.join(', ') : decisionLabel('fileChange'));
  return {
    request: base(
      id,
      'approval',
      title,
      detail,
      decisions.map((decision) =>
        choice(decision, decisionWords(decision, strings), roles[decision]),
      ),
    ),
    reply(answer) {
      const picked = answer.choiceId ?? 'decline';
      return { decision: (decisions as readonly string[]).includes(picked) ? picked : 'decline' };
    },
    cancelled: () => ({ decision: 'cancel' }),
  };
}

export function permissionsApproval(
  id: string,
  params: PermissionsApprovalParams,
  strings: CodexStrings,
): MappedRequest {
  const wanted = params.permissions ?? { network: null, fileSystem: null };
  const parts: string[] = [];
  if (wanted.network?.enabled) parts.push(strings.networkAccess);
  if (wanted.fileSystem?.read?.length)
    parts.push(strings.readAccess(wanted.fileSystem.read.join(', ')));
  if (wanted.fileSystem?.write?.length) {
    parts.push(strings.writeAccess(wanted.fileSystem.write.join(', ')));
  }
  const title = params.reason ?? parts.join(' · ');
  const granted: Record<string, unknown> = {};
  if (wanted.network) granted.network = wanted.network;
  if (wanted.fileSystem) granted.fileSystem = wanted.fileSystem;
  return {
    request: base(
      id,
      'approval',
      title,
      { type: 'generic', input: parts.join('\n'), output: null },
      [
        choice('turn', strings.grantTurn, 'allow'),
        choice('session', strings.grantSession, 'allowAlways'),
        choice('decline', strings.decline, 'deny'),
      ],
    ),
    reply(answer) {
      if (answer.choiceId === 'turn' || answer.choiceId === 'session') {
        return { permissions: granted, scope: answer.choiceId };
      }
      return { permissions: {}, scope: 'turn' };
    },
    cancelled: () => ({ permissions: {}, scope: 'turn' }),
  };
}

/** Picks for a question; free text arrives either as a pick that is not an option, or as `text`. */
function answersFor(question: Question, answer: RequestAnswer, onlyQuestion: boolean): string[] {
  const picks = answer.picks[question.id] ?? [];
  const labels = picks.map(
    (pick) => question.options.find((option) => option.id === pick)?.label ?? pick,
  );
  if (labels.length === 0 && onlyQuestion && answer.text) return [answer.text];
  return labels;
}

export function userInput(id: string, params: UserInputParams): MappedRequest {
  const questions: Question[] = (params.questions ?? []).map((question) => ({
    id: question.id,
    prompt: question.header ? `${question.header}\n${question.question}` : question.question,
    options: (question.options ?? []).map((option) => ({
      id: option.label,
      label: option.label,
      hint: option.description || null,
    })),
    multiple: false,
    allowText: question.isOther || !question.options || question.options.length === 0,
  }));
  const title = params.questions?.[0]?.header || params.questions?.[0]?.question || '';
  return {
    request: base(id, 'question', title, null, [], questions),
    reply(answer) {
      const answers: Record<string, { answers: string[] }> = {};
      for (const question of questions) {
        answers[question.id] = { answers: answersFor(question, answer, questions.length === 1) };
      }
      return { answers };
    },
    cancelled: () => ({ answers: {} }),
  };
}

function fieldQuestion(name: string, field: ElicitationField, strings: CodexStrings): Question {
  const prompt = field.title ?? field.description ?? name;
  if (field.type === 'boolean') {
    return {
      id: name,
      prompt,
      options: [
        { id: 'true', label: strings.yes, hint: null },
        { id: 'false', label: strings.no, hint: null },
      ],
      multiple: false,
      allowText: false,
    };
  }
  const titled = field.oneOf ?? field.items?.anyOf ?? null;
  const plain = field.enum ?? field.items?.enum ?? null;
  const options = titled
    ? titled.map((entry) => ({ id: entry.const, label: entry.title, hint: null }))
    : plain
      ? plain.map((value, index) => ({
          id: value,
          label: field.enumNames?.[index] ?? value,
          hint: null,
        }))
      : [];
  return {
    id: name,
    prompt,
    options,
    multiple: field.type === 'array',
    allowText: options.length === 0,
  };
}

function fieldValue(field: ElicitationField, values: readonly string[]): unknown {
  switch (field.type) {
    case 'boolean':
      return values[0] === 'true';
    case 'number':
    case 'integer': {
      const parsed = Number(values[0]);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    case 'array':
      return [...values];
    default:
      return values[0];
  }
}

export function elicitation(
  id: string,
  params: ElicitationParams,
  strings: CodexStrings,
): MappedRequest {
  const choices = [
    choice('accept', strings.accept, 'allow'),
    choice('decline', strings.decline, 'deny'),
    choice('cancel', strings.dismiss, 'other'),
  ];
  const title = `${params.serverName}: ${params.message}`;
  if (params.mode === 'url') {
    return {
      request: base(id, 'approval', title, { type: 'fetch', url: params.url }, choices),
      reply(answer) {
        const action =
          answer.choiceId === 'accept'
            ? 'accept'
            : answer.choiceId === 'cancel'
              ? 'cancel'
              : 'decline';
        return { action, content: null, _meta: null };
      },
      cancelled: () => ({ action: 'cancel', content: null, _meta: null }),
    };
  }
  const fields = Object.entries(params.requestedSchema?.properties ?? {}).filter(
    (entry): entry is [string, ElicitationField] => entry[1] !== undefined,
  );
  const questions = fields.map(([name, field]) => fieldQuestion(name, field, strings));
  return {
    request: base(id, 'question', title, null, choices, questions),
    reply(answer) {
      const action =
        answer.choiceId === 'cancel'
          ? 'cancel'
          : answer.choiceId === 'decline'
            ? 'decline'
            : 'accept';
      if (action !== 'accept') return { action, content: null, _meta: null };
      const content: Record<string, unknown> = {};
      fields.forEach(([name, field], index) => {
        const question = questions[index];
        if (!question) return;
        const picks = answer.picks[name] ?? [];
        const values =
          picks.length > 0 ? picks : questions.length === 1 && answer.text ? [answer.text] : [];
        if (values.length === 0) return;
        const value = fieldValue(field, values);
        if (value !== undefined) content[name] = value;
      });
      return { action, content, _meta: null };
    },
    cancelled: () => ({ action: 'cancel', content: null, _meta: null }),
  };
}
