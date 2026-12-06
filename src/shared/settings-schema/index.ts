/**
 * The Settings schema: pages, cards, rows, their search index and their
 * addresses. See `types.ts` for what a row is.
 */
export {
  isRowId,
  parseSettingsLink,
  parseSettingsRoute,
  SETTINGS_LINK,
  SETTINGS_ROUTE,
  type SettingsTarget,
  settingsLink,
  settingsRoute,
} from './link';
export { GROUP_LABELS, PAGES, pageOf } from './pages';
export { CARDS, ROWS } from './rows';
export {
  buildIndex,
  fold,
  groupHits,
  highlight,
  matchClass,
  pageEntry,
  queryWords,
  type Range,
  resultLines,
  rowEntry,
  type SearchEntry,
  type SearchGroup,
  type SearchHit,
  type SearchIndex,
  search,
} from './search';
export { minutesWords, same, schemaStrings, t } from './strings';
export {
  type CardSpec,
  type ControlSpec,
  isPageId,
  type Keywords,
  type OptionSpec,
  type OptionValue,
  PAGE_GROUPS,
  PAGE_IDS,
  type PageGroup,
  type PageId,
  type PageSpec,
  type RowContext,
  type RowSpec,
  rowKey,
  type Words,
} from './types';
