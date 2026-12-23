import { useState } from 'react';
import { useStrings } from '../../renderer/lib/i18n';
import { createStore, useStore } from '../../renderer/lib/store';
import { pocketStrings } from '../strings';
import { Wide } from './bits';
import { Sheet } from './Sheet';

export interface Asked {
  readonly title: string;
  readonly body?: string;
  readonly choices: readonly {
    readonly id: string;
    readonly label: string;
    readonly main?: boolean;
  }[];
}

interface Standing extends Asked {
  readonly settle: (id: string | null) => void;
}

const standing = createStore<Standing | null>(null);

/** Asks the person before something that is not undone by a press. Null: they let it be. */
export function question(asked: Asked): Promise<string | null> {
  standing.get()?.settle(null);
  return new Promise((done) => {
    standing.set({
      ...asked,
      settle: (id) => {
        standing.set(null);
        done(id);
      },
    });
  });
}

/** Where every question of the page stands. */
export function QuestionSheet() {
  const s = useStrings(pocketStrings);
  const now = useStore(standing);
  // What was asked is still drawn while the sheet goes down.
  const [last, setLast] = useState(now);
  if (now !== null && now !== last) setLast(now);
  const shown = now ?? last;
  return (
    <Sheet open={now !== null} onClose={() => now?.settle(null)} label={shown?.title ?? ''}>
      {shown !== null && (
        <div className="pk-asked">
          <h2>{shown.title}</h2>
          {shown.body !== undefined && <p>{shown.body}</p>}
          <div className="pk-options">
            {shown.choices.map((choice) => (
              <Wide
                key={choice.id}
                main={choice.main === true}
                onPress={() => shown.settle(choice.id)}
              >
                {choice.label}
              </Wide>
            ))}
            <Wide onPress={() => shown.settle(null)}>{s.cancel}</Wide>
          </div>
        </div>
      )}
    </Sheet>
  );
}
