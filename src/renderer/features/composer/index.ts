/**
 * The composer: the editor and the row of controls under it, built from what
 * a thread's tool reports. Everything a screen needs is exported here.
 *
 *   import { Composer, type ComposerHandle } from '../composer';
 */

export { ChatDrop } from './ChatDrop';
export { Composer, type ComposerProps } from './Composer';
export { ContextStrip, ProjectControl, ProjectMenu, WorkspaceMenu } from './ContextStrip';
export { AccessControl, type AccessControlProps } from './controls/AccessControl';
export type { AddRun } from './controls/ControlsRow';
export { ModelControl, type ModelControlProps } from './controls/ModelControl';
export {
  type ControlSets,
  modelName,
  type RowLevel,
  splitControls,
  unrestrictedGrants,
} from './controls/model';
export type { ControlScope } from './controls/parts';
export { messageDraft } from './editing';
export { editorIn } from './editor/core';
export { parseDraft } from './editor/draft';
export type { ComposerPlace } from './PlaceRow';
export type {
  AttachSource,
  BranchOption,
  ComposerChip,
  ComposerCommand,
  ComposerDraft,
  ComposerHandle,
  ComposerMessage,
  ContextStripProps,
  FileChip,
  FileHit,
  FileSearch,
  ImageChip,
  ListSource,
  MentionChip,
  ProjectOption,
  ProviderPick,
  StoredImage,
  TextChip,
  WorkspaceChoice,
} from './types';
