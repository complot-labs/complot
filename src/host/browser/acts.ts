/**
 * What a step on a page does, decided in one place. A tool says what it is about
 * to do (a press, a key, a drop, a choice); the page says what that reaches
 * (`REACHED`, run in the pilot's isolated world); `doneBy` says whether it acts for
 * the person and how. No tool judges by itself, so there is one gate to get right:
 *
 * - A key that activates what has the focus (Enter, Space) is a click on it.
 * - Enter in a field of a form presses the form's own button: it is that button.
 * - Enter in a box where a message is written sends it. A search, a document and a
 *   form of several fields are none of those: there Enter searches or starts a line.
 * - Typing, moving and scrolling do nothing for anyone.
 */
import type { Chord } from './keys';
import {
  asksEverySend,
  type Consequence,
  type ControlFacts,
  classify,
  namedMessage,
  namedSearch,
  namesOf,
  sendsByKey,
  sendsWritten,
  TRASH,
} from './policy';

/** What a tool is about to do on a page. */
export type Step =
  /** Presses something: a click, or the key that is one. */
  | { readonly kind: 'press' }
  | { readonly kind: 'key'; readonly key: string; readonly chord: Chord }
  /** Lets go of something dragged onto it. */
  | { readonly kind: 'drop' }
  /** Takes an option of a list box that acts at once. */
  | { readonly kind: 'choose' };

