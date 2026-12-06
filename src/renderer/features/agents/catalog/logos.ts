/**
 * The listed services' own logos, as each publishes them (sources and terms:
 * docs/assets.md). Bundled with the app: drawing one asks nothing of the
 * network. `light` is drawn on the light theme and `dark` on the dark one; a
 * service with one file for both backgrounds gives the same file twice. A
 * service missing here has no official file this app may use and gets its
 * initial on a neutral tile.
 */
import clickup from '../../../assets/apps/clickup.svg';
import fastmailDark from '../../../assets/apps/fastmail-dark.svg';
import fastmailLight from '../../../assets/apps/fastmail-light.png';
import huggingface from '../../../assets/apps/huggingface.svg';
import linear from '../../../assets/apps/linear.svg';
import notionDark from '../../../assets/apps/notion-dark.svg';
import notionLight from '../../../assets/apps/notion-light.svg';
import sentryDark from '../../../assets/apps/sentry-dark.svg';
import sentryLight from '../../../assets/apps/sentry-light.svg';
import supabase from '../../../assets/apps/supabase.svg';
import todoist from '../../../assets/apps/todoist.svg';

export interface AppLogo {
  readonly light: string;
  readonly dark: string;
}

const same = (file: string): AppLogo => ({ light: file, dark: file });

export const APP_LOGOS: Readonly<Record<string, AppLogo>> = {
  fastmail: { light: fastmailLight, dark: fastmailDark },
  linear: same(linear),
  notion: { light: notionLight, dark: notionDark },
  todoist: same(todoist),
  clickup: same(clickup),
  sentry: { light: sentryLight, dark: sentryDark },
  supabase: same(supabase),
  huggingface: same(huggingface),
};

export function logoOf(service: string | null): AppLogo | null {
  return service === null ? null : (APP_LOGOS[service] ?? null);
}
