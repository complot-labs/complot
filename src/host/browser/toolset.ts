import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../../node/log';
import { PURCHASE_ALLOWED } from '../../shared/asks';
import {
  type EngineTab,
  NO_CREDENTIALS,
  normalizeAddress,
  POLICY_MODES,
  type PolicyMode,
  type PreviewAction,
  type ProfileId,
  parseProfile,
  siteName,
  webOrigin,
} from '../../shared/browser';
import type { Translation } from '../../shared/i18n';
import { panelToolOf } from '../../shared/panel/words';
import type {
  ApprovalRequest,
  ToolCallContext,
  ToolDefinition,
  ToolResult,
  ToolsetDefinition,
} from '../tools/types';
import { ToolError } from '../tools/types';
import type { BrowserCore } from './core';
import { clean, describeNode, findNodes, namePressables, paginate, renderOutline } from './outline';
import {
  delay,
  errorText,
  type PageProblem,
  type PhoneScroll,
  Pilot,
  type Settled,
  type Target,
} from './pilot';
import {
  asksEachTime,
  asksEverySend,
  type ControlFacts,
  classify,
  decide,
  type GateInput,
  isLoopbackOrigin,
  sendsByKey,
} from './policy';
import type {
  BrowserCall,
  DeviceAct,
  PanelDevice,
  PanelDevices,
  PanelPage,
  PartFound,
} from './service';
import { type SiteRules, siteOf } from './sites';
import {
  ASK_FIRST,
  isCardHint,
  NO_CARD_DETAILS,
  paysOrOrders,
  SPEND_MS,
  SPENDING_OFF,
  type Spending,
  type SpendPass,
  spendGate,
} from './spending';
import type { browserStrings } from './strings';
import {
  LOCATE_ELEMENT,
  type LocatedPart,
  locateWords,
  WHOLE_PART,
  WHOLE_TEXT,
} from './watch-pages';

/** What a grant of the `browser` toolset says (`options.browser`). */
export interface BrowserToolOptions {
  /** Whose browser: the person's own, or an agent's. */
  readonly profile: ProfileId;
  readonly mode: PolicyMode;
  /** Folders files may be uploaded from; empty turns `upload` off. */
  readonly uploadRoots: readonly string[];
  /** Offers `evaluate` (runs a script in the page). */
  readonly evaluate: boolean;
  /**
   * An agent's spending rule (`spending.ts`): `ask` offers request_purchase and lets one
   * final action through per Allow; `never` refuses both; `without` lets the final action
   * through with no card (given only to an agent whose level asks nothing). `null` (the
   * person's browser in a coding thread): purchases ask like any other consequence.
   */
  readonly spending: Spending | null;
  /**
   * The agent's level asks nothing (`levels.ts`): with `free`, not even acting as the person
   * on a signed-in site asks. Never set for the person's own browser in a coding thread.
   */
  readonly asksNothing: boolean;
  /**
   * The `panel` toolset of a Code thread: only that thread's side panel, which the person
   * already opened, is seen and acted on; nothing is opened. The coding tool's own access mode
   * asks before an act, so the app shows no card of its own. `null` for the `browser` toolset.
   */
  readonly thread: string | null;
}

export function parseBrowserOptions(raw: unknown): BrowserToolOptions {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('The browser toolset needs options: { profile }');
  }
  const o = raw as Record<string, unknown>;
  const profile = parseProfile(o.profile);
  if (profile === null) throw new Error('browser.profile must be "person" or "agent:<id>"');
  const mode = o.mode ?? 'guided';
  if (typeof mode !== 'string' || !(POLICY_MODES as readonly string[]).includes(mode)) {
    throw new Error(`browser.mode must be one of ${POLICY_MODES.join(', ')}`);
  }
  const roots = o.uploadRoots ?? [];
  if (
    !Array.isArray(roots) ||
    roots.some((root) => typeof root !== 'string' || !path.isAbsolute(root))
  ) {
    throw new Error('browser.uploadRoots must be absolute folder paths');
  }
  const evaluate = o.evaluate ?? false;
  if (typeof evaluate !== 'boolean') throw new Error('browser.evaluate must be a boolean');
  const spending = o.spending ?? null;
  if (spending !== null && spending !== 'ask' && spending !== 'never' && spending !== 'without') {
    throw new Error('browser.spending must be "ask", "never" or "without"');
  }
  const asksNothing = mode === 'free' && o.asksNothing === true;
  return {
    profile,
    mode: mode as PolicyMode,
    uploadRoots: roots as string[],
    evaluate,
    spending,
    asksNothing,
    thread: null,
  };
}

/** The `panel` toolset's options (`options.panel`): the Code thread whose side panel it sees. */
export function parsePanelOptions(raw: unknown): BrowserToolOptions {
  const thread =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).thread : null;
  if (typeof thread !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(thread)) {
    throw new Error('The panel toolset needs options: { thread }');
  }
  return {
    profile: 'person',
    mode: 'guided',
    uploadRoots: [],
    evaluate: false,
    spending: null,
    asksNothing: false,
    thread,
  };
}

/**
 * The `panel` toolset's tools that only look: the session lets them through ahead of time,
 * by the coding tool's own per-tool means (`ToolServerRef.allowAhead`). Every other tool of
 * the toolset acts on the person's page and follows the thread's access mode.
 */
export const PANEL_LOOKS = [
  'tabs',
  'read',
  'text',
  'find',
  'wait',
  'screenshot',
  'console',
] as const;

/** A `panel` grant: its options name the Code thread whose side panel it sees. */
function inPanel(options: BrowserToolOptions): options is BrowserToolOptions & { thread: string } {
  return typeof options.thread === 'string';
}

type Strings = Translation<(typeof browserStrings)['en']>;
type Context = ToolCallContext<BrowserToolOptions>;
type Input = Readonly<Record<string, unknown>>;

interface GrantState {
  tabId: string | null;
  /** Sites the person approved during this grant. */
  readonly approved: Set<string>;
}

export interface BrowserToolsOptions {
  readonly core: BrowserCore;
  readonly sites: SiteRules;
  readonly log: Logger;
  readonly strings: () => Strings;
  /** Whether a page is on a site the person signed in to in this browser (`SignedInTest`). */
  readonly signedIn?: (profile: ProfileId, url: string) => boolean;
  /** A profile's site rules changed here (a card's "Always allow"). */
  readonly rulesChanged?: (profile: ProfileId) => void;
  /** What a Code thread's side panel holds to look at (`BrowserService.setPanelPages`). */
  readonly panelPages?: (threadId: string) => readonly PanelPage[];
  /** How a Device tab is looked at and acted on (`BrowserService.setPanelDevices`). */
  readonly panelDevices?: () => PanelDevices | null;
}

export { NO_CREDENTIALS };

/** Fields whose value is a credential: never typed by a tool. */
const CREDENTIAL_FIELDS = new Set(['current-password', 'new-password', 'one-time-code']);

/** How long an action waits for the person to hand a page back. */
const HOLD_WAIT_MS = 20_000;
/** Bytes of outline or text per page of a result. */
const PAGE_BUDGET = 16_000;
const WAIT_MAX_MS = 55_000;
const LOAD_WAIT_MS = 15_000;
/** How long a look waits for a page of the side panel that is still loading. */
const LOOK_LOAD_MS = 10_000;
/** Lines of a console reading, at most: the earliest are what broke first. */
const CONSOLE_LINES = 40;
const BLOCKED = -20;

/** Said when a Code thread's side panel holds no page: nothing is opened on its behalf. */
const NO_PANEL_PAGE =
  'No page is open in the side panel of this thread. The person opens one there (its browser tab); nothing opens one for you.';

/** The same, when the panel holds a Device tab: it is named, since no page stands for it. */
const NO_PANEL_PAGE_DEVICE =
  'No page is open in the side panel of this thread; its Device tab is looked at with tabId device.';

/** Said by a Device tab whose web build shows no app (its state is said when it is known). */
const NO_DEVICE_APP = 'The Device tab shows no app yet. Nothing is started for you.';

/** An Android device has no console to read here. */
const DEVICE_CONSOLE =
  'An Android device has no console here: the app\u2019s messages go to the terminal of its dev server. read gives its screen.';

const HELD =
  'The person is using this page right now. Try again in a moment, or call ask_person if you need them to hand it over.';

// ---- functions run on an element, in the pilot's isolated world

const CONTROL_FACTS = String.raw`function (enter) {
  const el = this.nodeType === 1 ? this : this.parentElement;
  if (!el) return { name: '', submits: false, fields: [] };
  const text = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const kind = (el.getAttribute('type') || '').toLowerCase();
  // A field's own value is never its name: it may be what was typed into it.
  const value = el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(kind) ? el.value : '';
  const label = el.labels && el.labels[0] ? el.labels[0].innerText : '';
  const name = text(el.getAttribute('aria-label') || label || el.innerText || value || el.title || el.getAttribute('alt')).slice(0, 200);
  let form = null;
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (enter) {
    if (el.tagName === 'INPUT' && el.form && !['button', 'checkbox', 'radio', 'file', 'reset'].includes(type)) form = el.form;
  } else {
    const button = el.closest('button, input[type=submit], input[type=image]');
    if (button && button.form) {
      const kind = (button.getAttribute('type') || 'submit').toLowerCase();
      if (kind === 'submit' || kind === 'image') form = button.form;
    }
  }
  const fields = form
    ? Array.from(form.elements).slice(0, 100).map((f) =>
        [f.getAttribute('autocomplete'), f.getAttribute('type'), f.getAttribute('name'), f.id,
          f.getAttribute('placeholder'), f.getAttribute('aria-label')]
          .filter(Boolean).join(' ').toLowerCase())
    : [];
  // The page's own marks on the control (and the closest marked ancestor) and on its form.
  const own = (node) => node
    ? [node.id, node.getAttribute('name'), node.getAttribute('class'), node.getAttribute('formaction'),
        node.getAttribute('action'), node.getAttribute('href'),
        ...Array.from(node.attributes).filter((a) => a.name.startsWith('data-')).map((a) => a.value)]
        .filter(Boolean).join(' ')
    : '';
  const control = el.closest('button, a, [role=button], input[type=submit], input[type=image]') || el;
  const owner = form || (control.form ? control.form : null);
  const marks = [own(control), own(owner)].join(' ').toLowerCase().slice(0, 2000);
  return { name, submits: form !== null, fields, marks };
}`;

const ELEMENT_KIND = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement;
  if (!el) return { tag: '', type: '', editable: false, draggable: false, secret: false, autocomplete: '', hints: '' };
  const type = (el.getAttribute('type') || '').toLowerCase();
  const label = el.labels && el.labels[0] ? el.labels[0].innerText : '';
  return {
    tag: el.tagName,
    type,
    editable: el.isContentEditable === true,
    draggable: el.closest('[draggable=true]') !== null,
    secret: type === 'password',
    autocomplete: (el.getAttribute('autocomplete') || '').toLowerCase(),
    // What says what the field is for: a payment-card field is refused like a password.
    hints: [el.getAttribute('autocomplete'), el.getAttribute('name'), el.id, el.getAttribute('placeholder'),
      el.getAttribute('aria-label'), label].filter(Boolean).join(' ').toLowerCase().slice(0, 500),
  };
}`;

const SELECT_ALL = `function () {
  if (typeof this.select === 'function' && 'value' in this) {
    this.focus();
    this.select();
    return String(this.value || '') !== '';
  }
  if (this.isContentEditable) {
    this.focus();
    const range = document.createRange();
    range.selectNodeContents(this);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return (this.textContent || '') !== '';
  }
  return false;
}`;

const SELECT_OPTIONS = String.raw`function (wanted) {
  if (this.tagName !== 'SELECT') return { error: 'notSelect' };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const options = Array.from(this.options);
  const picked = [];
  const missing = [];
  for (const want of wanted) {
    const n = norm(want);
    const match = options.find((o) => norm(o.label) === n || norm(o.value) === n) ||
      options.find((o) => norm(o.label).includes(n));
    if (match) picked.push(match); else missing.push(want);
  }
  if (missing.length > 0) return { error: 'missing', missing, options: options.slice(0, 60).map((o) => o.label) };
  if (picked.length > 1 && !this.multiple) return { error: 'single' };
  if (picked.some((o) => o.disabled)) return { error: 'disabled' };
  for (const o of options) o.selected = picked.includes(o);
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { selected: picked.map((o) => o.label) };
}`;

const TEXT_OF = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement;
  return el ? (el.innerText || el.textContent || '') : '';
}`;