/** What the page says of an element, for the rules on what may be typed and how. */
export interface ElementKind {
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

/** A field that takes text, as the page describes it. */
export interface TextFacts {
  /** It holds several lines: Enter alone starts one, unless the page sends on it. */
  readonly lines: boolean;
  /** The page marks it as a search (its type, its role, where it stands). */
  readonly search: boolean;
  /** `enterkeyhint`: what the page says Enter does here. */
  readonly hint: string;
  /** Its label, placeholder and other names. */
  readonly names: readonly string[];
  /** Its own marks (id, name, class, `data-*`), lowercased. */
  readonly marks: string;
  /** Other fields that take text in its form; 0 without a form. */
  readonly others: number;
  /** The buttons around it, nearest first, with how many other text fields stand among them. */
  readonly near: readonly { readonly buttons: readonly string[]; readonly others: number }[];
}

/** What a step reaches, as the page says it. */
export interface Reached {
  readonly kind: ElementKind;
  /** It is a frame of another site: which of its controls the step reaches cannot be read here. */
  readonly away: boolean;
  /** What a press on it activates; `null` when it is the page itself. */
  readonly press: ControlFacts | null;
  /** What Enter in it submits: its form, by the button the form would press. */
  readonly enter: ControlFacts | null;
  /** Set when it takes text. */
  readonly text: TextFacts | null;
}

/** What a step does: the control it activates, and what that does for the person. */
export interface Deed {
  readonly facts: ControlFacts;
  readonly consequence: Consequence | null;
}

const NOTHING_NAMED: ControlFacts = { name: '', submits: false, fields: [] };

function press(facts: ControlFacts): Deed {
  return { facts, consequence: classify(facts) };
}

/** What a step does on what it reaches; `null` when it activates nothing (typing, moving). */
export function doneBy(
  step: Step,
  on: Reached,
  at: { readonly origin: string | null; readonly signedIn: boolean },
): Deed | null {
  switch (step.kind) {
    case 'press':
      return on.press === null ? null : press(on.press);
    case 'drop': {
      if (on.press === null) return null;
      const dropped = press(on.press);
      const thrown = namesOf(on.press).some((name) => TRASH.test(name));
      return thrown ? { ...dropped, consequence: 'delete' } : dropped;
    }
    case 'choose': {
      if (on.press === null) return null;
      const chosen = press(on.press);
      // "Security" among the topics of a list changes no account.
      return chosen.consequence === 'account' ? null : chosen;
    }
    case 'key':
      return keyed(step.key, step.chord, on, at);
  }
}

function keyed(
  key: string,
  chord: Chord,
  on: Reached,
  at: { readonly origin: string | null; readonly signedIn: boolean },
): Deed | null {
  switch (chord.key.key) {
    case 'Enter': {
      // Known by the key alone: on a signed-in site, or one that asks every send.
      if (sendsByKey(key, at.origin) && (at.signedIn || asksEverySend(at.origin))) {
        return { facts: on.enter ?? on.press ?? NOTHING_NAMED, consequence: 'send' };
      }
      if (on.text === null) {
        const facts = on.enter ?? on.press;
        return facts === null ? null : press(facts);
      }
      if (writesMessage(on.text, chord)) {
        // Told by the field, and still by what the form's button places or pays.
        const facts = on.enter ?? on.press ?? NOTHING_NAMED;
        return { facts: { ...facts, name: on.press?.name || facts.name }, consequence: 'send' };
      }
      // In several lines Enter starts one; with Control it is how a page submits them.
      if (on.text.lines && !commands(chord)) return null;
      if (on.enter !== null) return press(on.enter);
      return on.press === null || searches(on.text) ? null : press(on.press);
    }
    case ' ':
      return on.text !== null || on.press === null ? null : press(on.press);
    case 'Delete':
    case 'Backspace':
      // Outside a field these delete what is selected: a mail, a file, a drawing.
      return on.text !== null ? null : { facts: on.press ?? NOTHING_NAMED, consequence: 'delete' };
    default:
      return null;
  }
}

const holds = (chord: Chord, ...names: readonly string[]): boolean =>
  names.some((name) => chord.modifiers.includes(name));

/** The chord is a command to the page (Control or Meta held), not text. */
const commands = (chord: Chord): boolean => holds(chord, 'control', 'meta');

/** Keys that only move: the caret, the page, the choice of a control. */
const MOVES = /^(Arrow|Page|Home$|End$)/;

/** Whether a step may go into a frame that cannot be read: only a key that moves. */
export function goesUnread(step: Step): boolean {
  return step.kind === 'key' && MOVES.test(step.chord.key.key);
}

/** The letter of a page's access key (`accesskey`) the chord presses, or `null`. */
export function accessKey(chord: Chord): string | null {
  if (!holds(chord, 'alt') || commands(chord) || [...chord.key.key].length !== 1) return null;
  return chord.key.key.toLowerCase();
}

const searches = (text: TextFacts): boolean => text.search || namedSearch(text.names);

/**
 * Whether Enter sends what is written in a field: a box for a message, told by what the page
 * says of it (its Enter says "send", its name, a control beside it that sends). In a form of
 * several fields Enter starts a line; Control+Enter sends that one too.
 */
export function writesMessage(text: TextFacts, chord: Chord): boolean {
  if (text.lines && holds(chord, 'shift') && !commands(chord)) return false;
  if (text.hint === 'send') return true;
  if (searches(text)) return false;
  const beside = text.near.find((level) => level.buttons.some(sendsWritten));
  if ((beside?.others ?? text.others) > 0 && !commands(chord)) return false;
  return beside !== undefined || namedMessage(text.names, text.marks);
}

// ---- functions run on an element, in the pilot's isolated world

export const ELEMENT_KIND = `function () {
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

/**
 * What a step reaches (`Reached`), read from the page. `how`: `press`, a press in the middle of
 * `this` (with `brief`, one end of a drag: `this` itself, by a short name only); `own`, a key on
 * `this` as if it had the focus; `focus`, a key on what has the focus in the document of `this`;
 * `access`, the control with the access key `more` there.
 * A field's own text is never its name: it may be what was typed into it.
 */
export const REACHED = String.raw`function (how, more) {
  const PUSH = ['submit', 'button', 'image', 'reset'];
  const TICK = ['checkbox', 'radio', 'range', 'color', 'file', 'hidden'];
  const BUTTONS = ['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'checkbox', 'radio'];
  const LINKS = ['link', 'option', 'tab', 'treeitem'];
  const SHORT = 80;
  const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const attr = (n, a) => String((n.getAttribute && n.getAttribute(a)) || '');
  const tidy = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const role = (n) => attr(n, 'role').trim().toLowerCase().split(/\s+/)[0];
  const type = (n) => n.tagName === 'INPUT' || n.tagName === 'BUTTON' ? String(n.type || '').toLowerCase() : '';
  const push = (n) => n.tagName === 'BUTTON' || (n.tagName === 'INPUT' && PUSH.includes(type(n)));
  const tick = (n) => n.tagName === 'INPUT' && TICK.includes(type(n));
  const takesText = (n) => !push(n) && !tick(n) && !n.readOnly && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' ||
    n.isContentEditable === true || ['textbox', 'searchbox'].includes(role(n)));
  const shown = (n) => n.getClientRects().length > 0;
  const all = (root) => {
    const out = [];
    const rest = Array.from(root.children || []);
    while (rest.length > 0 && out.length < 1500) {
      const n = rest.shift();
      out.push(n);
      if (n.shadowRoot) rest.push(...Array.from(n.shadowRoot.children));
      rest.push(...Array.from(n.children || []));
    }
    return out;
  };
  const unique = (list) => list.filter((t, i) => t !== '' && list.indexOf(t) === i);
  const wordsOf = (n) => {
    const root = n.getRootNode ? n.getRootNode() : null;
    const by = attr(n, 'aria-labelledby').split(/\s+/).filter(Boolean).map((id) => {
      const named = root && root.getElementById ? root.getElementById(id) : null;
      return named ? named.innerText || named.textContent : '';
    }).join(' ');
    const label = n.labels && n.labels[0] ? n.labels[0].innerText : '';
    const shows = takesText(n) || n.tagName === 'SELECT' ? '' : n.innerText;
    const said = unique([by, attr(n, 'aria-label'), label, shows, n.tagName === 'INPUT' && (push(n) || n.readOnly) ? n.value : '',
      attr(n, 'title'), attr(n, 'alt'), takesText(n) ? attr(n, 'placeholder') : ''].map(tidy));
    if (said.length > 0) return said;
    // Only a drawing inside: what the drawing is called.
    const inside = takesText(n) ? [] : all(n).slice(0, 60).map((c) => tidy(attr(c, 'aria-label') || attr(c, 'alt') ||
      attr(c, 'title') || (String(c.tagName).toLowerCase() === 'title' ? c.textContent : '')));
    if (inside.some(Boolean)) return unique(inside).slice(0, 4);
    // Inside a component: what the component is called, when that is a name and not a page.
    return root && root.host ? wordsOf(root.host).filter((t) => t.length <= SHORT) : [];
  };
  const marksOf = (n) => n
    ? [attr(n, 'id'), attr(n, 'name'), attr(n, 'class'), attr(n, 'formaction'), attr(n, 'action'), attr(n, 'href'),
        ...Array.from(n.attributes || []).filter((a) => a.name.startsWith('data-')).map((a) => a.value)]
        .filter(Boolean).join(' ')
    : '';
  const iconOf = (n) => [n, ...all(n).slice(0, 3)].map(marksOf).join(' ').toLowerCase().slice(0, 500);
  const fieldsOf = (form) => Array.from(form.elements).slice(0, 100).map((f) =>
    [attr(f, 'autocomplete'), attr(f, 'type'), attr(f, 'name'), attr(f, 'id'), attr(f, 'placeholder'), attr(f, 'aria-label')]
      .filter(Boolean).join(' ').toLowerCase());
  const facts = (said, control, form) => ({
    name: (said[0] || '').slice(0, 200),
    also: said.slice(1).filter((t) => t.length <= SHORT || t === tidy(attr(control, 'aria-label')).slice(0, 200)).slice(0, 6),
    icon: said.length === 0 ? iconOf(control) : '',
    submits: form !== null,
    fields: form ? fieldsOf(form) : [],
    marks: [marksOf(control), marksOf(form || control.form || null)].join(' ').toLowerCase().slice(0, 2000),
  });
  const submitOf = (form) => Array.from(form.elements).find((n) => push(n) && type(n) === 'submit') ||
    all(form).find((n) => push(n) && type(n) === 'image') || null;

  // A press on an element: the nearest control it activates, by all the page calls both. In a
  // field it only puts the caret there: null.
  const pressed = (start, brief) => {
    let control = null;
    let link = false;
    let submit = null;
    for (let n = start, d = 0; n && d < 40; n = up(n), d++) {
      if (!submit && push(n)) submit = n;
      if (control) continue;
      if (n.tagName === 'LABEL' && n.control && push(n.control)) submit = control = n.control;
      else if (push(n) || tick(n) || n.tagName === 'SUMMARY' || BUTTONS.includes(role(n))) control = n;
      else if (n.tagName === 'A' || n.tagName === 'OPTION' || LINKS.includes(role(n))) link = Boolean(control = n);
      else if (takesText(n)) control = n;
    }
    if (!control) {
      // No control of a kind the page names: what shows the hand of one, while it is still small.
      const view = start.ownerDocument.defaultView;
      const hand = (n) => { try { return view.getComputedStyle(n).cursor === 'pointer'; } catch { return false; } };
      control = start;
      if (hand(start)) {
        for (let n = up(start); n && hand(n) && tidy(n.innerText).length <= SHORT; n = up(n)) control = n;
      }
    }
    if (takesText(control)) return null;
    const small = (list) => list.filter((t) => t.length <= SHORT);
    const mine = wordsOf(start);
    const its = control === start ? [] : wordsOf(control);
    let said = link && mine.length > 0 ? mine
      : unique([...small(its), ...mine, tidy(attr(control, 'aria-label')).slice(0, 200)]);
    if (said.length === 0) said = its;
    // A place that holds much (a list, an article) is not named by all it holds; a button is.
    if (brief && !push(control) && !BUTTONS.includes(role(control))) said = small(said);
    const kind = submit ? type(submit) : '';
    return facts(said, control, submit && submit.form && (kind === 'submit' || kind === 'image') ? submit.form : null);
  };

  // What a press in the middle of an element lands on: often something inside it.
  const landing = (el) => {
    const box = Array.from(el.getClientRects()).find((r) => r.width * r.height > 1);
    let hit = null;
    for (let root = el.ownerDocument; box && root; root = hit.shadowRoot) {
      const at = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!at || at === hit) break;
      hit = at;
    }
    // What holds it is no closer to what is pressed than the element itself.
    return hit && !hit.contains(el) ? hit : el;
  };
  // A press on what was asked for, told by where it lands and by what was asked for.
  const landed = (el, hit) => {
    const on = pressed(hit, false);
    const asked = hit === el ? null : pressed(el, false);
    if (!on || !asked) return on;
    const form = on.submits ? on : asked;
    return { ...on, name: on.name || asked.name, also: unique([...on.also, asked.name, ...asked.also]),
      icon: on.icon || asked.icon, submits: form.submits, fields: form.fields, marks: on.marks + ' ' + asked.marks };
  };

