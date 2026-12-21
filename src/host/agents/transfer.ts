import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  AGENT_COLORS,
  AGENT_TOOLS,
  type Agent,
  type AgentColor,
  type AgentTool,
  MEMORY_KINDS,
  type MemoryKind,
  type RoutineSchedule,
} from '../../shared/agents';
import { POLICY_MODES, type PolicyMode } from '../../shared/browser';
import { type AgentsCore, AgentsError } from './core';
import { routineTarget } from './routines';

const FORMAT = 'complot-agent';
const VERSION = 1;
const FILE_COUNT_LIMIT = 500;
const FILE_BYTES_LIMIT = 20 * 1024 * 1024;
const CONTENT_LIMIT = 40 * 1024 * 1024;

interface ExportedFile {
  readonly path: string;
  readonly data: string;
}

interface Exported {
  readonly format: typeof FORMAT;
  readonly version: number;
  readonly agent: {
    readonly name: string;
    readonly role: string;
    readonly color: string;
    readonly faceSeed: string;
    readonly instructions: string;
    readonly providerId: string;
    readonly controls: Readonly<Record<string, string>>;
    readonly browserMode: string;
    readonly tools: Readonly<Record<string, boolean>>;
  };
  readonly memories?: readonly { text: string; kind: string; origin: string }[];
  readonly routines?: readonly {
    name: string;
    instruction: string;
    schedule: RoutineSchedule;
    timeZone: string;
    target: string;
  }[];
  readonly files?: readonly ExportedFile[];
}

function readFiles(root: string): ExportedFile[] {
  const files: ExportedFile[] = [];
  let total = 0;
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = statSync(path).size;
      if (files.length >= FILE_COUNT_LIMIT || total + size > FILE_BYTES_LIMIT) {
        throw new AgentsError(
          'agents.limit',
          `The workspace is too large to export (at most ${FILE_COUNT_LIMIT} files and 20 MB)`,
        );
      }
      total += size;
      files.push({
        path: relative(root, path).split(sep).join('/'),
        data: readFileSync(path).toString('base64'),
      });
    }
  };
  walk(root);
  return files;
}

/** An agent as a file: its settings and instructions; memories, routines and files only when asked. */
export function exportAgent(
  core: AgentsCore,
  agent: Agent,
  include: { memories: boolean; routines: boolean; files: boolean },
): { fileName: string; content: string } {
  const exported: Exported = {
    format: FORMAT,
    version: VERSION,
    agent: {
      name: agent.name,
      role: agent.role,
      color: agent.color,
      faceSeed: agent.faceSeed,
      instructions: agent.instructions,
      providerId: agent.providerId,
      controls: agent.controls,
      browserMode: agent.browserMode,
      tools: agent.tools,
    },
    ...(include.memories
      ? {
          memories: core.memories
            .list(agent.id, null, 5000, 0)
            .memories.map((m) => ({ text: m.text, kind: m.kind, origin: m.origin })),
        }
      : {}),
    ...(include.routines
      ? {
          routines: core.routines.list(agent.id).map((r) => ({
            name: r.name,
            instruction: r.instruction,
            schedule: r.schedule,
            timeZone: r.timeZone,
            target: r.target,
          })),
        }
      : {}),
    ...(include.files ? { files: readFiles(agent.workspace) } : {}),
  };
  const slug = agent.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return {
    fileName: `${slug === '' ? 'agent' : slug}.complot-agent.json`,
    content: JSON.stringify(exported, null, 2),
  };
}

/**
 * A new agent from an exported file. Access is always the tool's careful
 * option and browsing at most `guided`; folders are not carried over (paths
 * from another computer are not a grant); routines arrive paused.
 */
export async function importAgent(core: AgentsCore, content: string): Promise<Agent> {
  if (typeof content !== 'string' || content.length > CONTENT_LIMIT) {
    throw new AgentsError('agents.invalid', 'The file is too large');
  }
  let parsed: Exported;
  try {
    parsed = JSON.parse(content) as Exported;
  } catch {
    throw new AgentsError('agents.invalid', 'The file is not an exported agent');
  }
  if (parsed?.format !== FORMAT || typeof parsed.agent !== 'object' || parsed.agent === null) {
    throw new AgentsError('agents.invalid', 'The file is not an exported agent');
  }
  if (parsed.version > VERSION) {
    throw new AgentsError('agents.invalid', 'The file comes from a newer version of the app');
  }
  const source = parsed.agent;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const controls = Object.fromEntries(
    Object.entries(
      typeof source.controls === 'object' && source.controls !== null ? source.controls : {},
    ).filter(([, value]) => typeof value === 'string'),
  ) as Record<string, string>;
  const mode = POLICY_MODES.includes(source.browserMode as PolicyMode)
    ? (source.browserMode as PolicyMode)
    : 'guided';
  const tools = Object.fromEntries(
    AGENT_TOOLS.map((tool) => [tool, source.tools?.[tool] !== false]),
  ) as Record<AgentTool, boolean>;
  const careful = await core.carefulControls(text(source.providerId), controls);
  const agent = await core.create({
    name: text(source.name),
    role: text(source.role),
    color: AGENT_COLORS.includes(source.color as AgentColor) ? (source.color as AgentColor) : null,
    faceSeed: text(source.faceSeed) === '' ? null : text(source.faceSeed),
    instructions: text(source.instructions),
    providerId: text(source.providerId),
    controls: careful,
    browserMode: mode === 'free' ? 'guided' : mode,
    tools,
    folders: [],
  });
  for (const memory of Array.isArray(parsed.memories) ? parsed.memories.slice(0, 5000) : []) {
    const kind = MEMORY_KINDS.includes(memory.kind as MemoryKind)
      ? (memory.kind as MemoryKind)
      : 'fact';
    try {
      core.addMemory(agent.id, text(memory.text), kind);
    } catch {}
  }
  for (const routine of Array.isArray(parsed.routines) ? parsed.routines.slice(0, 50) : []) {
    try {
      const created = core.createRoutine(
        {
          agentId: agent.id,
          name: text(routine.name),
          instruction: text(routine.instruction),
          schedule: routine.schedule,
          timeZone: text(routine.timeZone) === '' ? null : text(routine.timeZone),
          target: routineTarget(routine.target),
        },
        'agent',
      );
      core.setRoutineActive(created.id, false);
    } catch {}
  }
  const root = resolve(agent.workspace);
  for (const file of Array.isArray(parsed.files) ? parsed.files.slice(0, FILE_COUNT_LIMIT) : []) {
    const target = resolve(root, text(file.path));
    if (!target.startsWith(`${root}${sep}`)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(text(file.data), 'base64'));
  }
  return agent;
}
