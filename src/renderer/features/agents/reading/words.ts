/**
 * The words of a turn's work: the one line a closed group is, and the line of
 * the step under way. Made from the steps themselves (the sites, files and
 * commands they touched), in the screen's language.
 */

import { APP_CATALOG } from '../../../../shared/app-catalog';
import type { Language } from '../../../../shared/i18n';
import type { PersonRequest, ToolCall } from '../../../../shared/sessions';
import { CONNECTED_APP_PREFIX } from '../../../../shared/tools';
import { actionName, humanize, splitIdentifier } from '../../../../shared/wording';
import type { WorkNode } from '../../thread';
import { ownCall, siteOf } from '../tool-words';
import type { Phrase } from './fold';
import type { ReadingStrings } from './strings';

/**
 * How a settled ask reads in an agent's conversation, wherever it is drawn (in a turn's steps
 * or on a line of its own): a plain allow is "Allowed once" (this once, never read as allowed
 * for good), an ask nobody answered is "No answer"; any other keeps the verdict its choice
 * gives ("Always allowed shop.test", "Denied"). What was asked follows it, as the request's
 * own title names it ("Open shop.test?"), and "· Asked 5 times" when it was put more than once.
 */
export function askVerdict(request: PersonRequest, r: ReadingStrings): string | undefined {
  if (request.state === 'cancelled') return r.noAnswer;
  if (request.state !== 'answered') return undefined;
  const role = request.choices.find((choice) => choice.id === request.answeredWith)?.role;
  return role === 'allow' ? r.allowedOnce : undefined;
}

/** "· Asked 5 times": how often an ask was put, after what it asked; nothing when once. */
export function askedNote(count: number, r: ReadingStrings): string | null {
  return count > 1 ? `·\u00a0${r.askedTimes(count)}` : null;
}

type AppVerb = 'read' | 'searched' | 'sent' | 'made' | 'changed' | 'removed' | 'fulfilled';

/** What a connected app's action did, by the first word of its name: a plain verb. */
const APP_VERBS: Readonly<Record<string, AppVerb>> = {
  read: 'read',
  get: 'read',
  fetch: 'read',
  list: 'read',
  view: 'read',
  show: 'read',
  check: 'read',
  retrieve: 'read',
  download: 'read',
  open: 'read',
  search: 'searched',
  find: 'searched',
  query: 'searched',
  lookup: 'searched',
  send: 'sent',
  reply: 'sent',
  forward: 'sent',
  post: 'sent',
  publish: 'sent',
  submit: 'sent',
  share: 'sent',
  create: 'made',
  add: 'made',
  new: 'made',
  draft: 'made',
  schedule: 'made',
  write: 'made',
  upload: 'made',
  save: 'made',
  insert: 'made',
  book: 'made',
  update: 'changed',
  edit: 'changed',
  modify: 'changed',
  set: 'changed',
  move: 'changed',
  rename: 'changed',
  label: 'changed',
  mark: 'changed',
  archive: 'changed',
  patch: 'changed',
  delete: 'removed',
  remove: 'removed',
  trash: 'removed',
  cancel: 'removed',
  fulfil: 'fulfilled',
  fulfill: 'fulfilled',
};

/** The same verbs where the step failed: "could not read", "no pudo leer". */
const FAILED_VERB_WORDS: Readonly<Record<Language, Readonly<Record<AppVerb | 'used', string>>>> = {
  en: {
    read: 'could not read',
    searched: 'could not search',
    sent: 'could not send',
    made: 'could not create',
    changed: 'could not change',
    removed: 'could not delete',
    fulfilled: 'could not fulfil',
    used: 'could not use it',
  },
  es: {
    read: 'no pudo leer',
    searched: 'no pudo buscar',
    sent: 'no pudo enviar',
    made: 'no pudo crear',
    changed: 'no pudo cambiar',
    removed: 'no pudo borrar',
    fulfilled: 'no pudo preparar',
    used: 'no pudo usarlo',
  },
};

