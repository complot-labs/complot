import type { ComposerDraft } from '../composer';

/** Drafts of every conversation field, by `draftKey`: the large view's fields keep theirs here too. */
export const conversationDrafts = new Map<string, ComposerDraft>();
