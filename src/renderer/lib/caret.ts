/** What the question needs of the focused element; an `HTMLElement` fits. */
export interface Focused {
  readonly tagName: string;
  readonly isContentEditable: boolean;
}

const FIELDS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** True for an element a person types or picks in. */
export function isField(element: Focused | null): boolean {
  return element !== null && (element.isContentEditable || FIELDS.has(element.tagName));
}

/**
 * True while the caret stands in a field outside `own`. A courtesy focus (the
 * message box taking the caret when a thread opens, or when its tool becomes
 * ready) leaves it there: a field a person went to is theirs, and an empty
 * search field that loses the caret closes under their hands.
 */
export function caretIsElsewhere(own: Element | null): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (own?.contains(active) === true) return false;
  return isField(active);
}
