/**
 * The items of each Code thread that is, or lately was, on screen. The store is the one an
 * agent's conversation draws from too (`thread/items.ts`): one way for both sections.
 */
export {
  currentItems,
  liveTextsOf,
  loadOlder,
  prefetchThreadItems,
  type ThreadItems,
  threadItemsLoaded,
  useThreadItems,
} from '../thread/items';
