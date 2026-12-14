import { useState } from 'react';
import { host } from '../../../lib/host';
import { Button } from '../../../ui';
import { openSettings } from '../../settings/dialog-store';
import { UsageIndicator } from '../UsageIndicator';
import { UsageWarning } from '../UsageWarning';

/**
 * Plan usage read live from the demo tool (`#/dev/usage/live`): a demo thread,
 * the turns that bring its account near its limit, to it, and to it with a
 * reset a few seconds away, so the ring, the warning and Settings › Accounts
 * can be watched reaching the limit and coming back from it.
 */
export function UsageLiveDev() {
  const [threadId, setThreadId] = useState<string | null>(null);

  const start = async (): Promise<void> => {
    const info = await host.call('machine.info');
    const thread = await host.call('sessions.createThread', {
      scope: { kind: 'scratch' },
      cwd: info.dataDir,
      providerId: 'demo',
      controls: { model: 'demo-deep' },
      title: 'Usage demo',
      instructions: null,
    });
    setThreadId(thread.id);
  };

  const send = async (text: string): Promise<void> => {
    if (threadId === null) return;
    await host.call('sessions.send', { threadId, text, attachments: [], whenBusy: 'queue' });
  };

  return (
    <div className="flex flex-col gap-16 p-24 text-ui" data-usage-live="">
      <p className="text-ink-3">Plan usage read live from the demo tool.</p>
      <div className="flex flex-wrap gap-8">
        <Button size={28} variant="outline" onClick={() => void start()}>
          Start a demo thread
        </Button>
        <Button
          size={28}
          variant="outline"
          disabled={threadId === null}
          onClick={() => void send('limit')}
        >
          Near the limit
        </Button>
        <Button
          size={28}
          variant="outline"
          disabled={threadId === null}
          onClick={() => void send('limit reached in 8 seconds')}
        >
          At the limit for 8 seconds
        </Button>
        <Button
          size={28}
          variant="outline"
          data-open="accounts"
          onClick={() => openSettings('accounts', 'demo')}
        >
          Accounts
        </Button>
      </div>
      <section className="flex items-center gap-16" data-usage-rings="">
        <UsageIndicator providerId="demo" />
      </section>
      <section data-usage-warning-slot="">
        <UsageWarning providerId="demo" />
      </section>
    </div>
  );
}
