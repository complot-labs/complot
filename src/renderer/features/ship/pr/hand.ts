import { appMessageStrings } from '../../../../shared/app-message/message';
import type { PullRequestDetail } from '../../../../shared/hosting';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import type { ShipWords } from '../strings';
import { type OpenWork, openWork, workIds, workRequest } from './next';

/** Checks whose log goes along; the rest are named with their address. */
const LOGS = 5;

/**
 * The message that hands work of a pull request to the agent, with the end of
 * each failed check's log read first. Whoever sends it (the card of its tab, a
 * list of threads) sends the same words.
 */
export async function workMessage(
  detail: PullRequestDetail,
  work: OpenWork,
  s: ShipWords,
): Promise<string> {
  const logs = new Map<string, string>();
  await Promise.all(
    work.checks.slice(0, LOGS).map((check) =>
      host
        .call('hosting.checkLog', { repo: detail.repo, checkId: check.id })
        .then((log) => {
          if (log !== null) logs.set(check.id, log.text);
        })
        .catch(() => undefined),
    ),
  );
  return workRequest(detail, work, logs, currentStrings(appMessageStrings), s.someone);
}

/** Everything open on a pull request as that one message; null when nothing is. */
export async function openWorkMessage(
  detail: PullRequestDetail,
  self: string | null,
  s: ShipWords,
): Promise<string | null> {
  const work = openWork(detail, self, new Set());
  return workIds(work).length === 0 ? null : workMessage(detail, work, s);
}