const VERB_WORDS: Readonly<Record<Language, Readonly<Record<AppVerb | 'used', string>>>> = {
  en: {
    read: 'read',
    searched: 'searched',
    sent: 'sent',
    made: 'created',
    changed: 'changed',
    removed: 'deleted',
    fulfilled: 'fulfilled',
    used: 'used',
  },
  es: {
    read: 'leyó',
    searched: 'buscó',
    sent: 'envió',
    made: 'creó',
    changed: 'cambió',
    removed: 'borró',
    fulfilled: 'preparó',
    used: 'usó',
  },
};

/** Things an app's action is about: one and many, in English and in Spanish. */
const APP_NOUNS: Readonly<Record<string, readonly [string, string, string, string]>> = {
  message: ['a message', 'messages', 'un mensaje', 'mensajes'],
  email: ['an email', 'emails', 'un correo', 'correos'],
  mail: ['an email', 'emails', 'un correo', 'correos'],
  thread: ['a thread', 'threads', 'un hilo', 'hilos'],
  draft: ['a draft', 'drafts', 'un borrador', 'borradores'],
  event: ['an event', 'events', 'un evento', 'eventos'],
  meeting: ['a meeting', 'meetings', 'una reunión', 'reuniones'],
  file: ['a file', 'files', 'un archivo', 'archivos'],
  document: ['a document', 'documents', 'un documento', 'documentos'],
  folder: ['a folder', 'folders', 'una carpeta', 'carpetas'],
  page: ['a page', 'pages', 'una página', 'páginas'],
  note: ['a note', 'notes', 'una nota', 'notas'],
  task: ['a task', 'tasks', 'una tarea', 'tareas'],
  issue: ['an issue', 'issues', 'una incidencia', 'incidencias'],
  comment: ['a comment', 'comments', 'un comentario', 'comentarios'],
  contact: ['a contact', 'contacts', 'un contacto', 'contactos'],
  invoice: ['an invoice', 'invoices', 'una factura', 'facturas'],
  payment: ['a payment', 'payments', 'un pago', 'pagos'],
  order: ['an order', 'orders', 'un pedido', 'pedidos'],
  project: ['a project', 'projects', 'un proyecto', 'proyectos'],
  label: ['a label', 'labels', 'una etiqueta', 'etiquetas'],
  product: ['a product', 'products', 'un producto', 'productos'],
  customer: ['a customer', 'customers', 'un cliente', 'clientes'],
  location: ['a location', 'locations', 'una ubicación', 'ubicaciones'],
  inventory: ['stock', 'stock levels', 'inventario', 'niveles de inventario'],
  price: ['a price', 'prices', 'un precio', 'precios'],
  stock: ['stock', 'stock', 'el inventario', 'el inventario'],
};

/**
 * A connected app's server and action, from its tool's name; `null` for any other tool. Each
 * tool names it its own way: `mcp__app-gmail__list_messages`, `app-gmail.list_messages`, or
 * `app-gmail_list_messages` (a server's slug has no underscore, so the first one ends it).
 */
function appAction(name: string): { readonly app: string; readonly action: string } | null {
  const trimmed = name.trim();
  const parts = trimmed.split('__');
  const pair =
    parts.length >= 3 && parts[0] === 'mcp'
      ? ([parts[1] ?? '', parts.slice(2).join('_')] as const)
      : (/^([A-Za-z][\w-]*)[.]([A-Za-z][\w-]*)$/.exec(trimmed)?.slice(1, 3) ??
        /^([a-z0-9-]+)_([A-Za-z][\w-]*)$/.exec(trimmed)?.slice(1, 3) ??
        null);
  if (pair === null) return null;
  const [server = '', action = ''] = pair;
  if (!server.startsWith(CONNECTED_APP_PREFIX)) return null;
  const slug = server.slice(CONNECTED_APP_PREFIX.length);
  const app = catalogName(slug) ?? humanize(slug);
  return app === '' ? null : { app, action };
}

/** The server's name as a slug, the way a connected app's server is named from the app's name. */
const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** An app of the catalogue, by the slug its server is named with: its own name ("ClickUp"). */
function catalogName(slug: string): string | null {
  return APP_CATALOG.find((app) => slugOf(app.name) === slug || app.id === slug)?.name ?? null;
}

