import { LANGUAGES } from './i18n';
import { choice } from './setting';

export const generalSettings = {
  language: choice(LANGUAGES, 'en'),
};
