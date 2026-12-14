/**
 * The listed services' own logos, as each publishes them (sources and terms:
 * docs/assets.md). Bundled with the app: drawing one asks nothing of the
 * network. `light` is drawn on the light theme and `dark` on the dark one; a
 * service with one file for both backgrounds gives the same file twice. A
 * service missing here has no official file this app may use and gets its
 * initial on a neutral tile.
 */
import atlassianDark from '../../../assets/apps/atlassian-dark.svg';
import atlassianLight from '../../../assets/apps/atlassian-light.svg';
import attioDark from '../../../assets/apps/attio-dark.svg';
import attioLight from '../../../assets/apps/attio-light.svg';
import clickup from '../../../assets/apps/clickup.svg';
import close from '../../../assets/apps/close.svg';
import datadogDark from '../../../assets/apps/datadog-dark.svg';
import datadogLight from '../../../assets/apps/datadog-light.svg';
import exaDark from '../../../assets/apps/exa-dark.svg';
import exaLight from '../../../assets/apps/exa-light.svg';
import fastmailDark from '../../../assets/apps/fastmail-dark.svg';
import fastmailLight from '../../../assets/apps/fastmail-light.png';
import figma from '../../../assets/apps/figma.svg';
import firecrawl from '../../../assets/apps/firecrawl.svg';
import githubDark from '../../../assets/apps/github-dark.svg';
import githubLight from '../../../assets/apps/github-light.svg';
import helpscoutDark from '../../../assets/apps/helpscout-dark.svg';
import helpscoutLight from '../../../assets/apps/helpscout-light.svg';
import huggingface from '../../../assets/apps/huggingface.svg';
import linear from '../../../assets/apps/linear.svg';
import neonDark from '../../../assets/apps/neon-dark.svg';
import neonLight from '../../../assets/apps/neon-light.svg';
import netlifyDark from '../../../assets/apps/netlify-dark.svg';
import netlifyLight from '../../../assets/apps/netlify-light.svg';
import notionDark from '../../../assets/apps/notion-dark.svg';
import notionLight from '../../../assets/apps/notion-light.svg';
import planetscaleDark from '../../../assets/apps/planetscale-dark.svg';
import planetscaleLight from '../../../assets/apps/planetscale-light.svg';
import renderDark from '../../../assets/apps/render-dark.svg';
import renderLight from '../../../assets/apps/render-light.svg';
import resendDark from '../../../assets/apps/resend-dark.svg';
import resendLight from '../../../assets/apps/resend-light.svg';
import sentryDark from '../../../assets/apps/sentry-dark.svg';
import sentryLight from '../../../assets/apps/sentry-light.svg';
import supabase from '../../../assets/apps/supabase.svg';
import todoist from '../../../assets/apps/todoist.svg';
import vercelDark from '../../../assets/apps/vercel-dark.svg';
import vercelLight from '../../../assets/apps/vercel-light.svg';

export interface AppLogo {
  readonly light: string;
  readonly dark: string;
}

const same = (file: string): AppLogo => ({ light: file, dark: file });

export const APP_LOGOS: Readonly<Record<string, AppLogo>> = {
  atlassian: { light: atlassianLight, dark: atlassianDark },
  attio: { light: attioLight, dark: attioDark },
  clickup: same(clickup),
  close: same(close),
  datadog: { light: datadogLight, dark: datadogDark },
  exa: { light: exaLight, dark: exaDark },
  fastmail: { light: fastmailLight, dark: fastmailDark },
  figma: same(figma),
  firecrawl: same(firecrawl),
  github: { light: githubLight, dark: githubDark },
  helpscout: { light: helpscoutLight, dark: helpscoutDark },
  huggingface: same(huggingface),
  linear: same(linear),
  neon: { light: neonLight, dark: neonDark },
  netlify: { light: netlifyLight, dark: netlifyDark },
  notion: { light: notionLight, dark: notionDark },
  planetscale: { light: planetscaleLight, dark: planetscaleDark },
  render: { light: renderLight, dark: renderDark },
  resend: { light: resendLight, dark: resendDark },
  sentry: { light: sentryLight, dark: sentryDark },
  supabase: same(supabase),
  todoist: same(todoist),
  vercel: { light: vercelLight, dark: vercelDark },
};

export function logoOf(service: string | null): AppLogo | null {
  return service === null ? null : (APP_LOGOS[service] ?? null);
}