/**
 * How many things a connected app's step returned, when its answer says it plainly: a list,
 * or an object holding one list. `null` when it does not.
 */
export function appCount(output: string | null | undefined): number | null {
  if (output === null || output === undefined || output.trim() === '') return null;
  try {
    const value: unknown = JSON.parse(output);
    if (Array.isArray(value)) return value.length;
    if (typeof value !== 'object' || value === null) return null;
    const lists = Object.values(value).filter(Array.isArray);
    return lists.length === 1 ? (lists[0] as unknown[]).length : null;
  } catch {
    return null;
  }
}

/**
 * A connected app's step in plain words, in the screen's language: the app's name, a verb in
 * the past and what it was about ("Mail: read messages", "Mail: leyó un mensaje"). Where its
 * action has no words yet, the app's name and a neutral verb ("Mail: used"), never its id.
 * `many` says the thing in the plural (a group's line counts no single calls). A step's own row
 * says how many when its answer said it (`count`: "Mail: read 3 messages"), and what it could
 * not do when it failed ("Mail: could not read messages"). `null` for a tool that is not a
 * connected app's.
 */
export function appStep(
  name: string,
  language: Language,
  many = false,
  of: { readonly count?: number | null; readonly failed?: boolean } = {},
): string | null {
  const pair = appAction(name);
  if (pair === null) return null;
  const words = splitIdentifier(pair.action).map((word) => word.toLowerCase());
  const verb = APP_VERBS[words[0] ?? ''];
  const said = words[1] ?? '';
  const singular = said.endsWith('s') && APP_NOUNS[said] === undefined ? said.slice(0, -1) : said;
  const noun = APP_NOUNS[singular];
  const verbs = (of.failed === true ? FAILED_VERB_WORDS : VERB_WORDS)[language];
  if (verb === undefined || noun === undefined || words.length > 2) {
    return `${pair.app}: ${verbs.used}`;
  }
  const plural = many || singular !== said || words[0] === 'list' || words[0] === 'search';
  const at = (language === 'es' ? 2 : 0) + (plural ? 1 : 0);
  const count = of.failed === true ? null : (of.count ?? null);
  if (count !== null && count > 1 && plural) {
    return `${pair.app}: ${verbs[verb]} ${count} ${noun[at] ?? ''}`;
  }
  return `${pair.app}: ${verbs[verb]} ${noun[at] ?? ''}`;
}

/** How many things a connected app's step that went through brought back, when it says. */
const countOf = (tool: ToolCall): number | null =>
  tool.status === 'done' && tool.detail?.type === 'generic' ? appCount(tool.detail.output) : null;

/** A connected app's step as its own row says it: with its count, or what it could not do. */
export function appStepOf(tool: ToolCall, language: Language): string | null {
  return appStep(tool.name, language, false, {
    count: countOf(tool),
    failed: tool.status === 'failed',
  });
}

/**
 * How a group's line names its app steps: once per app and thing ("Gmail: read messages"),
 * with the most any of those steps brought back when one says ("Gmail: read 3 messages").
 */
export function appGroupLabels(
  tools: readonly ToolCall[],
  language: Language,
): (tool: ToolCall) => string | null {
  const counts = new Map<string, number>();
  for (const tool of tools) {
    const plain = appStep(tool.name, language, true);
    const count = countOf(tool);
    if (plain !== null && count !== null)
      counts.set(plain, Math.max(counts.get(plain) ?? 0, count));
  }
  return (tool) => {
    const plain = appStep(tool.name, language, true);
    if (plain === null) return null;
    const count = counts.get(plain) ?? null;
    return count === null ? plain : appStep(tool.name, language, true, { count });
  };
}

/** Whether a tool is a connected app's. */
export const isAppStep = (name: string): boolean => appAction(name) !== null;

/** A tool the app has no words of its own for, named as a step row names it. */
export function toolLabel(tool: ToolCall, language: Language): string {
  return appStep(tool.name, language) ?? actionName(tool.name);
}