const PAGE_TEXT = `document.body ? document.body.innerText : ''`;

/** Whether the page shows a password field (its value is never read). */
const PASSWORD_SHOWN = `Array.from(document.querySelectorAll('input[type=password]')).some((el) => el.getClientRects().length > 0)`;

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
]);

/**
 * The `browser` toolset: what a coding tool or an agent does with a page.
 * Every call goes through the policy gate, waits while the person holds the
 * page, and lights the agent indicator on the tab.
 */
export class BrowserTools {
  readonly #o: BrowserToolsOptions;
  readonly #pilots = new Map<string, Pilot>();
  readonly #grants = new Map<string, GrantState>();
  readonly #queues = new Map<string, Promise<unknown>>();
  /**
   * Sites the person allowed for a conversation (`Allow`, not `Always`), by
   * profile and conversation: kept while the app runs, whatever happens to
   * the tool's session (a restart, an idle close), until the person stops
   * that agent. "Always allow" is a site rule, kept for good.
   */
  readonly #allowed = new Map<string, Set<string>>();
  /** Allowed purchases waiting for their one final action, by conversation. */
  readonly #spends = new Map<string, SpendPass>();
  /** Counts the asks of a site that asks every send: each one its own. */
  #eachTime = 0;

  constructor(options: BrowserToolsOptions) {
    this.#o = options;
    options.core.onTab((tab, tabId) => {
      if (tab !== null) return;
      this.#pilots.get(tabId)?.dispose();
      this.#pilots.delete(tabId);
      for (const state of this.#grants.values()) if (state.tabId === tabId) state.tabId = null;
    });
  }

  definition(): ToolsetDefinition<BrowserToolOptions> {
    return {
      id: 'browser',
      instructions: [
        'A web browser inside the app. Call read to see the page as an outline: each element you can use has a reference such as [e7].',
        'Act with click, type, press, select, scroll, hover and drag using those references; after a page changes, read again (old references stop working).',
        'Use find to locate one element by description and text for the readable text of a page. Results come in pages: ask for the next page when told there is more.',
        'Some actions ask the person first; a "no" is final for that action. When a page needs the person (a sign-in, a captcha, a choice only they can make), call ask_person.',
        'A sign-in is always theirs: never type a password or a code, never try credentials. Call ask_person with signIn true; they sign in on that page themselves, and you go on once they hand it back.',
      ].join(' '),
      parseOptions: parseBrowserOptions,
      onRevoke: (grant) => this.#grants.delete(grant.id),
      tools: this.#tools(),
    };
  }

  /**
   * The `panel` toolset: what a Code thread's agent does with the pages of that thread's side
   * panel. Looking (listing, reading, a picture, the console) is let through ahead of time;
   * acting (going elsewhere, pressing, typing) is the coding tool's to ask about, by its own
   * access mode. No fixed instructions: each tool's description says what it is for.
   */
  panelDefinition(): ToolsetDefinition<BrowserToolOptions> {
    return {
      id: 'panel',
      parseOptions: parsePanelOptions,
      allowAhead: PANEL_LOOKS,
      onRevoke: (grant) => this.#grants.delete(grant.id),
      tools: this.#panelTools(),
    };
  }

  /**
   * A side panel call about to be asked about that acts on nothing (`RequestScreen`): on the
   * thread's Device tab, named by its tab id, a tool a phone has no use for (a hover, a drag, a
   * press with another button or keys held), which answers its line at once; or an Android
   * press by reference that would land on something else, refused before it is made. `null`
   * for anything else: it is asked about as usual.
   */
  async screenPanel(threadId: string, name: string, input: string | null): Promise<string | null> {
    const tool = panelToolOf(name);
    if (tool === null || !['click', 'type', 'hover', 'drag'].includes(tool)) return null;
    let fields: Input;
    try {
      const parsed: unknown = JSON.parse(input ?? '{}');
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
      fields = parsed as Input;
    } catch {
      return null;
    }
    let target: { id: string; device: PanelDevice; thread: string } | null;
    try {
      target = this.#deviceTarget(str(fields.tabId), parsePanelOptions({ thread: threadId }));
    } catch {
      return null;
    }
    if (target === null) return null;
    const phone = phoneLine(tool, fields);
    if (phone !== null) return phone;
    const ref = str(fields.ref);
    const devices = this.#o.panelDevices?.() ?? null;
    if (target.device.source !== 'android' || ref === null || devices?.screenPress === undefined) {
      return null;
    }
    return devices.screenPress(target.thread, target.id, target.device, ref);
  }

  /** The pilot of a tab, created on first use. */
  pilot(tabId: string): Pilot {
    let pilot = this.#pilots.get(tabId);
    if (pilot === undefined) {
      pilot = new Pilot(this.#o.core, tabId, this.#o.log.child('pilot'));
      this.#pilots.set(tabId, pilot);
    }
    return pilot;
  }

  // -------------------------------------------------------------- tools

  #tools(): ToolDefinition<BrowserToolOptions>[] {
    const tabIdProp = {
      type: 'string',
      description: 'A tab id from tabs. Default: the current tab.',
      maxLength: 64,
    } as const;
    const refProp = (what: string) =>
      ({
        type: 'string',
        description: `${what}: a reference from read or find, like e7.`,
        maxLength: 16,
      }) as const;
    return [
      {
        name: 'tabs',
        description:
          'Lists the open tabs, opens a new one, switches the current tab, or closes a tab you opened.',
        inputSchema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'new', 'switch', 'close'],
              description: 'Default list.',
            },
            tabId: tabIdProp,
            url: { type: 'string', description: 'For new: the address to open.', maxLength: 4096 },
          },
          additionalProperties: false,
        },
        run: (input, context) => this.#tabsTool(input, context),
      },
      {
        name: 'navigate',
        description:
          'Opens an address in the current tab (a new tab when none is open), or goes back, forward, or reloads. Waits for the page to load.',
        inputSchema: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'http or https address; host:port means http.',
              maxLength: 4096,
            },
            action: { type: 'string', enum: ['back', 'forward', 'reload'] },
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        annotations: { openWorldHint: true },
        run: (input, context) => this.#navigate(input, context),
      },
      {
        name: 'read',
        description:
          'The page as a compact outline of what a person sees: roles, names, values and references like [e7]. By default only what is in view; scope "page" reads it all. Filter "interactive" lists only what can be used.',
        inputSchema: {
          type: 'object',
          properties: {
            filter: { type: 'string', enum: ['all', 'interactive'], description: 'Default all.' },
            scope: { type: 'string', enum: ['viewport', 'page'], description: 'Default viewport.' },
            within: refProp('Only inside this element'),
            page: {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              description: 'Result page, from 1.',
            },
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#read(input, context),
      },
      {
        name: 'find',
        description:
          'Finds elements by a short description ("search box", "Save button") anywhere on the page.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', maxLength: 200 },
            limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Default 8.' },
            tabId: tabIdProp,
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#find(input, context),
      },
      {
        name: 'text',
        description: 'The readable text of the page or of one element, in pages.',
        inputSchema: {
          type: 'object',
          properties: {
            within: refProp('Only this element'),
            page: { type: 'integer', minimum: 1, maximum: 200 },
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#text(input, context),
      },
      {
        name: 'click',
        description: 'Clicks an element the way a person would (scrolls it into view first).',
        inputSchema: {
          type: 'object',
          properties: {
            ref: refProp('The element'),
            button: { type: 'string', enum: ['left', 'right', 'middle'] },
            double: { type: 'boolean', description: 'Double click.' },
            modifiers: {
              type: 'array',
              items: { type: 'string', enum: ['Control', 'Shift', 'Alt', 'Meta'] },
              maxItems: 4,
            },
            tabId: tabIdProp,
          },
          required: ['ref'],
          additionalProperties: false,
        },
        run: (input, context) => this.#click(input, context),
      },
      {
        name: 'hover',
        description: 'Moves the pointer over an element (menus, tooltips).',
        inputSchema: {
          type: 'object',
          properties: { ref: refProp('The element'), tabId: tabIdProp },
          required: ['ref'],
          additionalProperties: false,
        },
        run: (input, context) => this.#hover(input, context),
      },
      {
        name: 'type',
        description:
          'Types text into a field. Replaces what is there unless clear is false. submit presses Enter afterwards.',
        inputSchema: {
          type: 'object',
          properties: {
            ref: refProp('The field'),
            text: { type: 'string', maxLength: 20_000 },
            clear: { type: 'boolean', description: 'Default true.' },
            submit: { type: 'boolean' },
            tabId: tabIdProp,
          },
          required: ['ref', 'text'],
          additionalProperties: false,
        },
        run: (input, context) => this.#type(input, context),
      },
      {
        name: 'press',
        description:
          'Presses a key or a chord: Enter, Escape, Tab, ArrowDown, Control+A. With ref, focuses that element first.',
        inputSchema: {
          type: 'object',
          properties: {
            key: { type: 'string', maxLength: 40 },
            ref: refProp('Element to focus first'),
            tabId: tabIdProp,
          },
          required: ['key'],
          additionalProperties: false,
        },
        run: (input, context) => this.#press(input, context),
      },
      {
        name: 'select',
        description:
          'Chooses options in a list box (select element) by their visible text or value.',
        inputSchema: {
          type: 'object',
          properties: {
            ref: refProp('The list box'),
            values: { type: 'array', items: { type: 'string', maxLength: 500 }, maxItems: 50 },
            tabId: tabIdProp,
          },
          required: ['ref', 'values'],
          additionalProperties: false,
        },
        run: (input, context) => this.#select(input, context),
      },
      {
        name: 'scroll',
        description:
          'Scrolls the page, or inside an element when ref is given with a direction. With only ref, scrolls that element into view.',
        inputSchema: {
          type: 'object',
          properties: {
            direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
            amount: {
              type: 'integer',
              minimum: 1,
              maximum: 20_000,
              description: 'Pixels. Default most of a screen.',
            },
            ref: refProp('The element'),
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        run: (input, context) => this.#scroll(input, context),
      },
      {
        name: 'drag',
        description: 'Drags one element onto another.',
        inputSchema: {
          type: 'object',
          properties: {
            from: refProp('What to drag'),
            to: refProp('Where to drop it'),
            tabId: tabIdProp,
          },
          required: ['from', 'to'],
          additionalProperties: false,
        },
        run: (input, context) => this.#drag(input, context),
      },
      {
        name: 'wait',
        description:
          'Waits until a text appears (or, with gone, disappears) on the page, or for a number of milliseconds. Gives up after timeout.',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', maxLength: 500 },
            gone: { type: 'boolean' },
            ms: { type: 'integer', minimum: 1, maximum: WAIT_MAX_MS },
            timeout: {
              type: 'integer',
              minimum: 100,
              maximum: WAIT_MAX_MS,
              description: 'Default 10000.',
            },
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#wait(input, context),
      },
      {
        name: 'screenshot',
        description: 'A picture of what is in view, of one element, or of the whole page.',
        inputSchema: {
          type: 'object',
          properties: {
            ref: refProp('Only this element'),
            full: { type: 'boolean', description: 'The whole page, up to 4000 pixels tall.' },
            tabId: tabIdProp,
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#screenshot(input, context),
      },
      {
        name: 'upload',
        description:
          'Puts files into a file field. Only files inside the folders this session may upload from.',
        inputSchema: {
          type: 'object',
          properties: {
            ref: refProp('The file field'),
            paths: { type: 'array', items: { type: 'string', maxLength: 1024 }, maxItems: 10 },
            tabId: tabIdProp,
          },
          required: ['ref', 'paths'],
          additionalProperties: false,
        },
        available: (options) => options.uploadRoots.length > 0,
        run: (input, context) => this.#upload(input, context),
      },
      {
        name: 'evaluate',
        description:
          'Runs a JavaScript expression in the page and returns its value as JSON (awaits promises).',
        inputSchema: {
          type: 'object',
          properties: { expression: { type: 'string', maxLength: 20_000 }, tabId: tabIdProp },
          required: ['expression'],
          additionalProperties: false,
        },
        available: (options) => options.evaluate,
        run: (input, context) => this.#evaluate(input, context),
      },
      {
        name: 'ask_person',
        description:
          'Asks the person to take over the page (to sign in, solve a check, or decide something) and waits until they hand it back. Returns their note.',
        inputSchema: {
          type: 'object',
          properties: {
            reason: {
              type: 'string',
              maxLength: 300,
              description: 'One sentence the person sees.',
            },
            signIn: {
              type: 'boolean',
              description: 'The page wants a sign-in: the person signs in themselves.',
            },
            tabId: tabIdProp,
          },
          required: ['reason'],
          additionalProperties: false,
        },
        run: (input, context) => this.#askPerson(input, context),
      },
      {
        name: 'request_purchase',
        description:
          'Asks the person before the one action that places an order, pays, transfers or bets on the current page. Give what is bought, from whom and the total with its currency, exactly as the page shows them. Once they allow it, make that one final click within two minutes; a second purchase needs a second request.',
        inputSchema: {
          type: 'object',
          properties: {
            item: { type: 'string', maxLength: 200, description: 'What is bought or paid for.' },
            seller: {
              type: 'string',
              maxLength: 120,
              description: 'Who is paid: the shop or person.',
            },
            total: {
              type: 'string',
              maxLength: 60,
              description: 'The total with its currency, as the page shows it (42.50 EUR).',
            },
            tabId: tabIdProp,
          },
          required: ['item', 'seller', 'total'],
          additionalProperties: false,
        },
        available: (options) => options.spending !== null,
        run: (input, context) => this.#requestPurchase(input, context),
      },
    ];
  }

  /**
   * The side panel's tools: the browser's own ways to read and act, on the thread's pages
   * only. A tab id names one of the panel's tabs, so another kind of tab (the Device tab) can
   * join the list, and a picture of it, under the same names.
   */
  #panelTools(): ToolDefinition<BrowserToolOptions>[] {
    const tabId = {
      type: 'string',
      description:
        'A tab id from tabs (device: the Device tab). Default: the page the side panel shows.',
      maxLength: 64,
    } as const;
    const looks = new Set<string>(PANEL_LOOKS);
    const own = new Map(this.#tools().map((tool) => [tool.name, tool]));
    const reused = (name: string): ToolDefinition<BrowserToolOptions> => {
      const tool = own.get(name);
      if (tool === undefined) throw new Error(`No browser tool ${name}`);
      const properties = { ...tool.inputSchema.properties };
      if ('tabId' in properties) properties.tabId = tabId;
      return {
        ...tool,
        inputSchema: { ...tool.inputSchema, properties },
        // Looking is read only; acting is the access mode's to ask about.
        annotations: looks.has(name) ? { readOnlyHint: true } : tool.annotations,
      };
    };
    // The Device tab answers under the same names: a page's tools reach its web build, its own
    // ways an Android device (`#onDevice`).
    const reaches = (
      tool: ToolDefinition<BrowserToolOptions>,
    ): ToolDefinition<BrowserToolOptions> => ({
      ...tool,
      run: async (input, context) =>
        (await this.#onDevice(tool.name, input, context)) ?? tool.run(input, context),
    });
    const point = (axis: string) =>
      ({
        type: 'integer',
        minimum: 0,
        maximum: 20_000,
        description: `On a device: ${axis} of a point of its picture, instead of ref.`,
      }) as const;
    const click = reused('click');
    const type = reused('type');
    const tools: ToolDefinition<BrowserToolOptions>[] = [
      {
        name: 'tabs',
        description:
          'Lists the tabs of this thread’s side panel that can be looked at: the person’s pages and its Device tab, beside the chat.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        run: async (_input, context) => this.#panelList(context),
      },
      reused('read'),
      reused('text'),
      reused('find'),
      reused('wait'),
      {
        name: 'screenshot',
        description:
          'A picture of a side panel page or of the device’s screen: what is in view, one element, or another screenful.',
        inputSchema: {
          type: 'object',
          properties: {
            ref: {
              type: 'string',
              description: 'Only this element: a reference from read or find, like e7.',
              maxLength: 16,
            },
            part: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
              description: 'A screenful of the page from its top: 1 is the first, 2 the one below.',
            },
            tabId,
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#screenshot(input, context),
      },
      {
        name: 'console',
        description:
          'The errors and warnings in a side panel page’s console, and the requests that failed, since it loaded.',
        inputSchema: { type: 'object', properties: { tabId }, additionalProperties: false },
        annotations: { readOnlyHint: true },
        run: (input, context) => this.#console(input, context),
      },
      {
        ...reused('navigate'),
        description:
          'Opens an address in a side panel page, or goes back, forward, or reloads. Waits for the page to load.',
      },
      {
        ...click,
        inputSchema: {
          ...click.inputSchema,
          properties: { ...click.inputSchema.properties, x: point('x'), y: point('y') },
          required: [],
        },
      },
      reused('hover'),
      { ...type, inputSchema: { ...type.inputSchema, required: ['text'] } },
      reused('press'),
      reused('select'),
      reused('scroll'),
      reused('drag'),
      {
        name: 'rotate',
        description: 'Turns the side panel’s device between upright and on its side.',
        inputSchema: { type: 'object', properties: { tabId }, additionalProperties: false },
        run: async () => {
          throw new ToolError('Only the Device tab turns: give tabId device.');
        },
      },
    ];
    return tools.map((tool) => (tool.name === 'tabs' ? tool : reaches(tool)));
  }

  /**
   * A call that names the Device tab (`tabId` device): its state in one line when it cannot be
   * looked at; its web build's page goes on to the page's own tool (`null`); an Android device
   * is read, pictured and acted on by the device domain. `null` for a call on a page.
   */
  async #onDevice(
    name: string,
    input: Input,
    context: Context,
  ): Promise<ToolResult | string | null> {
    const target = this.#deviceTarget(str(input.tabId), context.options);
    if (target === null) {
      // A page is acted on by reference; a point is a device's.
      if ((name === 'click' || name === 'type') && str(input.ref) === null) {
        throw new ToolError('Name the element: a reference from read or find.');
      }
      return null;
    }
    const { id, device, thread } = target;
    const phone = phoneLine(name, input);
    if (phone !== null) return phone;
    const devices = this.#o.panelDevices?.() ?? null;
    if (devices === null) throw new ToolError('The Device tab cannot be looked at here.');
    const agent = context.grant.sessionKey;
    const act = (what: DeviceAct) => devices.act(thread, id, device, what, agent);
    if (device.source === 'web') {
      const live = this.#panelEntries(context.options).some(({ page }) => page.tabId === id);
      if (!live) return (await devices.now(device)).state ?? NO_DEVICE_APP;
      if (name === 'rotate') return act({ kind: 'rotate' });
      if (name === 'click' && str(input.ref) === null) {
        throw new ToolError('The web build is pressed by reference: read gives them.');
      }
      return null;
    }
    const now = await devices.now(device);
    if (now.state !== null) return now.state;
    switch (name) {
      case 'read':
      case 'text':
        return devices.read(thread, id, device, null, agent);
      case 'find':
        return devices.read(thread, id, device, str(input.query), agent);
      case 'screenshot': {
        const picture = await devices.picture(thread, id, device, agent);
        return {
          content: [
            { type: 'text', text: picture.text },
            { type: 'image', data: picture.png, mimeType: 'image/png' },
          ],
          target: 'the device',
        };
      }
      case 'wait':
        return this.#waitDevice(input, context, () =>
          devices.read(thread, id, device, null, agent),
        );
      case 'console':
        return DEVICE_CONSOLE;
      case 'click':
        return act({ kind: 'press', ref: str(input.ref), x: num(input.x), y: num(input.y) });
      case 'type': {
        const text = typeof input.text === 'string' ? input.text : '';
        const typed = await act({ kind: 'type', text, ref: str(input.ref) });
        return input.submit === true
          ? `${typed} ${await act({ kind: 'key', key: 'Enter' })}`
          : typed;
      }
      case 'press':
        return act({ kind: 'key', key: str(input.key) ?? '' });
      case 'navigate':
        if (input.action === 'back') return act({ kind: 'key', key: 'GoBack' });
        return 'An Android device opens no address from here: press, type, keys (Back, Home), scroll and rotate act on it.';
      case 'scroll': {
        const direction = str(input.direction);
        return act({
          kind: 'scroll',
          direction:
            direction === 'up' || direction === 'left' || direction === 'right'
              ? direction
              : 'down',
        });
      }
      case 'rotate':
        return act({ kind: 'rotate' });
      default:
        return 'Not on an Android device: read, screenshot, click, type, press, scroll and rotate are.';
    }
  }

  /** Waits on an Android screen: a text to show (or go), or a number of milliseconds. */
  async #waitDevice(input: Input, context: Context, read: () => Promise<string>): Promise<string> {
    const ms = num(input.ms);
    if (ms !== null) {
      await delay(Math.min(ms, WAIT_MAX_MS), context.signal);
      return read();
    }
    const text = str(input.text);
    if (text === null) throw new ToolError('Give text to wait for, or ms.');
    const gone = input.gone === true;
    const until = Date.now() + Math.min(num(input.timeout) ?? 10_000, WAIT_MAX_MS);
    for (;;) {
      const words = await read();
      if (words.includes(text) !== gone) return words;
      if (Date.now() >= until) {
        throw new ToolError(`"${clean(text, 80)}" did not ${gone ? 'go' : 'show'} in time.`);
      }
      await delay(1000, context.signal);
    }
  }

  /** The Device tab a call names, in this thread's side panel; `null` for a page. */
  #deviceTarget(
    tabId: string | null,
    options: BrowserToolOptions,
  ): { id: string; device: PanelDevice; thread: string } | null {
    if (tabId === null || !inPanel(options)) return null;
    const page = (this.#o.panelPages?.(options.thread) ?? []).find(
      (entry) => entry.kind === 'device' && entry.tabId === tabId,
    );
    if (page?.device === undefined) {
      if (/^device(-\d+)?$/.test(tabId)) {
        throw new ToolError(
          `There is no ${tabId} in the side panel of this thread. Call tabs to list them.`,
        );
      }
      return null;
    }
    return { id: page.tabId, device: page.device, thread: options.thread };
  }

  /** The person allows one purchase: one final action on that page, for a short time. */
  async #requestPurchase(input: Input, context: Context): Promise<string> {
    const spending = context.options.spending;
    if (spending !== 'ask' && spending !== 'without') {
      throw new ToolError(SPENDING_OFF, { denied: true });
    }
    const item = clean(str(input.item) ?? '', 200);
    const seller = clean(str(input.seller) ?? '', 120);
    const total = clean(str(input.total) ?? '', 60);
    if (item === '' || seller === '' || total === '') {
      throw new ToolError('Give the item, the seller and the total as the page shows them.');
    }
    const tab = this.#tabFor(context, str(input.tabId));
    const current = this.#o.core.engineTab(tab.id) ?? tab;
    const origin = webOrigin(current.url);
    if (origin === null) throw new ToolError('Open the page that places the order first.');
    const page = clean(current.url, 300);
    if (spending === 'without') {
      // The person let it buy without asking: no card, the one final action goes through.
      this.#spends.set(conversationKey(context), {
        tabId: current.id,
        origin,
        until: Date.now() + SPEND_MS,
      });
      return `Spending without asking is on: pay ${total} to ${seller} with the one final action on ${page} now.`;
    }
    const ask = context.requestApproval;
    if (ask === null) {
      throw new ToolError(
        'This needs the person’s approval, and there is no way to ask them here.',
        {
          denied: true,
        },
      );
    }
    await ask(
      {
        title: this.#o.strings().spendTitle(total, seller),
        detail: null,
        input: { item, seller, total, page },
        origin,
        key: `spend ${origin} ${item} ${total}`,
        site: null,
        kind: 'spend',
      },
      context.signal,
    );
    this.#spends.set(conversationKey(context), {
      tabId: current.id,
      origin,
      until: Date.now() + SPEND_MS,
    });
    return `${PURCHASE_ALLOWED} ${total} to ${seller}. Make the one final action that places it on ${page} now; it is allowed once, within two minutes.`;
  }

  // ---------------------------------------------------------- handlers

  async #tabsTool(input: Input, context: Context): Promise<ToolResult | string> {
    const { core } = this.#o;
    const state = this.#state(context);
    const profile = context.options.profile;
    const action = str(input.action) ?? 'list';
    if (action === 'new') {
      const url = input.url === undefined ? null : this.#address(str(input.url) ?? '');
      if (url !== null) await this.#gateNavigation(url, context);
      const tab = await core.open(profile, url, 'agent');
      state.tabId = tab.id;
      const loaded = url === null ? tab : await this.#waitLoad(tab.id, context.signal);
      return result(`Opened tab ${tab.id}.${pageLine(loaded)}`, loaded);
    }
    if (action === 'switch' || action === 'close') {
      const tabId = str(input.tabId);
      if (tabId === null) throw new ToolError(`${action} needs a tabId.`);
      const tab = this.#ownTab(tabId, context.options);
      if (action === 'switch') {
        state.tabId = tab.id;
        // Previews of this browser follow the agent to the tab it switched to.
        await core.call('drive', { tabId: tab.id, active: true });
        core.agentActing(tab.id, agentOf(context), 'Switching tabs');
        core.agentDone(tab.id);
        return result(`Tab ${tab.id} is now the current tab.${pageLine(tab)}`, tab);
      }
      if (tab.openedBy === 'person') {
        throw new ToolError(
          'That tab is one the person opened; only tabs opened by agents or pages can be closed.',
        );
      }
      await core.call('close', { tabId: tab.id });
      if (state.tabId === tab.id) state.tabId = null;
      return result(`Closed tab ${tab.id}.`, tab);
    }
    const tabs = this.#agentTabs(context.options);
    if (tabs.length === 0) return 'No tabs are open. Call navigate with a url to open one.';
    const current = state.tabId ?? this.#fallbackTab(context.options)?.id ?? null;
    const lines = tabs
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((tab) => {
        const marks = [
          tab.id === current ? 'current' : null,
          tab.loading ? 'loading' : null,
          core.held(tab.id) ? 'the person is using it' : null,
          tab.asleep ? 'asleep' : null,
          tab.crashed ? 'crashed' : null,
        ].filter((mark): mark is string => mark !== null);
        const title = clean(tab.title, 80) || '(untitled)';
        return `- ${tab.id} "${title}" ${tab.url}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}`;
      });
    return lines.join('\n');
  }

  /** The side panel's tabs that can be looked at, the one it shows first. */
  async #panelList(context: Context): Promise<string> {
    const entries = this.#panelEntries(context.options).filter(({ page }) => page.kind === 'page');
    const devices = await this.#deviceLines(context.options);
    if (entries.length === 0 && devices.length === 0) return NO_PANEL_PAGE;
    const pages = entries.map(({ page, tab }) => {
      const marks = [
        page.shown ? 'shown' : null,
        tab.loading ? 'loading' : null,
        tab.crashed ? 'crashed' : null,
        tab.error === null ? null : 'did not load',
      ].filter((mark): mark is string => mark !== null);
      const title = clean(tab.title, 80) || '(untitled)';
      return `- ${tab.id} page "${title}" ${tab.url}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}`;
    });
    return [...pages, ...devices].join('\n');
  }

  /** The thread's Device tabs, one line each: what the device is, and whether it is live. */
  async #deviceLines(options: BrowserToolOptions): Promise<string[]> {
    if (!inPanel(options)) return [];
    const devices = this.#o.panelDevices?.() ?? null;
    const lines: string[] = [];
    for (const page of this.#o.panelPages?.(options.thread) ?? []) {
      if (page.kind !== 'device' || page.device === undefined) continue;
      const now =
        devices === null
          ? { what: 'device', state: 'It cannot be looked at here.' }
          : await devices.now(page.device);
      const live =
        page.device.source === 'android'
          ? now.state === null
          : this.#panelEntries(options).some((entry) => entry.page.tabId === page.tabId);
      const marks = [page.shown ? 'shown' : null, live ? 'live' : null].filter(
        (mark): mark is string => mark !== null,
      );
      const state = live ? '' : ` ${now.state ?? NO_DEVICE_APP}`;
      lines.push(
        `- ${page.tabId} device ${now.what}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}${state}`,
      );
    }
    return lines;
  }

  async #navigate(input: Input, context: Context): Promise<ToolResult> {
    const { core } = this.#o;
    const state = this.#state(context);
    const action = str(input.action);
    const rawUrl = str(input.url);
    if ((action === null) === (rawUrl === null)) {
      throw new ToolError('Give either url or action.');
    }
    const requested = str(input.tabId);
    if (rawUrl !== null) {
      const url = this.#address(rawUrl);
      await this.#gateNavigation(url, context);
      // Already open at that address (a page kept from before a quit, one another conversation
      // left there): that page is the one it goes on with, not a second copy of it.
      if (requested === null && state.tabId === null && !inPanel(context.options)) {
        const there = this.#openAt(url, context);
        if (there !== null) state.tabId = there.id;
      }
      const existing = requested ?? state.tabId;
      // A side panel's page is the person's to open: the tool goes to an address in one of them.
      if (existing === null && !inPanel(context.options)) {
        const tab = await core.open(context.options.profile, url, 'agent');
        state.tabId = tab.id;
        core.agentActing(tab.id, agentOf(context), `Opening ${hostOf(url)}`);
        try {
          return this.#loaded(await this.#waitLoad(tab.id, context.signal));
        } finally {
          core.agentDone(tab.id);
        }
      }
      // A page asleep at this very address loads it as it wakes: it is not loaded twice.
      const sleeping = existing !== null && core.engineTab(existing)?.asleep === true;
      return this.#onTab(input, context, `Opening ${hostOf(url)}`, true, async (pilot, tab) => {
        pilot.show({
          kind: 'navigate',
          x: null,
          y: null,
          box: null,
          label: `Opening ${hostOf(url)}`,
        });
        if (!sleeping || samePage(tab.url) !== samePage(url)) {
          await core.call('navigate', { tabId: tab.id, url });
        }
        return this.#loaded(await this.#waitLoad(tab.id, context.signal, true));
      });
    }
    const go = action as 'back' | 'forward' | 'reload';
    return this.#onTab(
      input,
      context,
      go === 'reload' ? 'Reloading' : `Going ${go}`,
      true,
      async (_pilot, tab) => {
        if (go === 'back' && !tab.canGoBack)
          throw new ToolError('There is no earlier page in this tab.');
        if (go === 'forward' && !tab.canGoForward)
          throw new ToolError('There is no later page in this tab.');
        await core.call('go', { tabId: tab.id, action: go });
        return this.#loaded(await this.#waitLoad(tab.id, context.signal, true));
      },
    );
  }

  async #read(input: Input, context: Context): Promise<ToolResult> {
    return this.#onTab(input, context, 'Reading the page', false, async (pilot, tab) => {
      pilot.show({ kind: 'read', x: null, y: null, box: null, label: 'Reading the page' });
      const model = await pilot.model();
      const root = tab.profile === 'device' ? namePressables(model.root) : model.root;
      const filter = input.filter === 'interactive' ? 'interactive' : 'all';
      const scope = input.scope === 'page' ? 'page' : 'viewport';
      const within = str(input.within);
      const outline = renderOutline(root, model.viewport, {
        filter,
        scope,
        within,
        refOf: (key) => pilot.refOf(key),
        existingRef: (key) => pilot.existingRef(key),
      });
      if (outline.missing) {
        throw new ToolError(
          `There is no element ${within} on this page now. Read without within first.`,
        );
      }
      const v = model.viewport;
      const header = [
        `Page: "${clean(tab.title, 120) || '(untitled)'}" ${tab.url}`,
        scope === 'viewport'
          ? `In view: ${v.width}×${v.height} at scroll ${v.scrollX},${v.scrollY} of ${v.pageWidth}×${v.pageHeight}.${
              outline.above + outline.below > 0
                ? ` ${outline.above} more above, ${outline.below} more below (scroll, or read with scope "page").`
                : ''
            }`
          : `Whole page: ${v.pageWidth}×${v.pageHeight}.`,
      ];
      const notes = pilot.takeNotes();
      const body = outline.lines.length > 0 ? outline.lines : ['(nothing readable here)'];
      return result(paged([...header, ...notes, ''], body, num(input.page) ?? 1, 'read'), tab);
    });
  }

  async #find(input: Input, context: Context): Promise<ToolResult> {
    return this.#onTab(input, context, 'Looking for an element', false, async (pilot, tab) => {
      const model = await pilot.model();
      const query = str(input.query) ?? '';
      const root = tab.profile === 'device' ? namePressables(model.root) : model.root;
      const found = findNodes(root, query, num(input.limit) ?? 8);
      if (found.length === 0) {
        return result(
          `Nothing on the page matches "${clean(query, 80)}". Try other words, or read the page.`,
          tab,
        );
      }
      const v = model.viewport;
      const lines = found.map(({ node }) => {
        const box = node.box;
        const inView =
          box !== null &&
          box.y + box.height > 0 &&
          box.y < v.height &&
          box.x + box.width > 0 &&
          box.x < v.width;
        return `${describeNode(node, (key) => pilot.refOf(key))}${inView ? '' : ' (out of view)'}`;
      });
      return result(lines.join('\n'), tab);
    });
  }

  async #text(input: Input, context: Context): Promise<ToolResult> {
    return this.#onTab(input, context, 'Reading the text', false, async (pilot, tab) => {
      const within = str(input.within);
      const raw =
        within === null
          ? await pilot.evaluate<string>(PAGE_TEXT)
          : await pilot.call<string>(await pilot.target(within), TEXT_OF);
      const lines = tidyText(String(raw ?? ''));
      const header = [`Text of "${clean(tab.title, 120) || '(untitled)'}" ${tab.url}`, ''];
      return result(
        paged(header, lines.length > 0 ? lines : ['(no text)'], num(input.page) ?? 1, 'text'),
        tab,
      );
    });
  }

  async #click(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref) ?? '';
    return this.#onTab(input, context, 'Clicking', true, async (pilot, tab) => {
      const phone = tab.profile === 'device' ? phoneLine('click', input) : null;
      if (phone !== null) return phone;
      const target = await pilot.target(ref);
      const facts = await pilot.call<ControlFacts>(target, CONTROL_FACTS, [false]);
      await this.#gateAct(tab, facts, this.#o.strings().verbClick, context);
      const point = await pilot.point(target);
      await pilot.checkHit(target, point);
      const label = facts.name === '' ? 'Clicking' : `Clicking “${clean(facts.name, 40)}”`;
      this.#show(
        pilot,
        tab,
        { kind: 'click', x: point.x, y: point.y, box: point.box, label },
        context,
      );
      const before = this.#before(pilot, tab);
      const button = (str(input.button) ?? 'left') as 'left' | 'right' | 'middle';
      if (tab.profile === 'device') {
        // The phone's page is drawn shrunk, and a scripted finger lands on it as drawn.
        const shrink = this.#o.panelDevices?.()?.shrink(tab.id) ?? 1;
        await pilot.tap(point.x * shrink, point.y * shrink, input.double === true ? 2 : 1);
      } else {
        await pilot.click(
          point.x,
          point.y,
          button,
          input.double === true ? 2 : 1,
          modifierBits(input.modifiers),
        );
      }
      const settled = await pilot.settle(before, context.signal);
      return this.#acted(
        `Clicked ${ref}${facts.name === '' ? '' : ` “${clean(facts.name, 60)}”`}.`,
        settled,
        tab,
        context,
      );
    });
  }

  async #hover(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref) ?? '';
    return this.#onTab(input, context, 'Pointing', true, async (pilot, tab) => {
      if (tab.profile === 'device') return PHONE_HOVER;
      const target = await pilot.target(ref);
      const point = await pilot.point(target);
      this.#show(
        pilot,
        tab,
        { kind: 'move', x: point.x, y: point.y, box: point.box, label: 'Pointing' },
        context,
      );
      const before = this.#before(pilot, tab);
      await pilot.mouse('mouseMoved', point.x, point.y);
      return this.#acted(
        `The pointer is over ${ref}.`,
        await pilot.settle(before, context.signal),
        tab,
        context,
      );
    });
  }

  async #type(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref) ?? '';
    const text = typeof input.text === 'string' ? input.text : '';
    const submit = input.submit === true;
    return this.#onTab(input, context, 'Typing', true, async (pilot, tab) => {
      const target = await pilot.target(ref);
      const kind = await pilot.call<ElementKind>(target, ELEMENT_KIND);
      if (kind.tag === 'SELECT') throw new ToolError(`${ref} is a list box: use select.`);
      if (kind.tag === 'INPUT' && kind.type === 'file')
        throw new ToolError(`${ref} is a file field: use upload.`);
      const typable =
        kind.editable ||
        kind.tag === 'TEXTAREA' ||
        (kind.tag === 'INPUT' && TEXT_INPUT_TYPES.has(kind.type));
      if (!typable) throw new ToolError(`${ref} is not a field you can type into.`);
      if (credentialRefused(kind, context.options.profile, webOrigin(tab.url))) {
        throw new ToolError(NO_CREDENTIALS, { target: targetOf(tab) });
      }
      if (cardRefused(kind, context.options.profile, webOrigin(tab.url))) {
        throw new ToolError(NO_CARD_DETAILS, { target: targetOf(tab) });
      }
      if (submit) {
        const facts = await pilot.call<ControlFacts>(target, CONTROL_FACTS, [true]);
        // Enter sends what is written on a site that asks every send.
        const sends = asksEverySend(webOrigin(tab.url)) ? 'send' : null;
        await this.#gateAct(tab, facts, this.#o.strings().verbType, context, sends);
      }
      const point = await pilot.point(target);
      const label = kind.secret ? 'Typing (hidden)' : `Typing “${clean(text, 30)}”`;
      this.#show(
        pilot,
        tab,
        { kind: 'type', x: point.x, y: point.y, box: point.box, label },
        context,
      );
      await pilot.focus(target).catch(async () => {
        if (tab.profile !== 'device') return pilot.click(point.x, point.y, 'left', 1, 0);
        // A phone's field takes a finger, at the size the phone is drawn.
        const shrink = this.#o.panelDevices?.()?.shrink(tab.id) ?? 1;
        return pilot.tap(point.x * shrink, point.y * shrink, 1);
      });
      const hadText = input.clear === false ? false : await pilot.call<boolean>(target, SELECT_ALL);
      if (input.clear === false) {
        await pilot.call(
          target,
          'function () { if (typeof this.setSelectionRange === "function" && "value" in this) { try { this.setSelectionRange(this.value.length, this.value.length); } catch {} } }',
        );
      }
      if (text !== '') await pilot.insertText(text);
      else if (hadText) await pilot.press('Delete');
      const before = this.#before(pilot, tab);
      if (submit) await pilot.press('Enter');
      const settled = await pilot.settle(before, context.signal);
      const what = kind.secret
        ? `${[...text].length} hidden characters`
        : `${[...text].length} characters`;
      return this.#acted(
        `Typed ${what} into ${ref}${submit ? ' and pressed Enter' : ''}.`,
        settled,
        tab,
        context,
      );
    });
  }

  async #press(input: Input, context: Context): Promise<ToolResult> {
    const key = str(input.key) ?? '';
    const ref = str(input.ref);
    return this.#onTab(input, context, `Pressing ${key}`, true, async (pilot, tab) => {
      if (ref !== null) await pilot.focus(await pilot.target(ref));
      // Keys are not a way around the rule on typing: a credential field takes none from a tool.
      if (!/(^|\+)\s*(enter|return|tab|escape|esc)\s*$/i.test(key)) {
        const focused = await pilot
          .evaluate<ElementKind>(`(${ELEMENT_KIND}).call(document.activeElement || document.body)`)
          .catch(() => null);
        if (
          focused !== null &&
          credentialRefused(focused, context.options.profile, webOrigin(tab.url))
        ) {
          throw new ToolError(NO_CREDENTIALS, { target: targetOf(tab) });
        }
        if (focused !== null && cardRefused(focused, context.options.profile, webOrigin(tab.url))) {
          throw new ToolError(NO_CARD_DETAILS, { target: targetOf(tab) });
        }
      }
      if (/(^|\+)\s*(enter|return)\s*$/i.test(key)) {
        const facts = await pilot
          .evaluate<ControlFacts>(
            `(${CONTROL_FACTS}).call(document.activeElement || document.body, true)`,
          )
          .catch(() => null);
        // Control+Enter sends what is being written on many mail and chat pages.
        const sends = sendsByKey(key, webOrigin(tab.url));
        if (facts !== null || sends) {
          await this.#gateAct(
            tab,
            facts ?? { name: key, submits: false, fields: [] },
            this.#o.strings().verbPress,
            context,
            sends ? 'send' : null,
          );
        }
      }
      this.#show(
        pilot,
        tab,
        { kind: 'key', x: null, y: null, box: null, label: `Pressing ${key}` },
        context,
      );
      const before = this.#before(pilot, tab);
      await pilot.press(key);
      return this.#acted(
        `Pressed ${key}.`,
        await pilot.settle(before, context.signal),
        tab,
        context,
      );
    });
  }

  async #select(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref) ?? '';
    const values = Array.isArray(input.values) ? input.values.map(String) : [];
    return this.#onTab(input, context, 'Choosing', true, async (pilot, tab) => {
      const target = await pilot.target(ref);
      const point = await pilot.point(target);
      this.#show(
        pilot,
        tab,
        { kind: 'click', x: point.x, y: point.y, box: point.box, label: 'Choosing' },
        context,
      );
      const before = this.#before(pilot, tab);
      const outcome = await pilot.call<SelectOutcome>(target, SELECT_OPTIONS, [values]);
      if ('error' in outcome) {
        switch (outcome.error) {
          case 'notSelect':
            throw new ToolError(
              `${ref} is not a list box. If it opens a menu, click it, then click the option.`,
            );
          case 'single':
            throw new ToolError(`${ref} takes one choice only.`);
          case 'disabled':
            throw new ToolError('That option is disabled.');
          case 'missing':
            throw new ToolError(
              `No option matches ${outcome.missing.map((v) => `"${clean(v, 40)}"`).join(', ')}. Options: ${outcome.options
                .map((o) => `"${clean(o, 40)}"`)
                .join(', ')}`,
            );
        }
      }
      const settled = await pilot.settle(before, context.signal);
      return this.#acted(
        `Chose ${outcome.selected.map((o) => `“${clean(o, 60)}”`).join(', ')} in ${ref}.`,
        settled,
        tab,
        context,
      );
    });
  }

  async #scroll(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref);
    const direction = str(input.direction);
    if (ref === null && direction === null)
      throw new ToolError('Give a direction, a ref, or both.');
    return this.#onTab(input, context, 'Scrolling', true, async (pilot, tab) => {
      const metrics = await pilot.send<LayoutMetricsLite>('Page.getLayoutMetrics');
      const vw = metrics.cssVisualViewport.clientWidth;
      const vh = metrics.cssVisualViewport.clientHeight;
      let x = vw / 2;
      let y = vh / 2;
      if (ref !== null) {
        const point = await pilot.point(await pilot.target(ref));
        x = point.x;
        y = point.y;
        if (direction === null) {
          this.#show(
            pilot,
            tab,
            { kind: 'scroll', x, y, box: point.box, label: 'Scrolling' },
            context,
          );
          return result(`${ref} is in view.${await scrollLine(pilot)}`, tab);
        }
      }
      const amount =
        num(input.amount) ??
        Math.round((direction === 'left' || direction === 'right' ? vw : vh) * 0.8);
      const deltaX = direction === 'left' ? -amount : direction === 'right' ? amount : 0;
      const deltaY = direction === 'up' ? -amount : direction === 'down' ? amount : 0;
      const label = `Scrolling ${direction}`;
      if (tab.profile === 'device') {
        // A phone has no wheel: a finger's swipe moves the nearest list under it, else the page.
        const swiped = await pilot.swipeScroll(
          ref === null ? null : await pilot.target(ref),
          x,
          y,
          deltaX,
          deltaY,
        );
        // The pointer shows where the finger went (with no ref, maybe on the list, not the middle).
        const at = ref === null ? { x: swiped.x, y: swiped.y } : { x, y };
        this.#show(pilot, tab, { kind: 'scroll', ...at, box: null, label }, context);
        await delay(250, context.signal);
        return result(swipeLine(direction ?? 'down', swiped), tab);
      }
      this.#show(pilot, tab, { kind: 'scroll', x, y, box: null, label }, context);
      await pilot.mouse('mouseMoved', x, y);
      await pilot.mouse('mouseWheel', x, y, { deltaX, deltaY });
      await delay(250, context.signal);
      return result(`Scrolled ${direction} ${amount} pixels.${await scrollLine(pilot)}`, tab);
    });
  }

  async #drag(input: Input, context: Context): Promise<ToolResult> {
    const from = str(input.from) ?? '';
    const to = str(input.to) ?? '';
    return this.#onTab(input, context, 'Dragging', true, async (pilot, tab) => {
      if (tab.profile === 'device') return PHONE_DRAG;
      const source = await pilot.target(from);
      const destination = await pilot.target(to);
      const kind = await pilot.call<ElementKind>(source, ELEMENT_KIND);
      const a = await pilot.point(source);
      const b = await pilot.point(destination);
      this.#show(
        pilot,
        tab,
        { kind: 'drag', x: b.x, y: b.y, box: b.box, label: 'Dragging' },
        context,
      );
      const before = this.#before(pilot, tab);
      if (kind.draggable) await this.#dragHtml(pilot, a, b);
      else await this.#dragPointer(pilot, a, b);
      return this.#acted(
        `Dragged ${from} onto ${to}.`,
        await pilot.settle(before, context.signal),
        tab,
        context,
      );
    });
  }

  async #dragPointer(
    pilot: Pilot,
    a: { x: number; y: number },
    b: { x: number; y: number },
  ): Promise<void> {
    await pilot.mouse('mouseMoved', a.x, a.y);
    await pilot.mouse('mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 8; step++) {
      const t = step / 8;
      await pilot.mouse('mouseMoved', a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, {
        button: 'left',
        buttons: 1,
      });
    }
    await pilot.mouse('mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1 });
  }

  /** Drag and drop of `draggable` elements: the browser's drag is intercepted and replayed. */
  async #dragHtml(
    pilot: Pilot,
    a: { x: number; y: number },
    b: { x: number; y: number },
  ): Promise<void> {
    await pilot.send('Input.setInterceptDrags', { enabled: true });
    try {
      const intercepted = pilot.nextEvent<{ data: unknown }>('Input.dragIntercepted', 1500);
      await pilot.mouse('mouseMoved', a.x, a.y);
      await pilot.mouse('mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1 });
      await pilot.mouse('mouseMoved', a.x + 8, a.y + 8, { button: 'left', buttons: 1 });
      await pilot.mouse('mouseMoved', b.x, b.y, { button: 'left', buttons: 1 });
      const drag = await intercepted;
      if (drag === null) {
        await pilot.mouse('mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1 });
        throw new ToolError('The page did not start a drag from that element.');
      }
      for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
        await pilot.send('Input.dispatchDragEvent', { type, x: b.x, y: b.y, data: drag.data });
      }
      await pilot.mouse('mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1 });
    } finally {
      await pilot.send('Input.setInterceptDrags', { enabled: false }).catch(() => undefined);
    }
  }

  async #wait(input: Input, context: Context): Promise<ToolResult> {
    const ms = num(input.ms);
    const text = str(input.text);
    if (ms === null && text === null) throw new ToolError('Give text to wait for, or ms.');
    return this.#onTab(input, context, 'Waiting', false, async (pilot, tab) => {
      if (text === null) {
        await delay(Math.min(ms ?? 0, WAIT_MAX_MS), context.signal);
        return result(`Waited ${ms} ms.${pageLine(this.#o.core.engineTab(tab.id))}`, tab);
      }
      const gone = input.gone === true;
      const timeout = Math.min(num(input.timeout) ?? 10_000, WAIT_MAX_MS);
      const started = Date.now();
      const expression = `(${PAGE_TEXT}).includes(${JSON.stringify(text)})`;
      while (Date.now() - started < timeout) {
        const present = await pilot.evaluate<boolean>(expression).catch(() => null);
        if (present !== null && present !== gone) {
          const seconds = ((Date.now() - started) / 1000).toFixed(1);
          return result(
            `“${clean(text, 60)}” ${gone ? 'is gone' : 'is on the page'} (after ${seconds} s).${pageLine(this.#o.core.engineTab(tab.id))}`,
            tab,
          );
        }
        await delay(250, context.signal);
      }
      throw new ToolError(
        `After ${(timeout / 1000).toFixed(0)} s, “${clean(text, 60)}” ${gone ? 'is still on the page' : 'has not appeared'}.`,
      );
    });
  }

  async #screenshot(input: Input, context: Context): Promise<ToolResult> {
    return this.#onTab(input, context, 'Taking a picture', false, async (pilot, tab) => {
      const ref = str(input.ref);
      const metrics = await pilot.send<LayoutMetricsLite>('Page.getLayoutMetrics');
      const v = metrics.cssVisualViewport;
      const params: Record<string, unknown> = { format: 'jpeg', quality: 70, fromSurface: true };
      let what = 'what is in view';
      const screen = Math.max(1, v.clientHeight);
      const whole = Math.max(screen, metrics.cssContentSize.height);
      const parts = Math.ceil(whole / screen - 0.01);
      const part = num(input.part);
      if (ref === null && part !== null) {
        // Another screenful, taken where it is: the person's page does not scroll.
        const index = Math.min(Math.max(1, Math.round(part)), parts);
        const top = (index - 1) * screen;
        params.clip = {
          x: 0,
          y: top,
          width: Math.max(1, v.clientWidth),
          height: Math.max(1, Math.min(screen, whole - top)),
          scale: 1,
        };
        params.captureBeyondViewport = true;
        what = `part ${index} of ${parts} of the page (one screen each, from its top)`;
      } else if (ref === null && inPanel(context.options) && parts > 1) {
        what = `what is in view (the page is ${parts} screens tall; part 2 is the screen below the first)`;
      }
      if (ref !== null) {
        const point = await pilot.point(await pilot.target(ref));
        params.clip = {
          x: point.box.x + v.pageX,
          y: point.box.y + v.pageY,
          width: Math.max(1, point.box.width),
          height: Math.max(1, point.box.height),
          scale: 1,
        };
        what = ref;
      } else if (input.full === true) {
        const height = Math.min(metrics.cssContentSize.height, 4000);
        params.clip = { x: 0, y: 0, width: metrics.cssContentSize.width, height, scale: 1 };
        params.captureBeyondViewport = true;
        what =
          height < metrics.cssContentSize.height
            ? 'the first 4000 pixels of the page'
            : 'the whole page';
      }
      const shot = await pilot.send<{ data: string }>('Page.captureScreenshot', params);
      return {
        content: [
          { type: 'text', text: `A picture of ${what} on "${clean(tab.title, 80)}".` },
          { type: 'image', data: shot.data, mimeType: 'image/jpeg' },
        ],
        target: targetOf(tab),
      };
    });
  }

  async #console(input: Input, context: Context): Promise<ToolResult> {
    return this.#onTab(input, context, 'Reading the console', false, async (pilot, tab) => {
      const found = await pilot.problems(context.signal);
      const head = `Console of "${clean(tab.title, 100) || '(untitled)'}" ${tab.url}`;
      if (found.length === 0) {
        return result(
          `${head}: no errors or warnings, and no failed requests, since the page loaded.`,
          tab,
        );
      }
      return result([`${head}:`, ...consoleLines(found)].join('\n'), tab);
    });
  }

  async #upload(input: Input, context: Context): Promise<ToolResult> {
    const ref = str(input.ref) ?? '';
    const paths = Array.isArray(input.paths) ? input.paths.map(String) : [];
    if (paths.length === 0) throw new ToolError('Give at least one file.');
    const files = await this.#uploadable(paths, context.options.uploadRoots);
    return this.#onTab(input, context, 'Uploading', true, async (pilot, tab) => {
      const target = await pilot.target(ref);
      const kind = await pilot.call<ElementKind>(target, ELEMENT_KIND);
      if (kind.tag !== 'INPUT' || kind.type !== 'file')
        throw new ToolError(`${ref} is not a file field.`);
      const origin = webOrigin(tab.url);
      const s = this.#o.strings();
      await this.#gate(
        { kind: 'upload', origin, consequence: null },
        {
          title: s.upload(files.length, hostOf(tab.url)),
          detail: s.uploadDetail(files.map((file) => path.basename(file)).join(', ')),
          origin,
        },
        context,
      );
      await pilot.send(
        'DOM.setFileInputFiles',
        { files, backendNodeId: target.backendNodeId },
        target.sessionId,
      );
      return result(`Put ${files.length} file${files.length === 1 ? '' : 's'} into ${ref}.`, tab);
    });
  }

  async #uploadable(paths: readonly string[], roots: readonly string[]): Promise<string[]> {
    const realRoots = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
    const files: string[] = [];
    for (const file of paths) {
      if (!path.isAbsolute(file)) throw new ToolError(`${file} is not a full path.`);
      const real = await fs.realpath(file).catch(() => null);
      if (real === null) throw new ToolError(`${file} does not exist.`);
      const inside = realRoots.some((root) => {
        if (root === null) return false;
        const relative = path.relative(root, real);
        return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
      });
      if (!inside)
        throw new ToolError(`${file} is outside the folders this session may upload from.`);
      const stat = await fs.stat(real);
      if (!stat.isFile()) throw new ToolError(`${file} is not a file.`);
      files.push(real);
    }
    return files;
  }

  async #evaluate(input: Input, context: Context): Promise<ToolResult> {
    const expression = str(input.expression) ?? '';
    return this.#onTab(input, context, 'Running a script', true, async (pilot, tab) => {
      const origin = webOrigin(tab.url);
      const s = this.#o.strings();
      await this.#gate(
        { kind: 'evaluate', origin, consequence: null },
        {
          title: s.evaluate(hostOf(tab.url)),
          detail: s.evaluateDetail(clean(expression, 600)),
          origin,
        },
        context,
      );
      const outcome = await pilot.send<{
        result?: { value?: unknown; type?: string; description?: string };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: false,
        timeout: 10_000,
      });
      if (outcome.exceptionDetails !== undefined) {
        throw new ToolError(
          clean(
            outcome.exceptionDetails.exception?.description ??
              outcome.exceptionDetails.text ??
              'The script failed',
            2000,
          ),
        );
      }
      const value = outcome.result?.value;
      const text =
        value === undefined
          ? (outcome.result?.description ?? outcome.result?.type ?? 'undefined')
          : JSON.stringify(value, null, 1);
      return result(text, tab);
    });
  }

  async #askPerson(input: Input, context: Context): Promise<ToolResult> {
    const reason = clean(str(input.reason) ?? '', 300);
    const tab = this.#tabFor(context, str(input.tabId));
    // A page that shows a password field wants a sign-in, whether or not the agent said so.
    const signIn =
      input.signIn === true ||
      (await this.pilot(tab.id)
        .evaluate<boolean>(PASSWORD_SHOWN)
        .catch(() => false)) === true;
    const outcome = await this.#o.core.askPerson(tab.id, reason, context.signal, signIn);
    switch (outcome.kind) {
      case 'handedBack':
        return result(
          `The person handed the page back.${outcome.note === null || outcome.note === '' ? '' : ` Their note: ${clean(outcome.note, 1000)}`}${pageLine(this.#o.core.engineTab(tab.id))} Read the page again before acting.`,
          tab,
        );
      case 'dismissed':
        throw new ToolError('The person declined to take over the page.', { denied: true });
      case 'closed':
        throw new ToolError('The tab was closed.');
    }
  }

  // ------------------------------------------------------------ helpers

  #state(context: Context): GrantState {
    let state = this.#grants.get(context.grant.id);
    if (state === undefined) {
      state = { tabId: null, approved: new Set() };
      this.#grants.set(context.grant.id, state);
    }
    return state;
  }

  #ownTab(tabId: string, options: BrowserToolOptions): EngineTab {
    if (inPanel(options)) {
      const entry = this.#panelEntries(options).find(
        ({ page, tab }) => tab.id === tabId || page.tabId === tabId,
      );
      if (entry === undefined) {
        throw new ToolError(
          `There is no tab ${tabId} in the side panel of this thread. Call tabs to list them.`,
        );
      }
      return entry.tab;
    }
    const tab = this.#o.core.engineTab(tabId);
    if (tab === null || tab.profile !== options.profile || tab.openedBy === 'watch') {
      throw new ToolError(`There is no tab ${tabId} in this browser. Call tabs to list them.`);
    }
    return tab;
  }

  /**
   * The pages of a Code thread's side panel, as its dock lists them: only tabs of the person's
   * own browser that are open now. Never an agent's page, a watch's, or another thread's.
   */
  #panelEntries(options: BrowserToolOptions): { page: PanelPage; tab: EngineTab }[] {
    const thread = inPanel(options) ? options.thread : null;
    if (thread === null) return [];
    const entries: { page: PanelPage; tab: EngineTab }[] = [];
    for (const page of this.#o.panelPages?.(thread) ?? []) {
      // A Device tab's web build is a page of the device's own browser.
      const device = page.kind === 'device' ? page.device : undefined;
      if (page.kind === 'device' && device?.source !== 'web') continue;
      const tab = this.#o.core.engineTab(
        device === undefined ? page.tabId : (device.pageTabId ?? ''),
      );
      if (tab === null || tab.openedBy === 'watch') continue;
      if (tab.profile !== (device === undefined ? 'person' : 'device')) continue;
      if (!entries.some((entry) => entry.tab.id === tab.id)) entries.push({ page, tab });
    }
    return entries;
  }

  #noPanelPage(options: BrowserToolOptions): string {
    const hasDevice =
      inPanel(options) &&
      (this.#o.panelPages?.(options.thread) ?? []).some((page) => page.kind === 'device');
    return hasDevice ? NO_PANEL_PAGE_DEVICE : NO_PANEL_PAGE;
  }

  /** The agent's pages: a watch's own page is never one of them (`watch-pages.ts`). */
  #agentTabs(options: BrowserToolOptions): EngineTab[] {
    if (inPanel(options)) return this.#panelEntries(options).map(({ tab }) => tab);
    return this.#o.core
      .listSync()
      .filter((tab) => tab.profile === options.profile && tab.openedBy !== 'watch');
  }

  #fallbackTab(options: BrowserToolOptions): EngineTab | null {
    if (inPanel(options)) {
      // The page the side panel shows: a Device tab is named, never taken for it.
      const entries = this.#panelEntries(options).filter(({ page }) => page.kind === 'page');
      return (entries.find(({ page }) => page.shown) ?? entries.at(-1))?.tab ?? null;
    }
    const tabs = this.#agentTabs(options).sort((a, b) => b.createdAt - a.createdAt);
    // The page in front: the one the agent used last, kept across a quit; else the newest.
    const front = this.#o.core.front(options.profile);
    return tabs.find((tab) => tab.id === front) ?? tabs[0] ?? null;
  }

  /**
   * A page of the agent's own already at this address, free to use: not in the person's hands,
   * not being acted on by another of its conversations. Going there again opens no second copy.
   */
  #openAt(url: string, context: Context): EngineTab | null {
    const { core } = this.#o;
    const wanted = samePage(url);
    const sessionKey = context.grant.sessionKey;
    const free = this.#agentTabs(context.options).filter((tab) => {
      const acting = core.get(tab.id)?.agent ?? null;
      return (
        samePage(tab.url) === wanted &&
        !core.held(tab.id) &&
        (acting === null || acting.action === null || acting.sessionKey === sessionKey)
      );
    });
    const front = core.front(context.options.profile);
    return free.find((tab) => tab.id === front) ?? free.at(-1) ?? null;
  }

  #tabFor(context: Context, requested: string | null): EngineTab {
    const state = this.#state(context);
    const panel = inPanel(context.options);
    // In a side panel, "the page" is the one the person has in front of them.
    const id = requested ?? (panel ? null : state.tabId);
    if (id !== null) {
      const tab = this.#ownTab(id, context.options);
      state.tabId = tab.id;
      return tab;
    }
    const fallback = this.#fallbackTab(context.options);
    if (fallback === null) {
      throw new ToolError(
        panel
          ? this.#noPanelPage(context.options)
          : 'No tab is open. Call navigate with a url to open one.',
      );
    }
    state.tabId = fallback.id;
    return fallback;
  }

  /** Runs one call on a tab: in order with other calls on it, with the indicator lit. */
  #onTab(
    input: Input,
    context: Context,
    label: string,
    acts: boolean,
    run: (pilot: Pilot, tab: EngineTab) => Promise<ToolResult | string>,
  ): Promise<ToolResult> {
    const { core } = this.#o;
    const tab = this.#tabFor(context, str(input.tabId));
    return this.#serial(tab.id, async () => {
      let current = core.engineTab(tab.id) ?? tab;
      try {
        if (acts && core.held(tab.id)) {
          core.agentActing(tab.id, agentOf(context), 'Waiting for the page to be handed back');
          if (!(await core.whenFree(tab.id, HOLD_WAIT_MS, context.signal))) {
            throw new ToolError(HELD, { target: targetOf(tab) });
          }
        }
        current = core.engineTab(tab.id) ?? current;
        if (current.asleep) current = await core.call('wake', { tabId: tab.id });
        if (current.crashed) {
          throw new ToolError('The page crashed. Call navigate with action "reload".', {
            target: targetOf(current),
          });
        }
        core.agentActing(tab.id, agentOf(context), label);
        // A side panel's page still loading is looked at once it has loaded, or as it is.
        let loading = false;
        if (!acts && inPanel(context.options) && current.loading) {
          current = await this.#waitLoad(tab.id, context.signal, false, LOOK_LOAD_MS);
          loading = current.loading;
        }
        const outcome = await run(this.pilot(tab.id), current);
        const done = typeof outcome === 'string' ? result(outcome, current) : outcome;
        return loading ? stillLoading(done) : done;
      } catch (error) {
        if (error instanceof ToolError) throw error;
        throw new ToolError(errorText(error), { target: targetOf(current) });
      } finally {
        core.agentDone(tab.id);
      }
    });
  }

  #serial<T>(tabId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(tabId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    this.#queues.set(tabId, next);
    void next
      .finally(() => {
        if (this.#queues.get(tabId) === next) this.#queues.delete(tabId);
      })
      .catch(() => undefined);
    return next;
  }

  #address(raw: string): string {
    const url = normalizeAddress(raw);
    if (url === null) {
      throw new ToolError(
        `"${clean(raw, 100)}" is not a web address. Only http and https pages open here.`,
      );
    }
    return url;
  }

  async #gateNavigation(url: string, context: Context): Promise<void> {
    const origin = webOrigin(url);
    const s = this.#o.strings();
    const site = origin === null ? null : siteOf(origin);
    await this.#gate(
      { kind: 'navigate', origin, consequence: null },
      {
        // Said once, in plain words: the site's name; the full address is one hover away.
        title: s.openSite(hostOf(url)),
        detail: null,
        address: clean(url, 300),
        origin,
        // One ask per site: another page of the same site joins the open one.
        key: `navigate ${site ?? url}`,
        site,
        kind: 'site',
        repeatable: true,
      },
      context,
    );
  }

  /**
   * `sends`: what the call does when the page is on a signed-in site, whatever
   * the control is named (a key that sends what is being written).
   */
  async #gateAct(
    tab: EngineTab,
    facts: ControlFacts,
    verb: string,
    context: Context,
    sends: 'send' | null = null,
  ): Promise<void> {
    const signedIn = this.#o.signedIn?.(context.options.profile, tab.url) === true;
    const origin = webOrigin(tab.url);
    const consequence =
      sends !== null && (signedIn || asksEverySend(origin)) ? sends : classify(facts);
    const s = this.#o.strings();
    // Money moves only on a purchase the person allowed: no mode or site rule loosens this.
    const spending = context.options.spending;
    if (spending !== null && paysOrOrders(facts)) {
      const key = conversationKey(context);
      const gate = spendGate(spending, this.#spends.get(key), {
        tabId: tab.id,
        origin,
        now: Date.now(),
      });
      if (gate === 'off') {
        throw new ToolError(SPENDING_OFF, { denied: true, target: origin ?? undefined });
      }
      if (gate === 'askFirst') {
        throw new ToolError(ASK_FIRST, { denied: true, target: origin ?? undefined });
      }
      // Spent on this one action, whatever it does.
      this.#spends.delete(key);
      return;
    }
    await this.#gate(
      { kind: 'act', origin, consequence, signedIn },
      {
        title: s.act(verb, clean(facts.name, 60), hostOf(tab.url)),
        detail: consequence === null ? null : s[consequence],
        origin,
        key: `act ${origin ?? tab.url} ${consequence ?? ''} ${clean(facts.name, 60)}`,
        kind: 'act',
        // An ordinary form (a search) once allowed stays allowed in the task; acting for the
        // person asks each time.
        repeatable: consequence === null || consequence === 'submit',
      },
      context,
    );
  }

  async #gate(
    call: Pick<GateInput, 'kind' | 'origin' | 'consequence' | 'signedIn'>,
    request: ApprovalRequest,
    context: Context,
  ): Promise<void> {
    const state = this.#state(context);
    const profile = context.options.profile;
    const rule = call.origin === null ? null : this.#o.sites.rule(profile, call.origin);
    const site = call.origin === null ? null : siteOf(call.origin);
    if (inPanel(context.options)) {
      // The coding tool asked by its own access mode before this call ran: the app adds no
      // card. A site the person blocked stays blocked; a send on a site that asks every send
      // is the person's to make, since no card can ask it here.
      if (asksEachTime(call)) {
        throw new ToolError(
          `On ${hostOf(call.origin ?? '')} the person sends their own messages: tell them what to send.`,
          { denied: true, target: call.origin ?? undefined },
        );
      }
      if (rule === 'deny') {
        throw new ToolError(`The person blocked ${hostOf(call.origin ?? '')} for this browser.`, {
          denied: true,
          target: call.origin ?? undefined,
        });
      }
      return;
    }
    const allowedHere =
      call.origin !== null &&
      site !== null &&
      this.#allowed.get(conversationKey(context))?.has(site) === true;
    const decision = decide({
      ...call,
      mode: context.options.mode,
      asksNothing: context.options.asksNothing,
      personal: profile === 'person',
      rule,
      approved: allowedHere && call.origin !== null ? new Set([call.origin]) : state.approved,
    });
    if (decision === 'allow') return;
    const target = call.origin ?? undefined;
    if (decision === 'deny') {
      throw new ToolError(`The person blocked ${hostOf(call.origin ?? '')} for this browser.`, {
        denied: true,
        target,
      });
    }
    const ask = context.requestApproval;
    if (ask === null) {
      throw new ToolError(
        'This needs the person’s approval, and there is no way to ask them here.',
        {
          denied: true,
          target,
        },
      );
    }
    // A send on a site that asks every send: this answer is for this one call, never a later one.
    const once = asksEachTime(call)
      ? {
          ...request,
          key: `${request.key ?? request.title} #${++this.#eachTime}`,
          repeatable: false,
        }
      : request;
    const answer = await ask(once, context.signal);
    if (answer === 'deny') {
      throw new ToolError(
        'The person said no. Do not try this again another way; ask them what to do instead.',
        {
          denied: true,
          target,
        },
      );
    }
    if (call.origin === null) return;
    if (answer === 'allowForSite') {
      this.#o.sites.set(profile, call.origin, 'allow');
      this.#o.rulesChanged?.(profile);
      await this.#o.core.pushRules(profile).catch(() => undefined);
    }
    if (call.kind === 'navigate') {
      state.approved.add(call.origin);
      if (site !== null) {
        const key = conversationKey(context);
        const sites = this.#allowed.get(key) ?? new Set<string>();
        sites.add(site);
        this.#allowed.set(key, sites);
      }
    }
  }

  // ------------------------------------------------- for page watches

  /**
   * The part of the page an agent names for a watch, on the conversation's
   * current page (or `tabId`): a reference from read or find (`e12`), or the
   * words the part shows now. Read only: nothing on the page changes.
   */
  async partOf(call: BrowserCall, what: string | null, tabId: string | null): Promise<PartFound> {
    const context = asBrowserCall(call);
    const tab = this.#tabFor(context, tabId);
    return this.#serial(tab.id, async () => {
      const { core } = this.#o;
      let current = core.engineTab(tab.id) ?? tab;
      if (current.asleep) current = await core.call('wake', { tabId: tab.id });
      if (current.crashed) {
        throw new ToolError('The page crashed. Call navigate with action "reload" first.');
      }
      const pilot = this.pilot(tab.id);
      if (what === null) {
        const text = await pilot.evaluate<string>(WHOLE_TEXT);
        return { tabId: tab.id, url: current.url, title: current.title, part: WHOLE_PART, text };
      }
      const words = what.trim();
      const found = /^e\d+$/i.test(words)
        ? await pilot.call<LocatedPart | null>(await pilot.target(words), LOCATE_ELEMENT)
        : await pilot.evaluate<LocatedPart | null>(locateWords(words));
      if (found === null || found.css === '') {
        throw new ToolError(
          `Nothing on the page shows "${clean(words, 80)}". Read the page, then name the part by its reference, like e12.`,
        );
      }
      const { text, ...part } = found;
      return { tabId: tab.id, url: current.url, title: current.title, part, text };
    });
  }

  /** A purchase allowed after its call returned: its one final action, on any tab of that site. */
  allowSpend(profile: ProfileId, threadId: string, origin: string): void {
    this.#spends.set(`${profile}\n${threadId}`, {
      tabId: null,
      origin,
      until: Date.now() + SPEND_MS,
    });
  }

  /** The person stopped an agent: what they allowed for its conversations goes with it. */
  forget(profile: ProfileId): void {
    for (const map of [this.#allowed, this.#spends]) {
      for (const key of [...map.keys()]) {
        if (key.startsWith(`${profile}\n`)) map.delete(key);
      }
    }
  }

  #before(pilot: Pilot, tab: EngineTab): { url: string; generation: number; at: number } {
    return {
      url: this.#o.core.engineTab(tab.id)?.url ?? tab.url,
      generation: pilot.generation,
      at: Date.now(),
    };
  }

  #show(pilot: Pilot, tab: EngineTab, action: PreviewAction, context: Context): void {
    this.#o.core.agentActing(tab.id, agentOf(context), action.label);
    pilot.show(action);
  }

  /** Reports what an action did; a page the action opened becomes the current tab. */
  async #acted(
    line: string,
    settled: Settled,
    tab: EngineTab,
    context: Context,
  ): Promise<ToolResult> {
    const parts = [line];
    if (settled.navigated && settled.tab !== null) {
      parts.push(
        `The page is now "${clean(settled.tab.title, 100) || '(untitled)'}" ${settled.tab.url}. Read again for current references.`,
      );
    }
    const opened = settled.opened.at(-1);
    if (opened !== undefined) {
      this.#state(context).tabId = opened.id;
      const loaded = await this.#waitLoad(opened.id, context.signal, true).catch(() => opened);
      parts.push(`It opened a new tab ${opened.id}, now the current tab:${pageLine(loaded)}`);
    }
    if (settled.tab?.error !== null && settled.tab?.error !== undefined)
      parts.push(loadErrorLine(settled.tab.error.code, settled.tab.error.description));
    parts.push(...settled.notes);
    return result(parts.join(' '), settled.tab ?? tab);
  }

  #loaded(tab: EngineTab): ToolResult {
    if (tab.error !== null) {
      throw new ToolError(loadErrorLine(tab.error.code, tab.error.description), {
        target: targetOf(tab),
      });
    }
    const notes = this.#pilots.get(tab.id)?.takeNotes() ?? [];
    return result([`Loaded.${pageLine(tab)}`, ...notes].join(' '), tab);
  }

  /** Waits for a tab to finish loading (bounded). `started`: the load was just asked for. */
  async #waitLoad(
    tabId: string,
    signal: AbortSignal,
    started = false,
    within = LOAD_WAIT_MS,
  ): Promise<EngineTab> {
    const { core } = this.#o;
    const deadline = Date.now() + within;
    // A navigation just requested may not have reported `loading` yet.
    if (started) await delay(120, signal);
    while (Date.now() < deadline) {
      const tab = core.engineTab(tabId);
      if (tab === null) throw new ToolError('The tab was closed.');
      if (!tab.loading) return tab;
      await delay(100, signal);
    }
    const tab = core.engineTab(tabId);
    if (tab === null) throw new ToolError('The tab was closed.');
    return tab;
  }
}

