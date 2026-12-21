/**
 * The welcome screen's mount, once, at the app root:
 *
 *   <Onboarding />
 *
 * It shows itself on the first run and when Settings › About asks for it;
 * otherwise it renders nothing. Its body is read ahead with the other parts
 * fetched apart (`lib/parts`); on a first run the window waits for it, so the
 * welcome is the first picture and never comes in over another one.
 */
import { Suspense, useEffect } from 'react';
import { lazyPart } from '../../lib/parts';
import { FirstPictureHold, useHoldFirstPicture } from '../shell/first-picture';
import { useWelcomeDecided, useWelcomeOpen, welcomeOnFirstRun } from './store';

const Welcome = lazyPart(() => import('./Welcome'));

export function Onboarding() {
  const open = useWelcomeOpen();
  const decided = useWelcomeDecided();
  useHoldFirstPicture(!decided);
  useEffect(() => welcomeOnFirstRun(), []);
  if (!open) return null;
  return (
    <Suspense fallback={<FirstPictureHold />}>
      <Welcome />
    </Suspense>
  );
}
