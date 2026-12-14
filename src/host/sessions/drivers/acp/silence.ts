/**
 * How long a turn of an agent-protocol tool may go without a sign of life.
 *
 * A sign is anything the tool sends for the session (an update, a request).
 * A tool call in flight (a long command, a build) and a question waiting for
 * the person are never silence. After `noticeMs` the conversation says so in
 * one quiet line and goes on waiting: the person has Stop. A turn nobody is
 * watching (`TurnInput.unattended`) that stays silent for `endMs` is ended as
 * failed, so the agent's queue moves.
 */

export const SILENCE_NOTICE_MS = 90_000;
export const SILENCE_END_MS = 5 * 60_000;

export interface SilenceTimes {
  readonly noticeMs: number;
  readonly endMs: number;
}

/**
 * The times in effect. Test switch (main never forwards `COMPLOT_TEST_*` to a
 * packaged build): `COMPLOT_TEST_SILENCE_MS`, "<notice>,<end>" in
 * milliseconds, both above zero and the end not before the notice.
 */
export function silenceTimes(env: NodeJS.ProcessEnv = process.env): SilenceTimes {
  const raw = env.COMPLOT_TEST_SILENCE_MS;
  if (raw !== undefined) {
    const [notice, end] = raw.split(',').map((part) => Number(part.trim()));
    if (
      notice !== undefined &&
      end !== undefined &&
      Number.isInteger(notice) &&
      Number.isInteger(end) &&
      notice > 0 &&
      end >= notice
    ) {
      return { noticeMs: notice, endMs: end };
    }
  }
  return { noticeMs: SILENCE_NOTICE_MS, endMs: SILENCE_END_MS };
}
