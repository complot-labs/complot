import { AppMark } from '../motif/mark/AppMark';

/** The app's own name: a name, never translated. */
const PRODUCT = 'Complot';

/**
 * Settings › About opens with the app's mark beside its name, in the text's
 * own ink; the version is the row right under it.
 */
export function AboutIdentity() {
  return (
    <div className="flex items-center gap-12 px-2 text-ink" data-about-identity="">
      <AppMark size={24} />
      <span className="text-title font-semibold">{PRODUCT}</span>
    </div>
  );
}
