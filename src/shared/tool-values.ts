/** A setting that keeps what the person chose in each tool's controls, in the tool's own ids. */
import type { SettingSpec } from './setting';

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The values of a tool's controls, by tool and control id, exactly as the tool names them. */
export const controlsByTool: SettingSpec<
  Readonly<Record<string, Readonly<Record<string, string>>>>
> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const tools = Object.entries(value);
    if (tools.length > 32) return undefined;
    const kept: Record<string, Record<string, string>> = {};
    for (const [tool, controls] of tools) {
      if (!ID.test(tool)) return undefined;
      if (typeof controls !== 'object' || controls === null || Array.isArray(controls)) {
        return undefined;
      }
      const entries = Object.entries(controls);
      if (entries.length > 32) return undefined;
      const values: Record<string, string> = {};
      for (const [id, chosen] of entries) {
        if (typeof chosen !== 'string' || id.length > 64 || chosen.length > 200) return undefined;
        values[id] = chosen;
      }
      kept[tool] = values;
    }
    return kept;
  },
};
