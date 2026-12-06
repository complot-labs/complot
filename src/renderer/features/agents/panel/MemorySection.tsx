/** What the agent remembers: searchable, each fact editable and deletable, more added by hand. */
import { type FormEvent, useEffect, useState } from 'react';
import type { Agent, Memory } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { RelativeTime } from '../../../ui/RelativeTime';
import { SettingsCard } from '../../../ui/Settings';
import { Textarea } from '../../../ui/Textarea';
import { fail } from '../actions';
import { loadMemories, MEMORY_PAGE, useMemories } from '../memory';
import { agentsStrings } from '../strings';

const SEARCH_AFTER_MS = 200;
const MATCHES = 50;

function Fact({ memory }: { readonly memory: Memory }) {
  const s = useStrings(agentsStrings);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(memory.text);
  const save = (): void => {
    const next = text.trim();
    setEditing(false);
    if (next === '' || next === memory.text) {
      setText(memory.text);
      return;
    }
    void host.call('agents.updateMemory', { id: memory.id, text: next, kind: null }).catch(fail);
  };
  if (editing) {
    return (
      <li className="ag-fact" data-editing="">
        <Textarea
          rows={2}
          maxHeight="10rem"
          value={text}
          autoFocus
          aria-label={s.memoryEdit}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              save();
            }
            if (event.key === 'Escape') {
              event.stopPropagation();
              setText(memory.text);
              setEditing(false);
            }
          }}
        />
        <div className="ag-fact-actions">
          <Button
            size={24}
            onClick={() => {
              setText(memory.text);
              setEditing(false);
            }}
          >
            {s.cancel}
          </Button>
          <Button size={24} variant="primary" onClick={save}>
            {s.memorySave}
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li className="ag-fact" data-memory={memory.id}>
      <div className="ag-fact-text">
        <p>{memory.text}</p>
        <span className="ag-fact-meta">
          {memory.origin === 'agent' ? s.memoryFromAgent : s.memoryFromPerson}
          {' · '}
          <RelativeTime date={memory.updatedAt} />
        </span>
      </div>
      <span className="ag-fact-tools">
        <IconButton label={s.memoryEdit} icon="pencil" size={24} onClick={() => setEditing(true)} />
        <IconButton
          label={s.memoryDelete}
          icon="trash"
          size={24}
          onClick={() => void host.call('agents.removeMemory', { id: memory.id }).catch(fail)}
        />
      </span>
    </li>
  );
}

export function MemorySection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const memories = useMemories(agent.id);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<readonly Memory[] | null>(null);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const asked = query.trim();
  const agentId = agent.id;
  // The list changing (a fact edited or forgotten) asks for the matches again.
  const stamp =
    memories.list.length + memories.list.reduce((sum, entry) => sum + entry.updatedAt, 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` asks again when what is remembered changes
  useEffect(() => {
    if (asked === '') {
      setMatches(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      host
        .call('agents.memories', { agentId, query: asked, limit: MATCHES, offset: 0 })
        .then((page) => {
          if (live) setMatches(page.memories);
        })
        .catch(() => {
          if (live) setMatches([]);
        });
    }, SEARCH_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [agentId, asked, stamp]);

  const add = (event: FormEvent): void => {
    event.preventDefault();
    const text = adding.trim();
    if (text === '' || busy) return;
    setBusy(true);
    host
      .call('agents.addMemory', { agentId, text, kind: 'fact' })
      .then(() => setAdding(''))
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const forgetAll = (): void => {
    void confirm({
      title: s.memoryForgetAllTitle(agent.name),
      body: s.memoryForgetAllBody(memories.total),
      confirmLabel: s.memoryForgetAll,
      danger: true,
    }).then(async (yes) => {
      if (!yes) return;
      try {
        // Page by page until nothing is left: each removal shortens the list.
        for (;;) {
          const page = await host.call('agents.memories', {
            agentId,
            query: null,
            limit: MEMORY_PAGE,
            offset: 0,
          });
          if (page.memories.length === 0) break;
          for (const memory of page.memories) {
            await host.call('agents.removeMemory', { id: memory.id });
          }
        }
      } catch (error) {
        fail(error);
      }
    });
  };

  const shown = matches ?? memories.list;
  return (
    <SettingsCard label={s.memory}>
      <div className="ag-detail-block">
        {memories.total > 0 && (
          <Input
            size={28}
            icon="search"
            type="search"
            value={query}
            placeholder={s.memorySearch}
            aria-label={s.memorySearch}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        )}
        {memories.phase === 'error' && <p className="ag-detail-note">{memories.error}</p>}
        {memories.phase === 'ready' && memories.total === 0 && (
          <p className="ag-detail-note">{s.memoryEmpty}</p>
        )}
        {matches !== null && matches.length === 0 && memories.total > 0 && (
          <p className="ag-detail-note">{s.memoryNoMatch}</p>
        )}
        {shown.length > 0 && (
          <ul className="ag-facts">
            {shown.map((memory) => (
              <Fact key={memory.id} memory={memory} />
            ))}
          </ul>
        )}
        {matches === null && memories.list.length < memories.total && (
          <Button size={24} onClick={() => void loadMemories(agentId, memories.list.length)}>
            {s.memoryMore}
          </Button>
        )}
        <form className="ag-fact-add" onSubmit={add}>
          <Input
            size={28}
            value={adding}
            placeholder={s.memoryAddPlaceholder}
            aria-label={s.memoryAddPlaceholder}
            data-field="memory-add"
            onChange={(event) => setAdding(event.currentTarget.value)}
          />
          {adding.trim() !== '' && (
            <Button type="submit" size={28} variant="outline" loading={busy}>
              {s.memoryAdd}
            </Button>
          )}
        </form>
        {memories.total > 0 && (
          <div className="ag-detail-end">
            <Button size={28} variant="danger" data-action="forget-all" onClick={forgetAll}>
              {s.memoryForgetAll}
            </Button>
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
