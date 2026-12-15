import { useEffect, useState } from 'react';
import type { EarlierSession } from '../../../shared/sessions';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { RelativeTime } from '../../ui/RelativeTime';
import { List, Row } from '../../ui/Row';
import { Spinner } from '../../ui/Spinner';
import { continueSession } from './actions';
import { codeStrings } from './strings';

/** Whose earlier sessions are asked for: a tool, in a project's own folder. */
export interface EarlierRequest {
  readonly providerId: string;
  readonly projectId: string;
  readonly cwd: string;
}

const asked = createStore<EarlierRequest | null>(null);

/** Opens the picker of the tool's own earlier sessions in the project. */
export function showEarlierSessions(request: EarlierRequest): void {
  asked.set(request);
}

type Reading =
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly sessions: readonly EarlierSession[] }
  | { readonly kind: 'failed' };

/**
 * The tool's own earlier sessions in the project, newest first, as the tool
 * keeps them (read only). Picking one starts a thread that continues it with
 * the tool's own resume.
 */
export function EarlierSessions() {
  const s = useStrings(codeStrings);
  const request = useStore(asked);
  const [reading, setReading] = useState<Reading>({ kind: 'reading' });
  const [round, setRound] = useState(0);
  const [opening, setOpening] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round is what reads again
  useEffect(() => {
    if (request === null) return;
    let live = true;
    setReading({ kind: 'reading' });
    host
      .call('sessions.earlierSessions', { providerId: request.providerId, cwd: request.cwd })
      .then(
        (sessions) => {
          if (live) setReading({ kind: 'read', sessions });
        },
        () => {
          if (live) setReading({ kind: 'failed' });
        },
      );
    return () => {
      live = false;
    };
  }, [request, round]);

  const pick = async (session: EarlierSession): Promise<void> => {
    if (request === null || opening !== null) return;
    setOpening(session.id);
    const done = await continueSession(request.projectId, request.providerId, session);
    setOpening(null);
    if (done) asked.set(null);
  };

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) asked.set(null);
      }}
      title={s.earlierSessions}
      size="md"
      actions={
        reading.kind === 'failed' ? (
          <Button size={32} icon="rotate-cw" onClick={() => setRound((n) => n + 1)}>
            {s.tryAgain}
          </Button>
        ) : undefined
      }
    >
      {reading.kind === 'reading' && (
        <div className="code-earlier-wait">
          <Spinner size={16} />
        </div>
      )}
      {reading.kind === 'failed' && <p className="code-earlier-none">{s.earlierFailed}</p>}
      {reading.kind === 'read' && reading.sessions.length === 0 && (
        <p className="code-earlier-none">{s.noEarlierSessions}</p>
      )}
      {reading.kind === 'read' && reading.sessions.length > 0 && request !== null && (
        <List label={s.earlierSessions} className="code-earlier">
          {reading.sessions.map((session) => (
            <Row
              key={session.id}
              size={30}
              leading={<ProviderMark id={request.providerId} size={14} />}
              title={session.title ?? s.untitledSession}
              trailing={
                opening === session.id ? (
                  <Spinner size={14} />
                ) : session.updatedAt === null ? undefined : (
                  <RelativeTime date={session.updatedAt} />
                )
              }
              disabled={opening !== null && opening !== session.id}
              onClick={() => void pick(session)}
            />
          ))}
        </List>
      )}
    </Dialog>
  );
}
