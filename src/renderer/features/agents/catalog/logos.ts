/**
 * The listed services' own logos, as each publishes them (sources and terms:
 * docs/assets.md). Bundled with the app: drawing one asks nothing of the
 * network. `light` is drawn on the light theme and `dark` on the dark one; a
 * service with one file for both backgrounds gives the same file twice.
 * `fit` is how much of the tile the file's box takes, set by eye: an app icon
 * with its own background fills the tile and is cut by its corners, a bare
 * mark sits inside it. A service missing here serves no usable mark of its
 * own and gets its letters on a neutral tile.
 */
import airtable from '../../../assets/apps/airtable.png';
import amplitude from '../../../assets/apps/amplitude.png';
import apify from '../../../assets/apps/apify.svg';
import apollo from '../../../assets/apps/apollo.png';
import asana from '../../../assets/apps/asana.png';
import atlassianDark from '../../../assets/apps/atlassian-dark.svg';
import atlassianLight from '../../../assets/apps/atlassian-light.svg';
import attioDark from '../../../assets/apps/attio-dark.svg';
import attioLight from '../../../assets/apps/attio-light.svg';
import boxMark from '../../../assets/apps/box.png';
import brevo from '../../../assets/apps/brevo.svg';
import buffer from '../../../assets/apps/buffer.png';
import calendly from '../../../assets/apps/calendly.svg';
import clerk from '../../../assets/apps/clerk.svg';
import clickup from '../../../assets/apps/clickup.svg';
import close from '../../../assets/apps/close.svg';
import cloudflare from '../../../assets/apps/cloudflare.svg';
import composio from '../../../assets/apps/composio.svg';
import context7 from '../../../assets/apps/context7.png';
import customerio from '../../../assets/apps/customerio.svg';
import datadogDark from '../../../assets/apps/datadog-dark.svg';
import datadogLight from '../../../assets/apps/datadog-light.svg';
import discord from '../../../assets/apps/discord.svg';
import dropbox from '../../../assets/apps/dropbox.svg';
import exaDark from '../../../assets/apps/exa-dark.svg';
import exaLight from '../../../assets/apps/exa-light.svg';
import fastmailDark from '../../../assets/apps/fastmail-dark.svg';
import fastmailLight from '../../../assets/apps/fastmail-light.png';
import figma from '../../../assets/apps/figma.svg';
import firecrawl from '../../../assets/apps/firecrawl.svg';
import fireflies from '../../../assets/apps/fireflies.png';
import freshdesk from '../../../assets/apps/freshdesk.svg';
import githubDark from '../../../assets/apps/github-dark.svg';
import githubLight from '../../../assets/apps/github-light.svg';
import gitlab from '../../../assets/apps/gitlab.png';
import gmail from '../../../assets/apps/gmail.svg';
import googleAds from '../../../assets/apps/google-ads.svg';
import googleAnalytics from '../../../assets/apps/google-analytics.svg';
import googleCalendar from '../../../assets/apps/google-calendar.svg';
import googleDrive from '../../../assets/apps/google-drive.svg';
import googleSheets from '../../../assets/apps/google-sheets.svg';
import grafana from '../../../assets/apps/grafana.svg';
import granola from '../../../assets/apps/granola.png';
import helpscoutDark from '../../../assets/apps/helpscout-dark.svg';
import helpscoutLight from '../../../assets/apps/helpscout-light.svg';
import hubspot from '../../../assets/apps/hubspot.png';
import huggingface from '../../../assets/apps/huggingface.svg';
import intercomDark from '../../../assets/apps/intercom-dark.svg';
import intercomLight from '../../../assets/apps/intercom-light.svg';
import jotform from '../../../assets/apps/jotform.png';
import kit from '../../../assets/apps/kit.png';
import klaviyo from '../../../assets/apps/klaviyo.png';
import linear from '../../../assets/apps/linear.svg';
import make from '../../../assets/apps/make.png';
import mercadolibre from '../../../assets/apps/mercadolibre.png';
import mercadopago from '../../../assets/apps/mercadopago.svg';
import metaAds from '../../../assets/apps/meta-ads.svg';
import miro from '../../../assets/apps/miro.png';
import mixpanel from '../../../assets/apps/mixpanel.png';
import monday from '../../../assets/apps/monday.png';
import neonDark from '../../../assets/apps/neon-dark.svg';
import neonLight from '../../../assets/apps/neon-light.svg';
import netlifyDark from '../../../assets/apps/netlify-dark.svg';
import netlifyLight from '../../../assets/apps/netlify-light.svg';
import notionDark from '../../../assets/apps/notion-dark.svg';
import notionLight from '../../../assets/apps/notion-light.svg';
import outlook from '../../../assets/apps/outlook.png';
import paypal from '../../../assets/apps/paypal.png';
import pipedrive from '../../../assets/apps/pipedrive.png';
import planetscaleDark from '../../../assets/apps/planetscale-dark.svg';
import planetscaleLight from '../../../assets/apps/planetscale-light.svg';
import posthog from '../../../assets/apps/posthog.svg';
import postman from '../../../assets/apps/postman.png';
import prisma from '../../../assets/apps/prisma.svg';
import quickbooks from '../../../assets/apps/quickbooks.png';
import razorpay from '../../../assets/apps/razorpay.png';
import renderDark from '../../../assets/apps/render-dark.svg';
import renderLight from '../../../assets/apps/render-light.svg';
import resendDark from '../../../assets/apps/resend-dark.svg';
import resendLight from '../../../assets/apps/resend-light.svg';
import searchConsole from '../../../assets/apps/search-console.svg';
import semrush from '../../../assets/apps/semrush.svg';
import sentryDark from '../../../assets/apps/sentry-dark.svg';
import sentryLight from '../../../assets/apps/sentry-light.svg';
import shopify from '../../../assets/apps/shopify.svg';
import similarweb from '../../../assets/apps/similarweb.png';
import slack from '../../../assets/apps/slack.svg';
import smartsheet from '../../../assets/apps/smartsheet.png';
import stripe from '../../../assets/apps/stripe.svg';
import supabase from '../../../assets/apps/supabase.svg';
import teams from '../../../assets/apps/teams.png';
import tiendanubeDark from '../../../assets/apps/tiendanube-dark.svg';
import tiendanubeLight from '../../../assets/apps/tiendanube-light.svg';
import todoist from '../../../assets/apps/todoist.svg';
import typeform from '../../../assets/apps/typeform.png';
import vercelDark from '../../../assets/apps/vercel-dark.svg';
import vercelLight from '../../../assets/apps/vercel-light.svg';
import webflow from '../../../assets/apps/webflow.png';
import whatsapp from '../../../assets/apps/whatsapp.svg';
import wix from '../../../assets/apps/wix.png';
import x from '../../../assets/apps/x.png';
import xero from '../../../assets/apps/xero.svg';
import zapier from '../../../assets/apps/zapier.png';
import zendesk from '../../../assets/apps/zendesk.png';
import zoom from '../../../assets/apps/zoom.png';

