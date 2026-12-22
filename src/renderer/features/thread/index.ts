/**
 * The thread kit: everything the conversation is drawn with. Components take
 * data (the shapes of `shared/sessions`) and callbacks; none of them talks to
 * the host. See `docs/design.md` §5.4 and §5.6.
 */
import './thread.css';
import './subagents.css';
import './media/media.css';

export { CodeBlock, type CodeBlockProps } from './CodeBlock';
export type { NoticeChoice, ThreadActions } from './context';
export {
  EmptyThread,
  type EmptyThreadProps,
  ThreadStage,
  type ThreadStageProps,
  type ThreadSuggestion,
} from './EmptyThread';
export { LapsedCard, type LapsedCardProps } from './LapsedCard';
export {
  createLiveTexts,
  LiveTextContext,
  type LiveTextStore,
  type LiveTexts,
  withLiveTexts,
} from './live';
export type { FileRef } from './markdown/paths';
export { FileCard, type FileCardProps, fileGlyph, sizeWords } from './media/FileCard';
export { CallMedia, GroupMedia, TurnMedia } from './media/Parts';
export { MediaThumb, type MediaThumbProps } from './media/Thumb';
export { MediaViewer, type MediaViewerProps, type ViewerEntry } from './media/Viewer';
export { MediaViewerProvider, showInViewer, useOpenInViewer } from './media/viewer-context';
export { buildRows, type RequestItem, type TimelineRow, type WorkNode } from './model';
export { NoticeGroup, type NoticeGroupProps, NoticeLine, type NoticeLineProps } from './Notice';
export { Prose, type ProseProps } from './Prose';
export { ImageViewer, type ImageViewerProps } from './ProseImage';
export { RequestCard, type RequestCardProps, SettledRequest } from './RequestCard';
export { ThreadScope, type ThreadScopeProps } from './Scope';
export { StatusLine, type StatusLineProps } from './StatusLine';
export {
  SubagentFrame,
  type SubagentFrameProps,
  SubagentsChip,
  type SubagentsChipProps,
} from './Subagents';
export {
  forgetThreadScroll,
  Timeline,
  type TimelineProps,
  type TimelineRowInfo,
} from './Timeline';
export { TurnFooter, type TurnFooterProps } from './TurnFooter';
export { UserAttachments, UserMessage, type UserMessageProps } from './UserMessage';
export { showCard, useCardAway, WaitingChip, type WaitingChipProps } from './Waiting';
export {
  WorkGroup,
  type WorkGroupProps,
  WorkingRow,
  type WorkingRowProps,
  WorkRow,
  type WorkRowProps,
} from './Work';
