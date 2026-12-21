import type { Language } from '../../../shared/i18n';
import { clockTime } from '../../../shared/i18n';
import type { StorageAction, StorageFault } from '../../../shared/storage';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { GroupLabel } from '../../ui/GroupLabel';
import { Icon } from '../../ui/Icon';
import { Row } from '../../ui/Row';
import { actOnStorage } from './fault';
import { storageStrings } from './strings';

function madeAt(at: number, language: Language): string {
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(at);
  return `${day} · ${clockTime(at, language)}`;
}

/**
 * In place of the whole app while its database cannot be used: what happened, the copies that
 * can be put back, and the two other ways on. The host runs nothing until one is chosen.
 */
export function StorageFaultScreen({
  fault,
  doing,
}: {
  readonly fault: StorageFault;
  readonly doing: StorageAction | null;
}) {
  const s = useStrings(storageStrings);
  const language = useLanguage();
  const refused =
    fault.refused === null
      ? null
      : { damaged: s.refusedDamaged, full: s.refusedFull, failed: s.refusedFailed }[fault.refused];
  return (
    <div className="flex h-dvh flex-col">
      <div className="app-drag h-titlebar shrink-0" />
      <main className="flex min-h-0 flex-1 flex-col items-center justify-center gap-24 overflow-y-auto p-24">
        <div className="flex flex-col items-center gap-8 text-center text-ui" role="alert">
          <Icon name="circle-alert" size={20} className="text-2" />
          <p className="font-medium">{s[fault.kind]}</p>
          {refused !== null && <p className="text-bad">{refused}</p>}
        </div>
        {fault.copies.length > 0 && (
          <section className="flex w-full max-w-sm flex-col gap-4">
            <GroupLabel>{s.copies}</GroupLabel>
            {fault.copies.map((copy) => (
              <Row
                key={copy.name}
                size={30}
                icon="history"
                title={madeAt(copy.at, language)}
                trailing={
                  <Button
                    size={24}
                    variant="outline"
                    loading={doing?.type === 'restore' && doing.copy === copy.name}
                    disabled={doing !== null}
                    onClick={() => actOnStorage({ type: 'restore', copy: copy.name })}
                  >
                    {s.restore}
                  </Button>
                }
              />
            ))}
          </section>
        )}
        <div className="flex gap-8">
          <Button
            size={28}
            variant={fault.copies.length === 0 ? 'primary' : 'outline'}
            loading={doing?.type === 'again'}
            disabled={doing !== null}
            onClick={() => actOnStorage({ type: 'again' })}
          >
            {s.again}
          </Button>
          <Button size={28} icon="folder" onClick={() => actOnStorage({ type: 'folder' })}>
            {s.folder}
          </Button>
        </div>
      </main>
    </div>
  );
}
