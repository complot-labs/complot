/**
 * Takes the person to one of the tool's own controls inside `scope` (the agent's details or the
 * new-agent form): brought into view, focused, and its row pulsed twice as Settings does when it
 * lands on a row. `false` when the control is not there.
 */
export function landOnControl(scope: Element | null, controlId: string): boolean {
  const control =
    scope?.querySelector<HTMLElement>(`[data-control="${CSS.escape(controlId)}"]`) ?? null;
  if (control === null) return false;
  const row = control.closest<HTMLElement>('.ui-settings-row');
  (row ?? control).scrollIntoView({ block: 'center' });
  control.focus({ preventScroll: true });
  if (row !== null) {
    row.removeAttribute('data-pulse');
    // Reading the box restarts the animation when the same row is asked for again.
    void row.offsetWidth;
    row.setAttribute('data-pulse', '');
    row.addEventListener('animationend', () => row.removeAttribute('data-pulse'), { once: true });
  }
  return true;
}
