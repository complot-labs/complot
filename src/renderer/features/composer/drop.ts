/**
 * What counts as files dropped on a chat. Only files from outside the window: dragged text, a
 * tab of the app's browser, a project or an agent of a sidebar are drags of the window itself,
 * and so is a picture of the thread (Chromium hands a dragged picture over as a file too).
 */

/** The data a drag carries that says it holds files from the system. */
const FILES = 'Files';

/** Whether a drag over a chat is files to attach: files, and not a drag that began in the window. */
export function isFileDrag(types: readonly string[], fromWindow: boolean): boolean {
  return !fromWindow && types.includes(FILES);
}

let fromWindow = false;
let watching = false;

/**
 * Follows the drags that begin in this window. A drag that began here says so until it ends; the
 * pointer moving again also means it has ended (no pointer event reaches the page during a drag),
 * should its end never reach the page (its source was taken away while it moved).
 */
export function watchWindowDrags(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  const begun = (): void => {
    fromWindow = true;
  };
  const ended = (): void => {
    fromWindow = false;
  };
  document.addEventListener('dragstart', begun, true);
  document.addEventListener('dragend', ended, true);
  document.addEventListener('pointermove', ended, { capture: true, passive: true });
  document.addEventListener('pointerdown', ended, { capture: true, passive: true });
}

/** Whether the drag under way began in this window. */
export function dragFromWindow(): boolean {
  return fromWindow;
}