  const textOf = (el, form) => {
    const editing = (n) => n.isContentEditable === true && !(up(n) && up(n).isContentEditable === true);
    const fieldsIn = (root) => all(root).filter((n) => n !== el && takesText(n) && !el.contains(n) &&
      (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || editing(n)) && !n.disabled && !n.readOnly &&
      type(n) !== 'search' && role(n) !== 'searchbox' && shown(n)).length;
    let search = type(el) === 'search' || role(el) === 'searchbox' || attr(el, 'enterkeyhint') === 'search';
    const near = [];
    for (let n = up(el), d = 0; n && d < 40; n = up(n), d++) {
      if (role(n) === 'search' || n.tagName === 'SEARCH') search = true;
    }
    for (let n = up(el), d = 0; n && d < 6 && n.tagName !== 'BODY'; n = up(n), d++) {
      const buttons = all(n).filter((b) => (push(b) || role(b) === 'button') && shown(b)).slice(0, 40)
        .map((b) => (wordsOf(b)[0] || iconOf(b)).slice(0, 60));
      if (buttons.length > 0) near.push({ buttons, others: fieldsIn(n) });
      if (['FORM', 'MAIN', 'DIALOG'].includes(n.tagName) || ['main', 'dialog', 'form'].includes(role(n))) break;
    }
    return {
      lines: el.tagName !== 'INPUT',
      search,
      hint: attr(el, 'enterkeyhint').toLowerCase(),
      names: unique([...wordsOf(el), tidy(attr(el, 'data-placeholder')), tidy(attr(el, 'aria-placeholder'))]).map((t) => t.slice(0, 200)),
      marks: marksOf(el).toLowerCase().slice(0, 500),
      others: form ? fieldsIn(form) : 0,
      near,
    };
  };

