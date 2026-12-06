/**
 * OpenCode's controls, in OpenCode's words: its models (`provider/model`,
 * grouped by provider), the variants the chosen model accepts, its primary
 * agents, and whether the app makes it ask before edits, commands and work
 * outside the project. A live session's config options refine the names.
 */

import type { ControlOption, SessionControl } from '../../../../shared/sessions.ts';
import { asWords } from '../../../../shared/wording.ts';
import type { ConfigOption } from '../acp/protocol.ts';
import { optionValues } from '../acp/session.ts';
import { type OpenCodeAgent, type OpenCodeModel, variantLabel } from './catalog.ts';

export const CONTROL = {
  model: 'model',
  effort: 'effort',
  agent: 'agent',
  permissionMode: 'permissionMode',
} as const;

/** OpenCode's config option ids over its agent protocol. */
export const CONFIG_IDS: Readonly<Record<string, string>> = {
  model: 'model',
  effort: 'effort',
  agent: 'mode',
};

/** `ask`: the app adds OpenCode rules that ask first. `config`: OpenCode's own settings, untouched. */
export const PERMISSION_MODES = ['ask', 'config'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export const CAREFUL_MODE: PermissionMode = 'ask';
/** OpenCode's variant that applies none of the model's variants. */
export const NO_VARIANT = 'default';
const DEFAULT_AGENT = 'build';

export interface OpenCodeCatalog {
  readonly models: readonly OpenCodeModel[];
  readonly agents: readonly OpenCodeAgent[];
  /** The model OpenCode picks for a new session, once a session showed it. */
  readonly currentModel: string | null;
  /** Provider display names a session showed (`DeepSeek` for `deepseek`). */
  readonly providers: Readonly<Record<string, string>>;
  /** Agent descriptions a session showed. */
  readonly agentHints: Readonly<Record<string, string>>;
  /** Agents a session offered; the agents OpenCode hides are not among them. */
  readonly offeredAgents: readonly string[] | null;
}

/**
 * Providers whose name OpenCode writes itself before any session showed it:
 * OpenCode 1.19.0 names its own provider "OpenCode" in a session's model list
 * ("OpenCode/Big Pickle").
 */
const KNOWN_PROVIDERS: Readonly<Record<string, string>> = { opencode: 'OpenCode' };

/** A provider's name as OpenCode writes it; an id no session named yet, as words. */
export function providerName(catalog: OpenCodeCatalog, providerId: string): string {
  return catalog.providers[providerId] ?? KNOWN_PROVIDERS[providerId] ?? asWords(providerId);
}

export interface ControlWords {
  readonly model: string;
  readonly permissions: string;
  readonly askFirst: string;
  readonly askFirstHint: string;
  readonly asConfigured: string;
  readonly asConfiguredHint: string;
  readonly free: string;
  readonly agent: string;
  readonly variant: string;
}

export function isPermissionMode(value: string | undefined): value is PermissionMode {
  return value !== undefined && (PERMISSION_MODES as readonly string[]).includes(value);
}

function option(
  id: string,
  label: string,
  hint: string | null,
  extra: Partial<ControlOption> = {},
): ControlOption {
  return { id, label, hint, risk: 'none', group: null, unavailable: null, ...extra };
}

/** The agents a person picks from: what a session offered, else the primary agents OpenCode lists. */
export function primaryAgents(catalog: OpenCodeCatalog): string[] {
  if (catalog.offeredAgents && catalog.offeredAgents.length > 0) return [...catalog.offeredAgents];
  const primary = catalog.agents.filter((agent) => agent.kind === 'primary').map((a) => a.name);
  // OpenCode keeps its internal agents out of every picker.
  return primary.filter((name) => !['compaction', 'summary', 'title'].includes(name));
}

function defaultModel(catalog: OpenCodeCatalog): OpenCodeModel | null {
  return (
    catalog.models.find((model) => model.id === catalog.currentModel) ?? catalog.models[0] ?? null
  );
}

export function resolveValues(
  catalog: OpenCodeCatalog | null,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const mode = values[CONTROL.permissionMode];
  out[CONTROL.permissionMode] = isPermissionMode(mode) ? mode : CAREFUL_MODE;
  if (!catalog) return out;
  const agents = primaryAgents(catalog);
  const agent = values[CONTROL.agent];
  out[CONTROL.agent] =
    agent && agents.includes(agent)
      ? agent
      : agents.includes(DEFAULT_AGENT)
        ? DEFAULT_AGENT
        : (agents[0] ?? DEFAULT_AGENT);
  const model =
    catalog.models.find((entry) => entry.id === values[CONTROL.model]) ?? defaultModel(catalog);
  if (!model) return out;
  out[CONTROL.model] = model.id;
  if (model.variants.length > 0) {
    const wanted = values[CONTROL.effort];
    out[CONTROL.effort] = wanted && model.variants.includes(wanted) ? wanted : NO_VARIANT;
  }
  return out;
}

/** The risk of running with OpenCode's own settings: what its build agent does without asking. */
function configRisk(catalog: OpenCodeCatalog, agentName: string): ControlOption['risk'] {
  const agent = catalog.agents.find((entry) => entry.name === agentName);
  if (!agent) return 'elevated';
  const free = ['edit', 'bash', 'external_directory'].some((permission) => {
    let action: string | null = null;
    for (const rule of agent.rules) {
      if ((rule.permission === permission || rule.permission === '*') && rule.pattern === '*') {
        action = rule.action;
      }
    }
    return action === 'allow';
  });
  // Without asking and without a sandbox, a command reaches everything the account can.
  return free ? 'unrestricted' : 'none';
}

export function buildControls(
  catalog: OpenCodeCatalog | null,
  values: Readonly<Record<string, string>>,
  words: ControlWords,
): SessionControl[] {
  const resolved = resolveValues(catalog, values);
  const controls: SessionControl[] = [];
  if (catalog) {
    const fallback = defaultModel(catalog);
    if (fallback && resolved.model) {
      controls.push({
        id: CONTROL.model,
        role: 'model',
        label: words.model,
        options: catalog.models.map((model) =>
          option(
            model.id,
            model.name,
            model.free && !/\bfree\b/i.test(model.name) ? words.free : null,
            {
              group: providerName(catalog, model.providerId),
            },
          ),
        ),
        value: resolved.model,
        defaultValue: fallback.id,
        applies: 'now',
      });
      const model = catalog.models.find((entry) => entry.id === resolved.model);
      if (model && model.variants.length > 0 && resolved.effort) {
        controls.push({
          id: CONTROL.effort,
          role: 'effort',
          label: words.variant,
          options: [...model.variants, NO_VARIANT].map((variant) =>
            option(variant, variantLabel(variant), null),
          ),
          value: resolved.effort,
          defaultValue: NO_VARIANT,
          applies: 'now',
        });
      }
    }
    const agents = primaryAgents(catalog);
    if (agents.length > 1 && resolved.agent) {
      controls.push({
        id: CONTROL.agent,
        role: 'other',
        label: words.agent,
        options: agents.map((name) => option(name, name, catalog.agentHints[name] ?? null)),
        value: resolved.agent,
        defaultValue: agents.includes(DEFAULT_AGENT) ? DEFAULT_AGENT : (agents[0] ?? DEFAULT_AGENT),
        applies: 'nextTurn',
      });
    }
  }
  const agent = resolved.agent ?? DEFAULT_AGENT;
  controls.push({
    id: CONTROL.permissionMode,
    role: 'access',
    label: words.permissions,
    options: [
      option('ask', words.askFirst, words.askFirstHint),
      option('config', words.asConfigured, words.asConfiguredHint, {
        risk: catalog ? configRisk(catalog, agent) : 'elevated',
      }),
    ],
    value: resolved.permissionMode ?? CAREFUL_MODE,
    defaultValue: CAREFUL_MODE,
    applies: 'nextTurn',
  });
  return controls;
}

/** What a live session's config options add: provider names, agent descriptions, the starting model. */
export function learnFromOptions(
  catalog: OpenCodeCatalog,
  options: readonly ConfigOption[],
): OpenCodeCatalog {
  const providers: Record<string, string> = { ...catalog.providers };
  const agentHints: Record<string, string> = { ...catalog.agentHints };
  let offeredAgents = catalog.offeredAgents;
  let currentModel = catalog.currentModel;
  for (const config of options) {
    if (config.id === CONFIG_IDS.model) {
      if (typeof config.currentValue === 'string') currentModel = config.currentValue;
      for (const entry of optionValues(config)) {
        const [providerId] = entry.value.split('/');
        const [providerName] = entry.name.split('/');
        if (providerId && providerName) providers[providerId] = providerName;
      }
    }
    if (config.id === CONFIG_IDS.agent) {
      const entries = optionValues(config);
      offeredAgents = entries.map((entry) => entry.value);
      for (const entry of entries) {
        if (typeof entry.description === 'string' && entry.description !== '') {
          agentHints[entry.value] = entry.description;
        }
      }
    }
  }
  return { ...catalog, providers, agentHints, offeredAgents, currentModel };
}
