import type { Terminal } from '@xterm/xterm';

/**
 * The host's emulator already answers the shell's queries (device
 * attributes, cursor position, mode and setting reports, colors), so a shell
 * gets one answer even with no window open. The view must not answer them a
 * second time: these handlers take the queries before xterm would reply.
 */
export function silenceQueries(term: Terminal): () => void {
  const handled = () => true;
  const disposables = [
    // Device attributes: primary, secondary, tertiary.
    term.parser.registerCsiHandler({ final: 'c' }, handled),
    term.parser.registerCsiHandler({ prefix: '>', final: 'c' }, handled),
    term.parser.registerCsiHandler({ prefix: '=', final: 'c' }, handled),
    // Status and cursor position reports.
    term.parser.registerCsiHandler({ final: 'n' }, handled),
    term.parser.registerCsiHandler({ prefix: '?', final: 'n' }, handled),
    // Mode reports (DECRQM).
    term.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, handled),
    term.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, handled),
    // Terminal version.
    term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, handled),
    // Setting reports (DECRQSS).
    term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, handled),
    // Color queries: answered by the host; color changes still apply here.
    ...[4, 10, 11, 12, 17, 19].map((code) =>
      term.parser.registerOscHandler(code, (data) => data.includes('?')),
    ),
  ];
  return () => {
    for (const disposable of disposables) disposable.dispose();
  };
}
