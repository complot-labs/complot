/**
 * What the Watches card offers beside a watch the app stopped, and how a part of an address
 * reads in its list. Pure, so the card and its tests read the same answers.
 */
import type { Watch } from '../../../../shared/agents';
import type { SiteRule } from '../../../../shared/browser';

/**
 * One site, as the agent's site rules count it: host and port, lowercase, without a leading
 * `www.`, whatever the scheme (the host's `siteOf`). A subdomain is another site.
 */
function siteOf(address: string): string | null {
  try {
    const url = new URL(address);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.host.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** The origins the person blocked for this agent that hold the address's site. */
export function deniedOrigins(rules: readonly SiteRule[], url: string): string[] {
  const site = siteOf(url);
  if (site === null) return [];
  return rules
    .filter((rule) => rule.rule === 'deny' && siteOf(rule.origin) === site)
    .map((rule) => rule.origin);
}

/** What a watch reads on the web, when it reads a page or an address. */
export function watchUrl(watch: Pick<Watch, 'target'>): string | null {
  const target = watch.target;
  return target !== null && (target.kind === 'page' || target.kind === 'address')
    ? target.url
    : null;
}

/**
 * The one thing that can be done beside why a watch stopped:
 * - `signIn`: a page signed out, signed in again on the agent's computer;
 * - `unblock`: a site the person blocked for this agent, unblocked (the watch turns on again);
 * - `remove`: what it read is gone, so it can only be removed;
 * - `none`: a site that refuses the checks itself, said as nothing to do from here.
 * `null` when nothing is said beside it (it keeps failing: its switch tries again), or while
 * the agent's site rules are still being read.
 */
export function stopAction(
  watch: Pick<Watch, 'stopped' | 'target'>,
  rules: readonly SiteRule[] | null,
): 'signIn' | 'unblock' | 'remove' | 'none' | null {
  switch (watch.stopped?.reason) {
    case 'signedOut':
      return watch.target !== null && watch.target.kind !== 'app' ? 'signIn' : null;
    case 'blocked': {
      if (rules === null) return null;
      const url = watchUrl(watch);
      return url !== null && deniedOrigins(rules, url).length > 0 ? 'unblock' : 'none';
    }
    case 'gone':
      return 'remove';
    default:
      return null;
  }
}

/**
 * A part of an address in the "Which part" list: what it holds now first, where it is in the
 * data after it, in the second ink. A part with nothing in it is named by where it is.
 */
export function partOption(
  offered: { readonly part: string | null; readonly label: string; readonly now: string },
  all: string,
): { value: string; label: string; detail?: string } {
  if (offered.part === null) return { value: '', label: all };
  if (offered.now === '') return { value: offered.part, label: offered.label };
  return { value: offered.part, label: offered.now, detail: offered.label };
}
