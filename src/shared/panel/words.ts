/**
 * Plain words for what a Code thread's agent does with its side panel's pages (the `panel`
 * toolset): a step row says the act, and a request asks for it, in the screen's language.
 * The tool's identifier (`complot-panel_click`, `mcp__complot-panel__click`) never reaches
 * the screen.
 */
import { siteName } from '../browser';
import type { Language } from '../i18n';
import { appServerName } from '../tools';
import { panelWords } from './strings';

type Words = (typeof panelWords)['en'];

/** The tools whose words need nothing of their input. */
const PLAIN: ReadonlySet<string> = new Set([
  'tabs',
  'read',
  'text',
  'wait',
  'screenshot',
  'console',
  'click',
  'hover',
  'type',
  'select',
  'scroll',
  'drag',
]);

/**
 * The side panel's tool a call names, in any coding tool's spelling of its server
 * (`complot-panel_click`, `mcp__complot-panel__click`, `complot-panel.click`): `click`.
 * `null` for anything else.
 */
export function panelToolOf(name: string): string | null {
  const server = appServerName('panel');
  const trimmed = name.trim();
  const at = trimmed.indexOf(server);
  if (at < 0) return null;
  const before = trimmed.slice(0, at);
  if (before !== '' && !before.endsWith('__')) return null;
  const tool = trimmed.slice(at + server.length).replace(/^(?:__|[._/:])/, '');
  return /^[a-z][a-z_]*$/.test(tool) ? tool : null;
}

function fieldsOf(input: string | null): Readonly<Record<string, unknown>> {
  if (input === null || input.trim() === '') return {};
  try {
    const value: unknown = JSON.parse(input);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function short(value: unknown, most = 60): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\s+/g, ' ').trim();
  if (line === '') return null;
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

export interface PanelCallWords {
  /** The act: "Press on the page", "Open". */
  readonly name: string;
  /** What it is done to, when that says something: a site, a key, what is looked for. */
  readonly target: string | null;
}

/**
 * A side panel call in words, from its name and its input as the tool reported it (JSON).
 * Typed text is never repeated. `null` when the call is not one of the side panel's.
 */
export function panelCallWords(
  name: string,
  input: string | null,
  language: Language,
): PanelCallWords | null {
  const tool = panelToolOf(name);
  if (tool === null) return null;
  const w: Words = panelWords[language];
  const fields = fieldsOf(input);
  // The Device tab is named by its tab id: the same tools, the device's words, and which of its
  // phones when it is not the first.
  const phone = typeof fields.tabId === 'string' ? /^device(?:-(\d+))?$/.exec(fields.tabId) : null;
  if (phone !== null) {
    const said = deviceWords(tool, fields, w);
    return phone[1] === undefined ? said : { ...said, name: `${said.name} ${phone[1]}` };
  }
  switch (tool) {
    case 'navigate': {
      if (fields.action === 'back') return { name: w.back, target: null };
      if (fields.action === 'forward') return { name: w.forward, target: null };
      if (fields.action === 'reload') return { name: w.reload, target: null };
      const url = short(fields.url, 400);
      const site = url === null ? null : siteName(url);
      return site === null || site === ''
        ? { name: w.other, target: null }
        : { name: w.navigate, target: site };
    }
    case 'press':
      return { name: w.press, target: short(fields.key, 30) };
    case 'find':
      return { name: w.find, target: short(fields.query) };
    default:
      return { name: PLAIN.has(tool) ? w[tool as keyof Words] : w.other, target: null };
  }
}

function deviceWords(
  tool: string,
  fields: Readonly<Record<string, unknown>>,
  w: Words,
): PanelCallWords {
  switch (tool) {
    case 'read':
    case 'text':
    case 'find':
      return { name: w.deviceRead, target: null };
    case 'screenshot':
      return { name: w.deviceLook, target: null };
    case 'wait':
      return { name: w.deviceWait, target: null };
    case 'click':
      return { name: w.deviceClick, target: null };
    case 'type':
      return { name: w.deviceType, target: null };
    case 'press':
      return { name: w.deviceKey, target: short(fields.key, 30) };
    case 'navigate':
      return fields.action === 'back'
        ? { name: w.deviceKey, target: 'Back' }
        : { name: w.deviceOther, target: null };
    case 'scroll':
      return { name: w.deviceScroll, target: null };
    case 'rotate':
      return { name: w.deviceRotate, target: null };
    default:
      return { name: w.deviceOther, target: null };
  }
}

/** What a request for a side panel call asks, as its title: "Press on the page", "Open shop.test". */
export function panelAskTitle(
  name: string,
  input: string | null,
  language: Language,
): string | null {
  const said = panelCallWords(name, input, language);
  if (said === null) return null;
  return said.target === null ? said.name : `${said.name} ${said.target}`;
}
