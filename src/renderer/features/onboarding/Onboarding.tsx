/**
 * The welcome screen's mount, once, at the app root:
 *
 *   <Onboarding />
 *
 * It shows itself on the first run and when Settings › About asks for it;
 * otherwise it renders nothing and loads nothing.
 */
import { lazy, Suspense, useEffect } from 'react';
import { useWelcomeOpen, welcomeOnFirstRun } from './store';

const Welcome = lazy(() => import('./Welcome'));

export function Onboarding() {
  const open = useWelcomeOpen();
  useEffect(() => welcomeOnFirstRun(), []);
  if (!open) return null;
  return (
    <Suspense>
      <Welcome />
    </Suspense>
  );
}
