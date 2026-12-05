import { flag } from './setting';

/** The welcome screen: shown once, on the first run, and again from Settings → About. */
export const onboardingSettings = {
  /** The person finished or skipped the welcome screen. */
  done: flag(false),
};
