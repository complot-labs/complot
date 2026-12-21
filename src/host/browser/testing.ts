/**
 * A small page for tests of what the browser's tools do on one: elements with the few parts of
 * the DOM the pilot's functions read, a debugger that runs those functions on them, and a record
 * of what was pressed, typed and asked. Each element without children is a row 20 pixels high,
 * so the middle of a container is one of the things it holds.
 */
import type { EngineTab } from '../../shared/browser';
import type { ApprovalDecision, ApprovalRequest } from '../tools/types';
import type { BrowserCore } from './core';
import type { SiteRules } from './sites';
import { BrowserTools, parseBrowserOptions } from './toolset';

type Rect = { left: number; top: number; width: number; height: number };
type Attributes = Readonly<Record<string, string>>;

const FIELDS = ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'];

export class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  readonly isConnected = true;
  id = '';
  parentElement: FakeElement | null = null;
  ownerDocument!: FakeDocument;
  value = '';
  rect: Rect = { left: 0, top: 0, width: 100, height: 20 };
  readonly nodeId: number;
  readonly #given: Attributes;
  #text = '';
  static #count = 0;

  constructor(tag: string, given: Attributes, inside: readonly (FakeElement | string)[]) {
    this.nodeId = ++FakeElement.#count;
    this.tagName = tag.toUpperCase();
    this.#given = given;
    this.id = given.id ?? '';
    this.value = given.value ?? '';
    for (const child of inside) {
      if (typeof child === 'string') this.#text += child;
      else {
        child.parentElement = this;
        this.children.push(child);
      }
    }
  }

  get attributes() {
    return Object.entries(this.#given).map(([name, value]) => ({ name, value }));
  }
  getAttribute(name: string): string | null {
    return this.#given[name] ?? null;
  }
  get parentNode(): FakeElement | null {
    return this.parentElement;
  }
  getRootNode(): FakeDocument {
    return this.ownerDocument;
  }
  get type(): string {
    return (this.#given.type ?? (this.tagName === 'BUTTON' ? 'submit' : 'text')).toLowerCase();
  }
  get name(): string {
    return this.#given.name ?? '';
  }
  get title(): string {
    return this.#given.title ?? '';
  }
  get readOnly(): boolean {
    return this.#given.readonly !== undefined;
  }
  get disabled(): boolean {
    return this.#given.disabled !== undefined;
  }
  get isContentEditable(): boolean {
    return this.#given.contenteditable === 'true' || this.parentElement?.isContentEditable === true;
  }
  get textContent(): string {
    if (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA') return '';
    return [this.#text, ...this.children.map((child) => child.textContent)]
      .filter(Boolean)
      .join(' ');
  }
  get innerText(): string {
    return this.textContent;
  }
  get form(): FakeElement | null {
    return FIELDS.includes(this.tagName) ? this.closest('form') : null;
  }
  get elements(): FakeElement[] {
    return this.inside().filter((el) => FIELDS.includes(el.tagName));
  }
  get labels(): FakeElement[] {
    const { id } = this;
    return this.ownerDocument.all().filter((el) => el.tagName === 'LABEL' && el.for === id && id);
  }
  get for(): string | null {
    return this.getAttribute('for');
  }
  get control(): FakeElement | null {
    return this.ownerDocument.getElementById(this.for ?? '');
  }
  get options() {
    return this.children.map((option) => ({
      label: option.textContent,
      value: option.value,
      disabled: false,
      set selected(on: boolean) {
        if (on && option.parentElement !== null) option.parentElement.value = option.textContent;
      },
    }));
  }
  get multiple(): boolean {
    return false;
  }
  inside(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.inside()]);
  }
  contains(other: FakeElement): boolean {
    return other === this || this.inside().includes(other);
  }
  closest(selectors: string): FakeElement | null {
    const fits = selectors.split(',').some((selector) => {
      const [, tag = '', name, value] = /^\s*(\w*)(?:\[([\w-]+)=(\w+)\])?\s*$/.exec(selector) ?? [];
      return (
        (tag === '' || tag.toUpperCase() === this.tagName) &&
        (name === undefined || this.getAttribute(name) === value)
      );
    });
    return fits ? this : (this.parentElement?.closest(selectors) ?? null);
  }
  getClientRects() {
    return this.getAttribute('hidden') === null ? [this.rect] : [];
  }
  dispatchEvent(event: { readonly type: string }): void {
    if (event.type === 'change') this.ownerDocument.did.push(`changed to ${this.value}`);
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  select(): void {
    this.value = '';
  }
}

/** An element: `el('button', { type: 'button' }, 'Send')`. */
export const el = (
  tag: string,
  attributes: Attributes = {},
  ...inside: (FakeElement | string)[]
): FakeElement => new FakeElement(tag, attributes, inside);

export class FakeDocument {
  readonly nodeType = 9;
  readonly body: FakeElement;
  readonly children: readonly FakeElement[];
  /** What was done to the page, in order. */
  readonly did: string[] = [];
  activeElement: FakeElement;
  readonly defaultView = {
    // The hand of a link is inherited, as in a page.
    getComputedStyle: (at: FakeElement) => {
      for (let n: FakeElement | null = at; n !== null; n = n.parentElement) {
        const cursor = n.getAttribute('cursor');
        if (cursor !== null) return { cursor };
      }
      return { cursor: 'auto' };
    },
  };

  constructor(inside: readonly FakeElement[]) {
    this.body = new FakeElement('body', {}, inside);
    this.children = [this.body];
    this.activeElement = this.body;
    let row = 0;
    const lay = (node: FakeElement): void => {
      node.ownerDocument = this;
      const top = row * 20;
      for (const child of node.children) lay(child);
      if (node.children.length === 0) row++;
      node.rect = { left: 0, top, width: 100, height: row * 20 - top };
    };
    lay(this.body);
  }

  all(): FakeElement[] {
    return [this.body, ...this.body.inside()];
  }
  getElementById(id: string): FakeElement | null {
    return this.all().find((node) => id !== '' && node.id === id) ?? null;
  }
  querySelectorAll(): FakeElement[] {
    return this.all().filter((node) => node.getAttribute('accesskey') !== null);
  }
  elementFromPoint(_x: number, y: number): FakeElement | null {
    const under = this.all().filter(({ rect }) => y >= rect.top && y < rect.top + rect.height);
    return under.findLast((node) => node.children.length === 0) ?? null;
  }
}

export interface PageOptions {
  readonly url?: string;
  readonly signedIn?: boolean;
  /** The browser grant's options, over an agent's ordinary ones (`guided`, spending `ask`). */
  readonly options?: Readonly<Record<string, unknown>>;
  /** What the person answers; runs while they decide. */
  readonly answer?: (request: ApprovalRequest) => ApprovalDecision;
  /** Runs after the page took text (a button that appears with the first letter). */
  readonly typed?: (document: FakeDocument) => void;
}

/** The browser's tools over a page of these elements, with what they did and asked. */
export function pageWith(inside: readonly FakeElement[], given: PageOptions = {}) {
  const document = new FakeDocument(inside);
  const { did } = document;
  const asked: ApprovalRequest[] = [];
  const url = given.url ?? 'https://site.example/page';
  const tab = {
    id: 't1',
    profile: 'agent:a1',
    url,
    title: 'Page',
    loading: false,
    crashed: false,
    asleep: false,
    error: null,
    openerId: null,
    openedBy: 'agent',
    createdAt: 0,
  } as unknown as EngineTab;
  const node = (id: unknown) => document.all().find((each) => each.nodeId === Number(id)) ?? null;
  const run = (source: string) =>
    new Function('document', 'Event', 'getSelection', `return (${source});`)(
      document,
      class {
        constructor(readonly type: string) {}
      },
      () => ({ removeAllRanges() {}, addRange() {} }),
    );
  let pressedOn: FakeElement | null = null;

  const cdp = (method: string, p: Record<string, unknown>): unknown => {
    switch (method) {
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'f' } } };
      case 'Page.createIsolatedWorld':
        return { executionContextId: 1 };
      case 'DOM.resolveNode':
        return { object: { objectId: String(p.backendNodeId) } };
      case 'DOM.focus':
        node(p.backendNodeId)?.focus();
        return {};
      case 'DOM.getContentQuads': {
        const r = node(p.backendNodeId)?.rect as Rect;
        const [right, bottom] = [r.left + r.width, r.top + r.height];
        return { quads: [[r.left, r.top, right, r.top, right, bottom, r.left, bottom]] };
      }
      case 'DOM.getNodeForLocation':
        return { backendNodeId: document.elementFromPoint(Number(p.x), Number(p.y))?.nodeId };
      case 'Runtime.evaluate':
        return { result: { value: run(String(p.expression)) } };
      case 'Runtime.callFunctionOn': {
        const args = (p.arguments as { value?: unknown; objectId?: string }[]).map((arg) =>
          arg.objectId === undefined ? arg.value : node(arg.objectId),
        );
        return {
          result: { value: run(String(p.functionDeclaration)).apply(node(p.objectId), args) },
        };
      }
      case 'Input.dispatchMouseEvent': {
        const at = document.elementFromPoint(Number(p.x), Number(p.y));
        if (p.type === 'mousePressed') pressedOn = at;
        if (p.type !== 'mouseReleased') return {};
        did.push(at === pressedOn ? `clicked ${at?.textContent}` : `dropped on ${at?.textContent}`);
        return {};
      }
      case 'Input.dispatchKeyEvent':
        if (p.type !== 'keyUp') did.push(`pressed ${String(p.key)}`);
        return {};
      case 'Input.insertText':
        document.activeElement.value += String(p.text);
        did.push(`typed ${JSON.stringify(p.text)}`);
        given.typed?.(document);
        return {};
      default:
        return {};
    }
  };

  const core = {
    available: true,
    onTab: () => () => undefined,
    onCdp: () => () => undefined,
    onDetached: () => () => undefined,
    listSync: () => [tab],
    engineTab: () => tab,
    get: () => null,
    front: () => null,
    held: () => false,
    agentActing: () => undefined,
    agentDone: () => undefined,
    call: async (method: string, params: Record<string, unknown>) =>
      method === 'cdp'
        ? cdp(String(params.method), (params.params as Record<string, unknown> | null) ?? {})
        : null,
  };
  const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} };
  const strings = new Proxy(
    {},
    {
      get: (_target, key) =>
        /^(verb|submit|send$|delete$|purchase$|account$)/.test(String(key))
          ? String(key)
          : (...args: unknown[]) => args.join(' '),
    },
  );
  const tools = new BrowserTools({
    core: core as unknown as BrowserCore,
    sites: { rule: () => null } as unknown as SiteRules,
    log: log as never,
    strings: () => strings as never,
    signedIn: () => given.signedIn === true,
  });
  const context = {
    grant: { id: 'g1', sessionKey: 'thread:a', label: 'Agent', threadId: 'a' },
    options: parseBrowserOptions({ profile: 'agent:a1', spending: 'ask', ...given.options }),
    signal: new AbortController().signal,
    requestApproval: async (request: ApprovalRequest) => {
      asked.push(request);
      return given.answer?.(request) ?? 'allow';
    },
  };
  /** One tool's call; an element among its arguments goes by its reference. */
  const call = async (name: string, input: Readonly<Record<string, unknown>>): Promise<string> => {
    const tool = tools.definition().tools.find((each) => each.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    const pilot = tools.pilot(tab.id);
    const plain = Object.entries(input).map(([key, value]) => [
      key,
      value instanceof FakeElement ? pilot.refOf(`m:${value.nodeId}`) : value,
    ]);
    const done = await tool.run(Object.fromEntries(plain), context as never);
    const first = typeof done === 'string' ? undefined : done.content[0];
    return typeof done === 'string' ? done : first?.type === 'text' ? first.text : '';
  };
  return { call, document, did, asked };
}