  const focusIn = (doc) => {
    let el = doc.activeElement;
    for (let d = 0; el && d < 20; d++) {
      let inner = el.shadowRoot || null;
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try { inner = el.contentDocument; } catch { inner = null; }
      }
      if (!inner || !inner.activeElement) break;
      el = inner.activeElement;
    }
    return el || doc.body;
  };

  const doc = this.nodeType === 9 ? this : this.ownerDocument;
  let el = this.nodeType === 1 ? this : this.parentElement;
  if (how === 'focus') el = focusIn(doc);
  if (how === 'access') {
    el = Array.from(doc.querySelectorAll('[accesskey]'))
      .find((n) => attr(n, 'accesskey').toLowerCase().split(/\s+/).includes(more)) || null;
  }
  const brief = more === 'brief';
  const hit = how === 'press' && !brief ? landing(el) : el;
  const kind = (${ELEMENT_KIND}).call(el || { nodeType: 0, parentElement: null });
  const nothing = { kind, away: false, press: null, enter: null, text: null };
  if (!el || (['BODY', 'HTML'].includes(el.tagName) && el.isContentEditable !== true)) return nothing;
  if (['IFRAME', 'FRAME', 'OBJECT', 'EMBED'].includes(hit.tagName)) return { ...nothing, away: true };
  if (how === 'press') return { ...nothing, press: brief ? pressed(el, true) : landed(el, hit) };
  if (how === 'access') return { ...nothing, press: pressed(el, false) };
  if (!takesText(el)) {
    // A menu that keeps the focus and marks which of its items a key takes.
    const root = el.getRootNode ? el.getRootNode() : doc;
    const active = attr(el, 'aria-activedescendant');
    const item = active && root.getElementById ? root.getElementById(active) : null;
    const press = pressed(item || el, true);
    const button = el.form ? submitOf(el.form) : null;
    const enter = el.tagName === 'INPUT' && !push(el) && el.form ? facts(wordsOf(button || el), button || el, el.form) : null;
    return { ...nothing, press, enter };
  }
  while (el.isContentEditable === true && up(el) && up(el).isContentEditable === true) el = up(el);
  let form = el.form || null;
  for (let n = up(el), d = 0; !form && n && d < 40; n = up(n), d++) if (n.tagName === 'FORM') form = n;
  const button = form ? submitOf(form) : null;
  const own = facts(wordsOf(el), el, null);
  const by = button ? wordsOf(button) : [];
  return {
    ...nothing,
    press: own,
    enter: form ? facts(by.length > 0 ? by : [own.name, ...own.also], button || el, form) : null,
    text: textOf(el, form),
  };
}`;

/**
 * Chooses options in a list box by their text or value; with `apply` false only says what it
 * would choose, and whether the choice acts at once: the page submits on it, or the list stands
 * in no form that a button submits.
 */
export const SELECT_OPTIONS = String.raw`function (wanted, apply) {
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
  const selected = picked.map((o) => o.label);
  if (!apply) {
    const submits = /submit/i.test(this.getAttribute('onchange') || '');
    const button = this.form && Array.from(this.form.elements).some((n) =>
      (n.tagName === 'BUTTON' || n.tagName === 'INPUT') && n.type === 'submit');
    return { selected, atOnce: submits || !button };
  }
  for (const o of options) o.selected = picked.includes(o);
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { selected, atOnce: false };
}`;
