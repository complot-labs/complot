/**
 * The steppers of one page share a width. A stepper is as wide as its number and its unit
 * ("4,000 characters", "3 messages", "10 min"), so down a page of settings each began at a
 * different place and their minus buttons did not line up. Here the widest is measured and
 * every one takes its width (`--stepper-w`, read by `.ui-stepper`); the room a short one
 * gains goes to its number.
 *
 * Measured again when steppers come and go or their words change (another language).
 */
export function watchSteppers(root: HTMLElement): () => void {
  let asked = false;
  const measure = (): void => {
    asked = false;
    root.style.removeProperty('--stepper-w');
    let widest = 0;
    for (const stepper of root.querySelectorAll<HTMLElement>('.ui-stepper')) {
      // The laid-out width, not the drawn one: a dialog that is still opening is drawn smaller.
      widest = Math.max(widest, Number.parseFloat(getComputedStyle(stepper).width) || 0);
    }
    if (widest > 0) root.style.setProperty('--stepper-w', `${Math.ceil(widest)}px`);
  };
  const ask = (): void => {
    if (asked) return;
    asked = true;
    queueMicrotask(measure);
  };
  const observer = new MutationObserver(ask);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  measure();
  return () => {
    observer.disconnect();
    root.style.removeProperty('--stepper-w');
  };
}