// -------------------------------------------------------------- helpers

/** One page however its address is written: its fragment and a closing `/` do not count. */
function samePage(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '/';
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url;
  }
}

interface ElementKind {
  readonly tag: string;
  readonly type: string;
  readonly editable: boolean;
  readonly draggable: boolean;
  readonly secret: boolean;
  /** The field's own `autocomplete`, lowercased. */
  readonly autocomplete: string;
  /** Its autocomplete, name, id, placeholder and label, lowercased (older pages: absent). */
  readonly hints?: string;
}

/**
 * Whether a field takes payment-card details, which no tool types: refused
 * like a password. Only a coding tool on the person's own browser, on this
 * computer's own servers (a dev server's test checkout), may.
 */
export function cardRefused(
  kind: Pick<ElementKind, 'autocomplete' | 'hints'>,
  profile: ProfileId,
  origin: string | null,
): boolean {
  const card = isCardHint(kind.autocomplete) || isCardHint(kind.hints ?? '');
  if (!card) return false;
  return !(profile === 'person' && origin !== null && isLoopbackOrigin(origin));
}

/**
 * Whether a field holds a credential no tool may type: a password field, or
 * one the page marks for a password or a one-time code. Only a coding
 * tool on the person's own browser, on this computer's own servers (a dev
 * server's test sign-in), may; an agent never does.
 */
