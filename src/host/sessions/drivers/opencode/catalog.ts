/**
 * What OpenCode can run, read from its own commands before any session
 * exists. OpenCode 1: `opencode models --verbose` (each model as its id line
 * followed by its JSON, with its variants and cost) and `opencode agent list`
 * (each agent as `name (primary|subagent)` followed by its permission rules,
 * in the order OpenCode applies them: the last matching rule wins).
 * OpenCode 2 (2.5.1 checked) has neither: `opencode models` prints the ids
 * alone and `opencode debug agents` prints the agents as JSON, rules included.
 */

import { isRecord } from '../acp/protocol.ts';

export interface OpenCodeModel {
  /** `provider/model`, as OpenCode names it everywhere. */
  readonly id: string;
  readonly providerId: string;
  readonly name: string;
  /** Variant names, as OpenCode lists them; empty when the model has none. */
  readonly variants: readonly string[];
  /** Zero input and output cost, as OpenCode reports it. */
  readonly free: boolean;
  readonly contextTokens: number | null;
  /**
   * Read from a list of ids alone (OpenCode 2): its name and variants are the ones a
   * session showed, once one has; until then the name is the id's model part.
   */
  readonly idOnly?: boolean;
}

export interface PermissionRule {
  readonly permission: string;
  readonly pattern: string;
  readonly action: string;
}

