/**
 * The thread kit: everything the conversation is drawn with. Components take
 * data (the shapes of `shared/sessions`) and callbacks; none of them talks to
 * the host. See `docs/design.md` §5.4 and §5.6.
 */
import './thread.css';

export { CodeBlock, type CodeBlockProps } from './CodeBlock';
export type { NoticeChoice, ThreadActions } from './context';
export {
  EmptyThread,
  type EmptyThreadProps,
  ThreadStage,
  type ThreadStageProps,
  type ThreadSuggestion,
} from './EmptyThread';
export type { FileRef } from './markdown/paths';
export { buildRows, type TimelineRow, type WorkNode } from './model';
export { NoticeGroup, type NoticeGroupProps, NoticeLine, type NoticeLineProps } from './Notice';
export { Prose, type ProseProps } from './Prose';
export { ImageViewer, type ImageViewerProps } from './ProseImage';
export { RequestCard, type RequestCardProps } from './RequestCard';
export { ThreadScope, type ThreadScopeProps } from './Scope';
export { StatusLine, type StatusLineProps } from './StatusLine';
export {
  forgetThreadScroll,
  Timeline,
  type TimelineProps,
  type TimelineRowInfo,
} from './Timeline';
export { TurnFooter, type TurnFooterProps } from './TurnFooter';
export { UserMessage, type UserMessageProps } from './UserMessage';
export {
  WorkGroup,
  type WorkGroupProps,
  WorkingRow,
  type WorkingRowProps,
  WorkRow,
  type WorkRowProps,
} from './Work';
