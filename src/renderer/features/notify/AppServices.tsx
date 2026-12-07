/**
 * The app services, mounted once at the app root:
 *
 *   <AppServices welcome={!devPage} />
 *
 * It reports what is on screen to the host, shows in-app notifications and
 * plays their sounds, opens what a clicked notification is about, feeds the
 * command palette's threads, projects and agents, follows the update state (the app's and
 * the coding tools'),
 * and shows the welcome screen on the first run. Nothing here polls.
 */
import '../updates/updates.css';
import { useEffect } from 'react';
import { Onboarding } from '../onboarding/Onboarding';
import { startPaletteSources } from '../palette/sources';
import { startToolUpdates } from '../toolUpdates/store';
import { startUpdates } from '../updates/store';
import { startNotifyClient } from './client';
import { startPresence } from './presence';

export function AppServices({ welcome = true }: { readonly welcome?: boolean }) {
  useEffect(() => {
    const stops = [
      startPresence(),
      startNotifyClient(),
      startPaletteSources(),
      startUpdates(),
      startToolUpdates(),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);
  return welcome ? <Onboarding /> : null;
}