export function credentialRefused(
  kind: Pick<ElementKind, 'secret' | 'autocomplete'>,
  profile: ProfileId,
  origin: string | null,
): boolean {
  const credential =
    kind.secret || kind.autocomplete.split(/\s+/).some((token) => CREDENTIAL_FIELDS.has(token));
  if (!credential) return false;
  return !(profile === 'person' && origin !== null && isLoopbackOrigin(origin));
}

type SelectOutcome =
  | { readonly selected: readonly string[] }
  | { readonly error: 'notSelect' | 'single' | 'disabled' }
  | {
      readonly error: 'missing';
      readonly missing: readonly string[];
      readonly options: readonly string[];
    };

interface LayoutMetricsLite {
  readonly cssVisualViewport: {
    readonly pageX: number;
    readonly pageY: number;
    readonly clientWidth: number;
    readonly clientHeight: number;
  };
  readonly cssContentSize: { readonly width: number; readonly height: number };
}

/** One conversation in one browser: what an "Allow" covers. */
function conversationKey(context: Context): string {
  return `${context.options.profile}\n${context.grant.threadId ?? context.grant.sessionKey}`;
}

function agentOf(context: Context): { sessionKey: string; label: string; unrestricted: boolean } {
  return {
    sessionKey: context.grant.sessionKey,
    label: context.grant.label,
    unrestricted: context.options.mode === 'free',
  };
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const PHONE_HOVER =
  'A phone has no pointer to rest on a control. read gives its controls; click presses one.';
const PHONE_DRAG =
  'A phone is not dragged with a pointer here. scroll moves what a finger would move; click presses.';
const PHONE_BUTTON = 'A phone has one kind of press: click with no button and no keys held.';

/**
 * What a tool that needs a pointer answers on a phone (the Device tab, either source), at once
 * and without acting; `null` for the tools a phone takes.
 */
export function phoneLine(tool: string, input: Readonly<Record<string, unknown>>): string | null {
  if (tool === 'hover') return PHONE_HOVER;
  if (tool === 'drag') return PHONE_DRAG;
  if (tool !== 'click') return null;
  const button = str(input.button);
  return (button !== null && button !== 'left') || modifierBits(input.modifiers) !== 0
    ? PHONE_BUTTON
    : null;
}

function modifierBits(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  const bits: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
  return value.reduce<number>((sum, name) => sum | (bits[String(name)] ?? 0), 0);
}

/** A page's site as the person names it (`siteName`): the host, the port only where it tells. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host === '' ? url : siteName(url);
  } catch {
    return url;
  }
}

/** What the activity log keeps of a page: origin and path, never the query. */
export function targetOf(tab: EngineTab | null): string | null {
  if (tab === null) return null;
  try {
    const url = new URL(tab.url);
    return `${url.origin}${url.pathname}`.slice(0, 200);
  } catch {
    return tab.url.slice(0, 200);
  }
}

function result(text: string, tab: EngineTab | null): ToolResult {
  return { content: [{ type: 'text', text }], target: targetOf(tab) };
}

/** A look at a page that had not finished loading: said first, the look kept. */
function stillLoading(done: ToolResult): ToolResult {
  const note = 'The page is still loading: this is what it shows so far.';
  const [first, ...rest] = done.content;
  if (first?.type === 'text') {
    return { ...done, content: [{ type: 'text', text: `${note}\n${first.text}` }, ...rest] };
  }
  return { ...done, content: [{ type: 'text', text: note }, ...done.content] };
}

/**
 * A page's console as lines: in the order they came, each said once with how often, bounded.
 * A failed request is named as such, with its address.
 */
export function consoleLines(found: readonly PageProblem[]): string[] {
  const counted = new Map<string, number>();
  for (const problem of found) {
    const what = problem.source === 'network' ? 'failed request' : problem.level;
    const text = clean(problem.text.replace(/^Failed to load resource:\s*/i, ''), 300);
    const where = problem.where === null ? '' : ` (${clean(problem.where, 200)})`;
    const line = `- ${what}: ${text}${where}`;
    counted.set(line, (counted.get(line) ?? 0) + 1);
  }
  const lines = [...counted].map(([line, times]) => (times > 1 ? `${line} ×${times}` : line));
  const shown = lines.slice(0, CONSOLE_LINES);
  if (lines.length > shown.length) shown.push(`(${lines.length - shown.length} more not shown.)`);
  return shown;
}

function pageLine(tab: EngineTab | null): string {
  if (tab === null) return '';
  return ` The page is "${clean(tab.title, 100) || '(untitled)'}" ${tab.url}.`;
}

function loadErrorLine(code: number, description: string): string {
  if (code === BLOCKED) {
    return 'That address is blocked here: a site the person blocked, or a private network address (only this computer’s own servers can be opened).';
  }
  return `The page failed to load (${description}).`;
}

async function scrollLine(pilot: Pilot): Promise<string> {
  const m = await pilot.send<LayoutMetricsLite>('Page.getLayoutMetrics').catch(() => null);
  if (m === null) return '';
  const v = m.cssVisualViewport;
  return ` Now at ${Math.round(v.pageX)},${Math.round(v.pageY)} of ${Math.round(m.cssContentSize.width)}×${Math.round(m.cssContentSize.height)}.`;
}

/** What a swipe on a phone's page moved, and where it left it. */
export function swipeLine(direction: string, swiped: PhoneScroll): string {
  const what = swiped.list ? 'The list' : 'The page';
  if (swiped.moved === 0) {
    if (swiped.end === 0) return 'Nothing there scrolls: the page fits the screen.';
    return `${what} did not move: it is at its ${swiped.at === 0 ? 'start' : 'end'} (${swiped.at} of ${swiped.end}).`;
  }
  return `Scrolled ${direction} ${Math.abs(swiped.moved)} pixels. ${what} is now at ${swiped.at} of ${swiped.end}.`;
}

/** Readable text as lines: no runs of blank lines, no trailing spaces. */
export function tidyText(raw: string): string[] {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trimEnd());
  const out: string[] = [];
  for (const line of lines) {
    if (line.trim() === '' && (out.length === 0 || out.at(-1) === '')) continue;
    out.push(line.length > 2000 ? `${line.slice(0, 2000)}…` : line);
  }
  while (out.at(-1) === '') out.pop();
  return out;
}

/** One page of a long result, with a line saying how to get the next one. */
function paged(
  header: readonly string[],
  body: readonly string[],
  page: number,
  tool: string,
): string {
  const pages = paginate(body, PAGE_BUDGET);
  const index = Math.min(Math.max(1, page), pages.length);
  const part = pages[index - 1] ?? [];
  const footer =
    pages.length > 1
      ? index < pages.length
        ? [``, `Part ${index} of ${pages.length}. Call ${tool} with page ${index + 1} for more.`]
        : [``, `Part ${index} of ${pages.length} (the last).`]
      : [];
  if (page > pages.length) footer.unshift(`(There are only ${pages.length} parts.)`);
  return [...header, ...part, ...footer].join('\n');
}

export type { Target };

/** Another toolset's call, as the browser's own: the same grant, this browser's options. */
function asBrowserCall(call: BrowserCall): Context {
  return { ...call.context, options: parseBrowserOptions(call.options) };
}
