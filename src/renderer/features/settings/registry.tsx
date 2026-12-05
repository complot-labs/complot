import { CARDS, PAGES, ROWS } from '../../../shared/settings-schema';
import { settingsSections } from '../../registries/settings-sections';
import { type BlockComponent, buildModel, type CustomComponent, type ModelInput } from './model';
import {
  AccentControl,
  BackdropControl,
  BackdropPictureControl,
  FontFamilyControl,
  TextSample,
  ThemeControl,
} from './pages/appearance';
import type { SettingsSection } from './section';
import './pages/pages.css';

/** The components of the schema's custom controls, by the names the schema uses. */
export const CONTROLS: Readonly<Record<string, CustomComponent>> = {
  'appearance.theme': ThemeControl,
  'appearance.accent': AccentControl,
  'appearance.fontFamily': FontFamilyControl,
  'appearance.backdrop': BackdropControl,
  'appearance.backdropPicture': BackdropPictureControl,
};

/** The components of the schema's cards, by the names the schema uses. */
export const BLOCKS: Readonly<Record<string, BlockComponent>> = {
  'appearance.sample': TextSample,
};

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
