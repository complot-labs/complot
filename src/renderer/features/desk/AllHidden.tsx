import { DESK_ALL } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { List, Row } from '../../ui/Row';
import { newTerminal, showAll, showHidden } from './actions';
import { useHidden } from './HiddenControl';
import { deskStrings } from './strings';
import { ToolMark } from './ToolMark';
import { Trail } from './Trail';

/** Nothing is on the screen, and nothing is gone: the hidden ones, to bring back, and a new one. */
export function AllHidden({ place }: { readonly place: string }) {
  const s = useStrings(deskStrings);
  const hidden = useHidden();
  return (
    <div className="desk-hidden">
      <div className="desk-hidden-in">
        <h1 className="desk-hidden-line">{s.allHidden}</h1>
        <List label={s.allHidden}>
          {hidden.map((terminal) => (
            <Row
              key={terminal.id}
              size={30}
              action="show"
              leading={<ToolMark tool={terminal.tool} />}
              title={terminal.title}
              trailing={
                <span className="code-row-meta">
                  <Trail terminal={terminal} />
                </span>
              }
              onClick={() => showHidden(terminal.id)}
            />
          ))}
        </List>
        <div className="desk-hidden-acts">
          {hidden.length > 1 && (
            <Button size={28} variant="outline" icon="eye" onClick={() => showAll(place)}>
              {s.showAll}
            </Button>
          )}
          <Button
            size={28}
            variant="outline"
            icon="plus"
            onClick={() => newTerminal(place === DESK_ALL ? {} : { projectId: place })}
          >
            {s.newTerminal}
          </Button>
        </div>
      </div>
    </div>
  );
}