export interface AppLogo {
  readonly light: string;
  readonly dark: string;
  /** The share of the tile the file's box takes. */
  readonly fit: number;
}

const same = (file: string, fit = 1): AppLogo => ({ light: file, dark: file, fit });
const pair = (light: string, dark: string, fit = 1): AppLogo => ({ light, dark, fit });

export const APP_LOGOS: Readonly<Record<string, AppLogo>> = {
  airtable: same(airtable),
  amplitude: same(amplitude),
  apify: same(apify),
  apollo: same(apollo),
  asana: same(asana, 0.7),
  atlassian: pair(atlassianLight, atlassianDark, 0.64),
  attio: pair(attioLight, attioDark, 0.6),
  box: same(boxMark),
  brevo: same(brevo),
  buffer: same(buffer),
  calendly: same(calendly),
  clerk: same(clerk, 0.7),
  clickup: same(clickup, 0.64),
  close: same(close, 0.72),
  cloudflare: same(cloudflare, 0.76),
  composio: same(composio, 0.7),
  context7: same(context7),
  customerio: same(customerio),
  datadog: pair(datadogLight, datadogDark, 0.72),
  discord: same(discord, 0.72),
  dropbox: same(dropbox),
  exa: pair(exaLight, exaDark, 0.6),
  fastmail: pair(fastmailLight, fastmailDark),
  figma: same(figma, 1.1),
  firecrawl: same(firecrawl, 0.64),
  fireflies: same(fireflies),
  freshdesk: same(freshdesk, 0.86),
  github: pair(githubLight, githubDark, 0.64),
  gitlab: same(gitlab, 0.8),
  gmail: same(gmail, 0.72),
  'google-ads': same(googleAds, 0.72),
  'google-analytics': same(googleAnalytics, 0.72),
  'google-calendar': same(googleCalendar, 0.72),
  'google-drive': same(googleDrive, 0.72),
  'google-sheets': same(googleSheets, 0.72),
  grafana: same(grafana, 0.72),
  granola: same(granola),
  helpscout: pair(helpscoutLight, helpscoutDark, 0.6),
  hubspot: same(hubspot),
  huggingface: same(huggingface, 0.72),
  intercom: pair(intercomLight, intercomDark, 0.64),
  jotform: same(jotform),
  kit: same(kit),
  klaviyo: same(klaviyo),
  linear: same(linear),
  make: same(make, 0.9),
  mercadolibre: same(mercadolibre),
  mercadopago: same(mercadopago, 0.9),
  'meta-ads': same(metaAds, 0.72),
  miro: same(miro),
  mixpanel: same(mixpanel),
  monday: same(monday),
  neon: pair(neonLight, neonDark, 0.6),
  netlify: pair(netlifyLight, netlifyDark, 0.64),
  notion: pair(notionLight, notionDark, 0.72),
  outlook: same(outlook),
  paypal: same(paypal, 0.7),
  pipedrive: same(pipedrive),
  planetscale: pair(planetscaleLight, planetscaleDark, 0.6),
  posthog: same(posthog),
  postman: same(postman, 0.86),
  prisma: same(prisma),
  quickbooks: same(quickbooks, 0.86),
  razorpay: same(razorpay, 0.7),
  render: pair(renderLight, renderDark, 0.6),
  resend: pair(resendLight, resendDark, 0.6),
  'search-console': same(searchConsole, 0.72),
  semrush: same(semrush, 0.72),
  sentry: pair(sentryLight, sentryDark, 0.64),
  shopify: same(shopify, 0.7),
  similarweb: same(similarweb),
  slack: same(slack, 0.72),
  smartsheet: same(smartsheet),
  stripe: same(stripe),
  supabase: same(supabase, 0.64),
  teams: same(teams, 0.8),
  tiendanube: pair(tiendanubeLight, tiendanubeDark, 0.64),
  todoist: same(todoist),
  typeform: same(typeform),
  vercel: pair(vercelLight, vercelDark, 0.56),
  webflow: same(webflow),
  whatsapp: same(whatsapp, 0.72),
  wix: same(wix),
  x: same(x),
  xero: same(xero),
  zapier: same(zapier),
  zendesk: same(zendesk),
  zoom: same(zoom),
};

export function logoOf(service: string | null): AppLogo | null {
  return service === null ? null : (APP_LOGOS[service] ?? null);
}
