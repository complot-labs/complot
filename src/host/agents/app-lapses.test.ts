import { describe, expect, it } from 'vitest';
import type { ConnectedApp } from '../../shared/agents';
import type { Item, Notice } from '../../shared/sessions';
import { AppLapses } from './app-lapses';

const app = { id: 'mail', name: 'Mail' } as ConnectedApp;

/** One conversation as items, and what the agent was told. */
function room() {
  const items: Item[] = [];
  const told: boolean[] = [];
  let next = 0;
  const add = (item: Record<string, unknown>): void => {
    items.push({ id: `i${next++}`, turnId: null, at: next, ...item } as unknown as Item);
  };
  const lapses = new AppLapses({
    items: () => items,
    note: (_thread, notice: Notice, replace) => {
      const at = items.findIndex((item) => item.id === replace);
      if (at < 0) add({ kind: 'notice', notice });
      else items[at] = { ...items[at], notice } as Item;
      return items.at(-1)?.id ?? null;
    },
    threadsOf: () => ['t'],
    resume: async (_thread, _app, moved) => {
      told.push(moved);
    },
    words: () => ({ appStopped: (name) => `${name} stopped`, appAsked: (name) => `${name} asked` }),
  });
  const cards = () => items.flatMap((item) => (item.kind === 'notice' ? [item.notice.code] : []));
  return { lapses, add, cards, told };
}

describe('an app that lapsed under an agent', () => {
  it('leaves one card, and tells the agent once when it is back', async () => {
    const { lapses, cards, told } = room();
    lapses.met('t', app);
    lapses.met('t', app);
    expect(cards()).toEqual(['appLapsed']);
    await lapses.renewed(app);
    await lapses.renewed(app);
    expect(cards()).toEqual(['appRenewed']);
    expect(told).toEqual([false]);
    // It lapses again later: a new card.
    lapses.met('t', app);
    expect(cards()).toEqual(['appRenewed', 'appLapsed']);
  });

  it('says when something else was asked since, so the older work is not taken up with it', async () => {
    const { lapses, add, told } = room();
    add({ kind: 'user', text: 'Read my mail', origin: null });
    lapses.met('t', app);
    add({ kind: 'user', text: 'Leave that, plan my day', origin: null });
    await lapses.renewed(app);
    expect(told).toEqual([true]);
  });

  it('says nothing to a conversation that was not waiting for it', async () => {
    const { lapses, told } = room();
    await lapses.renewed(app);
    lapses.met('t', { ...app, id: 'other' });
    await lapses.renewed(app);
    expect(told).toEqual([]);
  });
});
