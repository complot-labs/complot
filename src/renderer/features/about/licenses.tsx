/**
 * Settings › About › Licenses: every package the app ships, with the license
 * it declares and, one click away, the text of its license and notice files;
 * then the notices that belong to no package. Read from the file the build
 * writes beside the window's page (`third-party.json`), once, when the row is
 * first shown.
 */
import { useEffect, useState } from 'react';
import { NOTICES_FILE, type NoticesFile, parseNotices } from '../../../shared/notices';
import { useStrings } from '../../lib/i18n';
import { Collapsible } from '../../ui';
import { ErrorLine } from '../settings/pages/parts';
import { aboutStrings } from './strings';

let loading: Promise<NoticesFile> | null = null;

function loadNotices(): Promise<NoticesFile> {
  loading ??= fetch(new URL(NOTICES_FILE, window.location.href))
    .then((response) => {
      if (!response.ok) throw new Error(`${NOTICES_FILE}: ${response.status}`);
      return response.json() as Promise<unknown>;
    })
    .then((value) => {
      const notices = parseNotices(value);
      if (notices === null) throw new Error(`${NOTICES_FILE}: not a notices file`);
      return notices;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly notices: NoticesFile }
  | { readonly kind: 'failed'; readonly reason: string };

function Texts({ texts }: { readonly texts: NoticesFile['other'] }) {
  return (
    <div className="settings-notice-texts">
      {texts.map((text) => (
        <section key={text.file}>
          <h4 className="font-code">{text.file}</h4>
          <pre className="font-code">{text.text}</pre>
        </section>
      ))}
    </div>
  );
}

export function LicensesControl(_: { readonly labelId: string }) {
  const s = useStrings(aboutStrings);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks for another read
  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    loadNotices()
      .then((notices) => {
        if (live) setState({ kind: 'ready', notices });
      })
      .catch((error: unknown) => {
        if (live) setState({ kind: 'failed', reason: String(error) });
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  if (state.kind === 'loading') return null;
  if (state.kind === 'failed') {
    return (
      <ErrorLine text={s.failed} reason={state.reason} onRetry={() => setAttempt((n) => n + 1)} />
    );
  }
  const { packages, other } = state.notices;
  return (
    <Collapsible className="settings-collapsible" title={s.packages(packages.length)}>
      <ul className="settings-notices">
        {packages.map((entry) => (
          <li key={entry.name}>
            <Collapsible
              title={<span className="font-code">{entry.name}</span>}
              trailing={[entry.version, entry.license].filter((part) => part !== '').join(' · ')}
            >
              {entry.texts.length > 0 ? (
                <Texts texts={entry.texts} />
              ) : (
                <p className="settings-notice-none">{s.noFile(entry.license)}</p>
              )}
            </Collapsible>
          </li>
        ))}
        {other.length > 0 && (
          <li>
            <Collapsible title={s.other}>
              <Texts texts={other} />
            </Collapsible>
          </li>
        )}
      </ul>
    </Collapsible>
  );
}
