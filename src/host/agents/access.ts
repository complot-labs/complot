import { AGENT_TOOLS, type AgentFolder, type AgentTool } from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import type { ControlOption, SessionControl } from '../../shared/sessions';

/**
 * How much an agent may do, read from each tool's own controls. Nothing here
 * names a permission level of its own: an access control's options carry the
 * tool's risk (`none`, `elevated`, `unrestricted`) and that is all that is
 * compared. Safe by default means the tool's own careful option.
 */

const RISK: Readonly<Record<ControlOption['risk'], number>> = {
  none: 0,
  elevated: 1,
  unrestricted: 2,
};
const BROWSER: Readonly<Record<PolicyMode, number>> = { ask: 0, guided: 1, free: 2 };

function usable(control: SessionControl, id: string | undefined): ControlOption | null {
  const option = control.options.find((o) => o.id === id);
  return option !== undefined && option.unavailable === null ? option : null;
}

/** An access control's careful option: its default when that asks first, else the first that does. */
export function carefulValue(control: SessionControl): string {
  const preferred = usable(control, control.defaultValue);
  if (preferred !== null && preferred.risk === 'none') return preferred.id;
  const careful = control.options.find((o) => o.risk === 'none' && o.unavailable === null);
  return careful?.id ?? control.defaultValue;
}

/**
 * Every control's value for an agent: what was asked for when the tool offers
 * it, the careful option for an access control that was not set, and the
 * tool's own resolved value for the rest.
 */
export function safeControls(
  controls: readonly SessionControl[],
  requested: Readonly<Record<string, string>>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const control of controls) {
    const asked = requested[control.id];
    if (usable(control, asked) !== null) values[control.id] = asked as string;
    else values[control.id] = control.role === 'access' ? carefulValue(control) : control.value;
  }
  return values;
}

/** The widest risk among the access controls' values: 0 asks first, 2 asks nothing. */
export function accessRisk(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
): number {
  let risk = 0;
  for (const control of controls) {
    if (control.role !== 'access') continue;
    const option = usable(control, values[control.id] ?? control.value);
    risk = Math.max(risk, RISK[option?.risk ?? 'none']);
  }
  return risk;
}

/** Access controls above `ceiling` go back to the tool's careful option. */
export function clampControls(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
  ceiling: number,
): Record<string, string> {
  const out: Record<string, string> = { ...values };
  for (const control of controls) {
    if (control.role !== 'access') continue;
    const option = usable(control, values[control.id] ?? control.value);
    if (RISK[option?.risk ?? 'none'] > ceiling) out[control.id] = carefulValue(control);
  }
  return out;
}

export function clampBrowser(mode: PolicyMode, ceiling: PolicyMode): PolicyMode {
  return BROWSER[mode] <= BROWSER[ceiling] ? mode : ceiling;
}

export function clampTools(
  tools: Readonly<Record<AgentTool, boolean>>,
  ceiling: Readonly<Record<AgentTool, boolean>>,
): Record<AgentTool, boolean> {
  return Object.fromEntries(
    AGENT_TOOLS.map((tool) => [tool, tools[tool] && ceiling[tool]]),
  ) as Record<AgentTool, boolean>;
}

function sameFolder(a: string, b: string): boolean {
  const norm = (path: string) =>
    path
      .replace(/[\\/]+$/, '')
      .replace(/\//g, '\\')
      .toLowerCase();
  return norm(a) === norm(b);
}

/** Only folders the creator itself may use (its own folders and its workspace). */
export function clampFolders(
  folders: readonly AgentFolder[],
  creator: { readonly workspace: string; readonly folders: readonly AgentFolder[] },
): AgentFolder[] {
  const allowed = [creator.workspace, ...creator.folders.map((folder) => folder.path)];
  return folders.filter((folder) => allowed.some((path) => sameFolder(path, folder.path)));
}

/**
 * Whether an agent's access lets it change its routines without asking: only
 * when its tool's own mode asks nothing.
 */
export function asksNothing(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
): boolean {
  return accessRisk(controls, values) >= RISK.unrestricted;
}
