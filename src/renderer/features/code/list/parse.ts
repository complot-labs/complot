import type { TaskInput } from '../../../../shared/work';

/**
 * A message read as a list of tasks. With list marks (a dash, a star, a number) each marked line
 * begins a task and what is indented or unmarked under it belongs to it; what stands before the
 * first mark is said to every one of them. Without marks, each line with words is a task.
 */

const MARK = /^[ \t]{0,3}(?:[-*+•]|\d{1,3}[.)])[ \t]+(?=\S)/;
/** A box to tick at the start of a task says nothing to an agent. */
const BOX = /^\[[ xX]?\][ \t]+/;
const TITLE = 120;

const titleOf = (task: string): string => {
  const line = task.trim().split('\n')[0]?.trim() ?? '';
  return line.length > TITLE ? `${line.slice(0, TITLE - 1).trimEnd()}…` : line;
};

export function tasksIn(text: string): TaskInput[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const marked = lines.filter((line) => MARK.test(line)).length;
  if (marked < 2) {
    return lines
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map((line) => ({ text: line, title: titleOf(line) }));
  }
  const before: string[] = [];
  const tasks: string[][] = [];
  for (const line of lines) {
    if (MARK.test(line)) tasks.push([line.replace(MARK, '').replace(BOX, '')]);
    else if (tasks.length === 0) before.push(line);
    else tasks.at(-1)?.push(line);
  }
  const shared = before.join('\n').trim();
  return tasks
    .map((task) => task.join('\n').trim())
    .filter((task) => task !== '')
    .map((task) => ({
      text: shared === '' ? task : `${shared}\n\n${task}`,
      title: titleOf(task),
    }));
}

/** Whether a message reads as a list on its own: marks, or several short lines and nothing else. */
export function readsAsList(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (lines.filter((line) => MARK.test(line)).length >= 2) return true;
  const said = lines.map((line) => line.trim()).filter((line) => line !== '');
  // Prose and pasted code also have lines: a task is a sentence of its own, not a bracket.
  return (
    said.length >= 2 &&
    said.length <= 40 &&
    said.every(
      (line) => line.length <= 240 && /^[\p{L}\d#"'“¿¡(]/u.test(line) && /\p{L}{2}/u.test(line),
    ) &&
    !said.some((line) => /[{};]$|^(?:import|const|let|function|at |diff )/.test(line))
  );
}
