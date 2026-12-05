/**
 * What OpenCode can run, read from its own commands before any session
 * exists: `opencode models --verbose` (each model as its id line followed by
 * its JSON, with its variants and cost) and `opencode agent list` (each agent
 * as `name (primary|subagent)` followed by its permission rules, in the
 * order OpenCode applies them: the last matching rule wins).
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
