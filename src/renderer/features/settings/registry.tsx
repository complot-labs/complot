import { CARDS, PAGES, ROWS } from '../../../shared/settings-schema';
import { settingsSections } from '../../registries/settings-sections';
import { AboutIdentity } from '../about/identity';
import { LicensesControl } from '../about/licenses';
import { type BlockComponent, buildModel, type CustomComponent, type ModelInput } from './model';
import { pageTools } from './page-tools';
import { AccountsPage, AccountsTools } from './pages/accounts';
import {
  AccentControl,
  BackdropControl,
  BackdropPictureControl,
  FontFamilyControl,
  TextSample,
  ThemeControl,
} from './pages/appearance';
import { CodeTools, GitTools, ProjectSettingsBlock, ProjectWorktreesBlock } from './pages/code';
import {
  GithubControl,
  IdentityEmailControl,
  IdentityNameControl,
  WorktreesControl,
} from './pages/git';
import { ExecutablePaths, ModelDefaults, WriterControl } from './pages/models';
import { ShortcutsList, ShortcutsTools } from './pages/shortcuts';
import {
  ArchivedThreadsControl,
  BrowserMemoryControl,
  DataFolderControl,
  DiagnosticsControl,
  LogsFolderControl,
  PrivacyStatement,
  RecentModelsControl,
  ResetAllControl,
  RuntimeControl,
  SettingsFileControl,
  SiteRules,
  VersionControl,
} from './pages/system';
import type { SettingsSection } from './section';
import './data/stores';
import './pages/pages.css';

/** The components of the schema's custom controls, by the names the schema uses. */
export const CONTROLS: Readonly<Record<string, CustomComponent>> = {
  'appearance.theme': ThemeControl,
  'appearance.accent': AccentControl,
  'appearance.fontFamily': FontFamilyControl,
  'appearance.backdrop': BackdropControl,
  'appearance.backdropPicture': BackdropPictureControl,
  'models.writer': WriterControl,
  'git.github': GithubControl,
  'git.identityName': IdentityNameControl,
  'git.identityEmail': IdentityEmailControl,
  'git.worktrees': WorktreesControl,
  'browser.memory': BrowserMemoryControl,
  'privacy.settingsFile': SettingsFileControl,
  'privacy.recentModels': RecentModelsControl,
  'privacy.archivedThreads': ArchivedThreadsControl,
  'advanced.resetAll': ResetAllControl,
  'about.version': VersionControl,
  'about.runtime': RuntimeControl,
  'about.dataFolder': DataFolderControl,
  'about.logsFolder': LogsFolderControl,
  'about.licenses': LicensesControl,
  'about.diagnostics': DiagnosticsControl,
};

/** The components of the schema's cards, by the names the schema uses. */
export const BLOCKS: Readonly<Record<string, BlockComponent>> = {
  'appearance.sample': TextSample,
  'shortcuts.list': ShortcutsList,
  'accounts.tools': AccountsPage,
  'models.defaults': ModelDefaults,
  'models.executables': ExecutablePaths,
  'code.project': ProjectSettingsBlock,
  'git.project': ProjectWorktreesBlock,
  'privacy.statement': PrivacyStatement,
  'privacy.sites': SiteRules,
  'about.identity': AboutIdentity,
};

// What each page puts at the end of its title line.
pageTools.shortcuts = ShortcutsTools;
pageTools.accounts = AccountsTools;
pageTools.code = CodeTools;
pageTools.git = GitTools;

export const modelInput: ModelInput = {
  pages: PAGES,
  cards: CARDS,
  rows: ROWS,
  controls: CONTROLS,
  blocks: BLOCKS,
  sections: Object.values(settingsSections as Record<string, SettingsSection>),
};

/** Everything the dialog shows: the schema and what features registered. */
export const settingsModel = buildModel(modelInput);
