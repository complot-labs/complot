/**
 * Sites the person signs in to on an agent's computer: the sign-in opens that
 * agent's own browser, large, with the page in the person's hands. The app
 * types nothing there and keeps nothing of it: the agent's browser does.
 */
import type { AppTransport, ConnectedApp } from '../../../shared/agents';
import { APP_CATALOG, catalogApp, type SiteService } from '../../../shared/app-catalog';
import { webOrigin } from '../../../shared/browser';
import { host } from '../../lib/host';
import { closeSettings } from '../settings/dialog-store';
import { shell } from '../shell';
import { openStage } from './stage/stage';
import { selectAgent } from './store';

export type SiteTransport = Extract<AppTransport, { kind: 'site' }>;

/** A site signed in to on an agent's computer. */
export function siteOf(app: ConnectedApp): SiteTransport | null {
  return app.transport.kind === 'site' ? app.transport : null;
}

/** The listed service's site facts, for an app that is one. */
export function listedSiteOf(app: ConnectedApp): SiteService | null {
  const site = siteOf(app);
  if (site === null || site.service === null) return null;
  return catalogApp(site.service)?.site ?? null;
}

/**
 * Opens the sign-in page on an agent's computer and shows it large: a listed
 * service (`service`) or a site signed in to before (`id`).
 */
export async function signInOnComputer(
  agentId: string,
  what: { readonly service: string } | { readonly id: string },
): Promise<void> {
  const started = await host.call(
    'agents.signInSite',
    'id' in what ? { id: what.id } : { agentId, service: what.service },
  );
  showComputer(agentId, started.tabId);
}

/** Shows a page of an agent's computer large, from anywhere in the app. */
export function showComputer(agentId: string, tabId: string): void {
  closeSettings();
  shell.showSection('agents');
  selectAgent(agentId);
  openStage(agentId, tabId);
}

/**
 * What a page's site is called: the name of a site signed in to on that
 * computer before, or of a listed service, where it is one; else its host.
 */
export function siteName(url: string, apps: readonly ConnectedApp[] = []): string {
  const origin = webOrigin(url);
  if (origin === null) return url;
  const known = apps.find((app) => siteOf(app)?.origins.includes(origin) === true);
  if (known !== undefined) return known.name;
  const host = new URL(origin).hostname.toLowerCase();
  const listed = APP_CATALOG.find(
    (app) =>
      app.site !== undefined &&
      (app.site.origins.includes(origin) ||
        app.site.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))),
  );
  return listed?.name ?? host.replace(/^www\./, '');
}

/** The sign-in this page is the page of, when the person was sent there by Connect. */
export function pendingSignIn(apps: readonly ConnectedApp[], tabId: string): ConnectedApp | null {
  return (
    apps.find(
      (app) =>
        app.transport.kind === 'site' &&
        app.signIn?.tabId === tabId &&
        (app.signIn.state === 'signingIn' || app.signIn.state === 'connected'),
    ) ?? null
  );
}
