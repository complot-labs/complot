/**
 * What a phone's press asks of a page, run in the app's own world of it: a page's script neither
 * sees it nor answers for it. What comes back is still the page's to shape, and is read as such
 * (`fieldOf` in `screens.ts`).
 */

export type FoundField =
  | {
      readonly kind: 'text';
      readonly keyboard: 'text' | 'decimal' | 'numeric' | 'tel' | 'email' | 'url' | 'search';
      readonly multiline: boolean;
      readonly secret: boolean;
    }
  | { readonly kind: 'list'; readonly options: readonly string[]; readonly chosen: number }
  /** A date, a time, a colour: its picker would open on the computer. */
  | { readonly kind: 'picker' }
  /** The point is not on the page. */
  | { readonly kind: 'outside' };

/** What an element is to a phone's keyboard. */
const FIELD_OF = `function (el) {
  if (!el || el.disabled) return null;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return el.readOnly ? null : { kind: 'text', keyboard: 'text', multiline: true, secret: false };
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    if (['date', 'time', 'month', 'week', 'datetime-local'].includes(type)) return el.readOnly ? null : { kind: 'picker' };
    const boards = { text: 'text', search: 'search', email: 'email', url: 'url', tel: 'tel', number: 'decimal', password: 'text' };
    if (el.readOnly || !(type in boards)) return null;
    const code = /one-time-code|cc-csc/.test(String(el.getAttribute('autocomplete') || ''));
    const mode = String(el.getAttribute('inputmode') || '').toLowerCase();
    const keyboard = ['decimal', 'numeric', 'tel', 'email', 'url', 'search'].includes(mode) ? mode : boards[type];
    return { kind: 'text', keyboard, multiline: false, secret: type === 'password' || code };
  }
  return el.isContentEditable ? { kind: 'text', keyboard: 'text', multiline: true, secret: false } : null;
}`;

/**
 * What stands at a point before it is pressed: a list, which the page would open in a window of
 * its own on the computer, and is kept to be answered; a picker, which gets the keyboard without
 * a press for the same reason; null for all else.
 */
export const FIELD_AT = `function (x, y, most) {
  if (!(x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)) return { kind: 'outside' };
  let el = document.elementFromPoint(x, y);
  for (let depth = 0; el && depth < 8; depth++) {
    let inside = el.shadowRoot;
    if (el.tagName === 'IFRAME') {
      try { inside = el.contentDocument; } catch { inside = null; }
      if (inside) {
        const r = el.getBoundingClientRect();
        x -= r.left + el.clientLeft;
        y -= r.top + el.clientTop;
      }
    }
    const next = inside ? inside.elementFromPoint(x, y) : null;
    if (!next || next === el) break;
    el = next;
  }
  if (!el) return null;
  const label = el.closest('label');
  const own = el.closest('select, input') || (label && label.control) || null;
  if (!own || own.disabled) return null;
  if (own.tagName === 'SELECT' && !own.multiple && own.size <= 1) {
    globalThis.phoneList = own;
    own.focus();
    return { kind: 'list', options: Array.from(own.options).slice(0, most).map((o) => String(o.label || o.text)), chosen: own.selectedIndex };
  }
  if (own.tagName !== 'INPUT') return null;
  if (own.type === 'color') return { kind: 'picker' };
  if (!['date', 'time', 'month', 'week', 'datetime-local'].includes(own.type)) return null;
  own.focus();
  return { kind: 'picker' };
}`;

/** The field that has the keyboard, in this frame or one of the same site inside it. */
export const FIELD_NOW = `function () {
  let el = document.activeElement;
  for (let depth = 0; el && depth < 8; depth++) {
    let inside = el.shadowRoot;
    if (el.tagName === 'IFRAME') { try { inside = el.contentDocument; } catch { inside = null; } }
    if (!inside || !inside.activeElement) break;
    el = inside.activeElement;
  }
  return (${FIELD_OF})(el);
}`;

/** One option of the list pressed last, as the person's own choice of it. */
export const CHOOSE = `function (index) {
  const list = globalThis.phoneList;
  if (!list || !list.isConnected || list.disabled) return false;
  const option = list.options[index];
  if (!option || option.disabled) return false;
  if (list.selectedIndex !== index) {
    list.selectedIndex = index;
    list.dispatchEvent(new Event('input', { bubbles: true }));
    list.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}`;
