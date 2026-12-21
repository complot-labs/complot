/** A row, or the list's own frame, as the browser measures it. */
interface Band {
  readonly top: number;
  readonly bottom: number;
}

/** Whether a row shows inside the list's frame. A row that is not displayed measures nothing. */
export function shows(row: Band, frame: Band): boolean {
  return row.bottom > row.top && row.bottom > frame.top && row.top < frame.bottom;
}

/** The threads whose rows the person can see in the Code sidebar now, and the one that is open. */
export function threadsOnScreen(openId: string | null): string[] {
  const ids = new Set<string>(openId === null ? [] : [openId]);
  const frame = { top: 0, bottom: window.innerHeight };
  for (const row of document.querySelectorAll<HTMLElement>('.code-row[data-thread]')) {
    const id = row.dataset.thread;
    if (id !== undefined && shows(row.getBoundingClientRect(), frame)) ids.add(id);
  }
  return [...ids];
}
