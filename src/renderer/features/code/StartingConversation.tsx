import { useCallback, useMemo } from 'react';
import { useSetting } from '../../lib/settings';
import { Timeline, type TimelineRow, type TimelineRowInfo, WorkingRow } from '../thread';
import { imageSource } from './images';
import { startedItem } from './prep';
import type { Starting } from './state';

export interface StartingConversationProps {
  readonly begun: Starting;
  /** What is being done, in the words the thread's first line will use. */
  readonly activity: string;
}

/**
 * The first message of a thread the host is still making: where it will stay, over the line that
 * says work began. The thread's own conversation takes its place, with the same item in it.
 */
export function StartingConversation({ begun, activity }: StartingConversationProps) {
  const everyStep = useSetting('sessions.showSteps');
  const items = useMemo(() => [startedItem(begun)], [begun]);
  const renderRow = useCallback(
    (row: TimelineRow, info: TimelineRowInfo) =>
      row.kind === 'working' ? (
        <div className="code-steps" role="status">
          <div className="code-step" data-state="running">
            <WorkingRow since={begun.at} activity={activity} />
          </div>
        </div>
      ) : (
        info.content
      ),
    [begun, activity],
  );
  return (
    <Timeline
      threadId={begun.ids.itemId}
      items={items}
      running
      foldSteps={!everyStep}
      renderRow={renderRow}
      imageSrc={(path) => imageSource(null, path)}
    />
  );
}