export interface OpenCodeAgent {
  readonly name: string;
  readonly kind: 'primary' | 'subagent';
  readonly rules: readonly PermissionRule[];
  /** OpenCode 2's own name for it ("Build"); OpenCode 1 shows the id itself. */
  readonly label?: string;
  readonly description?: string;
  /** OpenCode 2 marks the agents it keeps out of every picker. */
  readonly hidden?: boolean;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Parses `opencode models --verbose`. Lines it cannot read are skipped. */
export function parseModels(output: string): OpenCodeModel[] {
  const models: OpenCodeModel[] = [];
  const lines = output.replace(/\r/g, '').split('\n');
  let index = 0;
  while (index < lines.length) {
    const head = lines[index]?.trim() ?? '';
    index++;
    if (!/^[^\s{}[\]]+\/\S+$/.test(head)) continue;
    // The JSON object that follows runs to the next line that closes it at column 0.
    if (lines[index]?.trim() !== '{') continue;
    const start = index;
    while (index < lines.length && lines[index] !== '}') index++;
    const body = lines.slice(start, index + 1).join('\n');
    index++;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const slash = head.indexOf('/');
    const providerId =
      typeof parsed.providerID === 'string' ? parsed.providerID : head.slice(0, slash);
    const cost = isRecord(parsed.cost) ? parsed.cost : {};
    const limit = isRecord(parsed.limit) ? parsed.limit : {};
    models.push({
      id: head,
      providerId,
      name:
        typeof parsed.name === 'string' && parsed.name !== '' ? parsed.name : head.slice(slash + 1),
      variants: isRecord(parsed.variants)
        ? Object.keys(parsed.variants).filter((variant) => variant !== 'default')
        : [],
      free: number(cost.input) === 0 && number(cost.output) === 0,
      contextTokens: number(limit.context),
    });
  }
  return models;
}

/** Parses `opencode agent list`. */
export function parseAgents(output: string): OpenCodeAgent[] {
  const agents: OpenCodeAgent[] = [];
  const parts = output.replace(/\r/g, '').split(/^(\S+) \((primary|subagent)\)[ \t]*$/m);
  for (let at = 1; at + 2 < parts.length + 1; at += 3) {
    const name = parts[at];
    const kind = parts[at + 1];
    const body = parts[at + 2] ?? '';
    if (!name || (kind !== 'primary' && kind !== 'subagent')) continue;
    let rules: PermissionRule[] = [];
    try {
      const parsed: unknown = JSON.parse(body);
      if (Array.isArray(parsed)) {
        rules = parsed.filter(
          (rule): rule is PermissionRule =>
            isRecord(rule) &&
            typeof rule.permission === 'string' &&
            typeof rule.pattern === 'string' &&
            typeof rule.action === 'string',
        );
      }
    } catch {
      // An agent whose rules cannot be read is still listed.
    }
    agents.push({ name, kind, rules });
  }
  return agents;
}

/** Parses OpenCode 2's `opencode models`: one `provider/model` per line, nothing else. */
export function parseModelList(output: string): OpenCodeModel[] {
  const models: OpenCodeModel[] = [];
  for (const raw of output.replace(/\r/g, '').split('\n')) {
    const id = raw.trim();
    if (!/^[^\s{}[\]]+\/\S+$/.test(id)) continue;
    const slash = id.indexOf('/');
    models.push({
      id,
      providerId: id.slice(0, slash),
      name: id.slice(slash + 1),
      variants: [],
      free: false,
      contextTokens: null,
      idOnly: true,
    });
  }
  return models;
}

/**
 * OpenCode 2 calls the permission to run commands `shell`; its configuration still
 * takes it as `bash` (2.5.1: `{"permission":{"bash":"ask"}}` became the rule
 * `shell * ask`). Rules read from OpenCode 2 are kept under the configuration's name.
 */
const CONFIG_NAME: Readonly<Record<string, string>> = { shell: 'bash' };

/** Parses `opencode debug agents` (OpenCode 2): a JSON list of agents with their rules. */
export function parseDebugAgents(output: string): OpenCodeAgent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim());
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const agents: OpenCodeAgent[] = [];
  for (const entry of parsed) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') continue;
    // An agent of mode `all` is offered as a primary agent too.
    const kind = entry.mode === 'subagent' ? 'subagent' : 'primary';
    const rules = Array.isArray(entry.permissions)
      ? entry.permissions.flatMap((rule): PermissionRule[] =>
          isRecord(rule) &&
          typeof rule.action === 'string' &&
          typeof rule.resource === 'string' &&
          typeof rule.effect === 'string'
            ? [
                {
                  permission: CONFIG_NAME[rule.action] ?? rule.action,
                  pattern: rule.resource,
                  action: rule.effect,
                },
              ]
            : [],
        )
      : [];
    agents.push({
      name: entry.id,
      kind,
      rules,
      ...(typeof entry.name === 'string' && entry.name !== '' ? { label: entry.name } : {}),
      ...(typeof entry.description === 'string' && entry.description !== ''
        ? { description: entry.description }
        : {}),
      hidden: entry.hidden === true,
    });
  }
  return agents;
}

/** The permissions the careful mode asks for, in OpenCode's names. */
export const CAREFUL_PERMISSIONS = ['edit', 'bash', 'external_directory'] as const;

/** What an agent does with a permission for an arbitrary target: its last rule for `*` wins. */
export function decides(agent: OpenCodeAgent, permission: string): string | null {
  let action: string | null = null;
  for (const rule of agent.rules) {
    if ((rule.permission === permission || rule.permission === '*') && rule.pattern === '*') {
      action = rule.action;
    }
  }
  return action;
}

/**
 * The rules that make an agent ask before it edits, runs a command or reaches
 * outside the project, for `OPENCODE_PERMISSION`. A permission the agent
 * already refuses is left alone, so asking never widens a refusal (plan's
 * edits stay refused).
 */
export function carefulRules(agent: OpenCodeAgent | null): Record<string, 'ask'> {
  const rules: Record<string, 'ask'> = {};
  for (const permission of CAREFUL_PERMISSIONS) {
    if (agent && decides(agent, permission) === 'deny') continue;
    rules[permission] = 'ask';
  }
  return rules;
}

/** OpenCode's own label for a variant name (as its agent protocol shows it). */
export function variantLabel(variant: string): string {
  return variant
    .split(/[_-]/)
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}