function many(things: readonly string[], one: (thing: string) => string, w: ReadingStrings) {
  const [first, second] = things;
  if (first === undefined) return null;
  if (second === undefined) return one(first);
  return one(things.length === 2 ? w.both(first, second) : w.sitesMore(first, things.length - 1));
}

/** One phrase in words, and whether it starts with a name (which keeps its capital in a list). */
export function phraseWords(
  phrase: Phrase,
  w: ReadingStrings,
): { readonly text: string; readonly named: boolean } {
  const plain = (text: string) => ({ text, named: false });
  const only = phrase.things.length === 1 ? (phrase.things[0] ?? null) : null;
  switch (phrase.kind) {
    case 'browse':
      return plain(many(phrase.things, w.browsed, w) ?? w.usedBrowser);
    case 'fetch':
      return plain(many(phrase.things, w.fetched, w) ?? w.fetched(w.files(phrase.count)));
    case 'edit':
      return plain(w.edited(only ?? w.files(Math.max(phrase.things.length, phrase.count))));
    case 'read':
      return plain(w.read(only ?? w.files(Math.max(phrase.things.length, phrase.count))));
    case 'run':
      return plain(w.ran(only ?? w.commands(phrase.count)));
    case 'search':
      return plain(only === null ? w.searchedTimes(phrase.count) : w.searchedFor(only));
    case 'memory':
      return plain(w.checkedMemory);
    case 'remember':
      return plain(w.savedMemory);
    case 'routines':
      return plain(w.workedRoutines);
    case 'watches':
      return plain(many(phrase.things, w.startedWatching, w) ?? w.workedWatches);
    case 'team':
      return plain(w.checkedTeam);
    case 'plan':
      return plain(w.updatedPlan);
    case 'think':
      return plain(w.thoughtOver);
    case 'app':
    case 'other':
      return { text: phrase.label ?? '', named: true };
  }
}

/**
 * What a closed group did, in one line: its first two phrases ("Browsed shop.example and
 * read notes.md"). `null` when the steps did nothing the line can name.
 */
export function summaryWords(phrases: readonly Phrase[], w: ReadingStrings): string | null {
  const [first, second] = phrases
    .map((phrase) => phraseWords(phrase, w))
    .filter((words) => words.text !== '');
  if (first === undefined) return null;
  if (second === undefined) return first.text;
  // Two steps of one app name it once: "Mail: list messages and read message".
  const app = /^([^:]+): /.exec(first.text)?.[1];
  if (first.named && second.named && app !== undefined && second.text.startsWith(`${app}: `)) {
    return w.both(first.text, second.text.slice(app.length + 2));
  }
  const rest = second.named
    ? second.text
    : `${second.text.charAt(0).toLocaleLowerCase()}${second.text.slice(1)}`;
  return w.both(first.text, rest);
}

const READS = new Set(['read', 'text', 'find', 'screenshot']);

/**
 * The step under way, in a few words: what it does and where ("Reading shop.example").
 * `site` is the page the steps before it were on; `other` names any other step.
 */
export function liveWords(
  node: WorkNode,
  site: string | null,
  w: ReadingStrings,
  other: (tool: ToolCall) => string,
): string {
  const { item } = node;
  if (item.kind === 'reasoning') return w.thinking;
  if (item.kind !== 'tool') return w.thinking;
  const own = ownCall(item.tool.name);
  if (own?.toolset !== 'browser') return other(item.tool);
  let where = site;
  if (own.tool === 'navigate' && item.tool.detail?.type === 'generic') {
    try {
      const input = JSON.parse(item.tool.detail.input) as { url?: unknown };
      where = siteOf(input.url) ?? where;
    } catch {
      // Not a call the app made: the place it was on stands.
    }
  }
  if (own.tool === 'navigate') return where === null ? w.openingPage : w.opening(where);
  if (own.tool === 'tabs') return w.changingPages;
  if (own.tool === 'wait') return where === null ? w.waitingPage : w.waitingFor(where);
  if (READS.has(own.tool)) return where === null ? w.readingPage : w.reading(where);
  return where === null ? w.workingPage : w.workingOn(where);
}
