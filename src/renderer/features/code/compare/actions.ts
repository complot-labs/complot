/**
 * Sending one request to several tools, and keeping what the person chose
 * from their runs. Each run carries only its own tool's values.
 */
import type { RunGroup } from '../../../../shared/code-groups';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting, setSetting } from '../../../lib/settings';
import { type FirstMessage, leaveModes, rememberControls } from '../actions';
import { choices, codeData, resolveChoices } from '../state';
import { codeStrings } from '../strings';
import { type AddedRun, clearRuns, openGroup, putGroup } from './store';

/**
 * Starts the request of the new-thread screen on its own tool and on every
 * tool added under it, each in a worktree of its own cut from one commit.
 * The screen then shows the group's compare screen.
 */
export async function startGroup(
  message: FirstMessage,
  controls: Readonly<Record<string, string>>,
  added: readonly AddedRun[],
): Promise<RunGroup> {
  const data = codeData.get();
  const resolved = resolveChoices(
    data,
    choices.get(),
    getSetting('code.lastProject'),
    getSetting('code.lastProvider'),
  );
  if (
    resolved.provider === null ||
    resolved.provider.state !== 'ready' ||
    resolved.project === null
  ) {
    throw new Error(currentStrings(codeStrings).noTool);
  }
  const group = await host.call('code.startGroup', {
    projectId: resolved.project.id,
    baseRef: resolved.baseRef,
    runs: [
      { providerId: resolved.provider.id, controls },
      ...added.map((run) => ({ providerId: run.providerId, controls: run.values })),
    ],
    firstMessage: message.text,
    attachments: message.attachments,
  });
  // What each tool was set to is what it starts with next time; the request's own tool last,
  // so a tool chosen twice keeps the values of the request's own row.
  for (const run of added) rememberControls(run.providerId, run.values);
  rememberControls(resolved.provider.id, controls);
  leaveModes(resolved.provider.id);
  void setSetting('code.lastProvider', resolved.provider.id);
  void setSetting('code.lastProject', resolved.project.id);
  clearRuns();
  putGroup(group);
  openGroup(group.id);
  return group;
}
