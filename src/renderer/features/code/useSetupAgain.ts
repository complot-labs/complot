import { useCallback, useMemo, useState } from 'react';
import type { Item } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { toast } from '../../ui';
import type { NoticeChoice } from '../thread/context';
import { report } from './actions';
import { setupAgainOffer } from './setup-again';
import { codeStrings } from './strings';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

/** The line's action, and which line has it (it changes when the action comes or goes). */
export function useSetupAgain(
  threadId: string,
  items: readonly Item[],
): {
  readonly offer: string | null;
  readonly choices: (item: NoticeItem) => readonly NoticeChoice[];
} {
  const s = useStrings(codeStrings);
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  const offer = useMemo(() => setupAgainOffer(items, asked), [items, asked]);
  const choices = useCallback(
    (item: NoticeItem): readonly NoticeChoice[] =>
      item.id !== offer
        ? []
        : [
            {
              id: 'setup-again',
              label: s.setupAgain,
              onSelect: () => {
                setAsked((before) => new Set(before).add(item.id));
                host.call('sessions.offerSetup', { threadId }).then(
                  // Offered: the tool's own line says so. Nothing to offer: the tool says why not.
                  (offered) => {
                    if (!offered) toast({ text: s.setupNothing });
                  },
                  report,
                );
              },
            },
          ],
    [offer, s, threadId],
  );
  return { offer, choices };
}
