import { describe, expect, it } from 'vitest';
import type { Agent } from '../../../../shared/agents';
import { mentionsIn, partsOf } from './mentions';

const agent = (id: string, name: string): Agent => ({ id, name }) as unknown as Agent;
const members = [agent('a', 'Scout'), agent('b', 'Night owl'), agent('c', 'Night')];

describe('mentions in a room', () => {
  it('finds the members a text names, in the order of the room', () => {
    expect(mentionsIn('@night owl and @Scout, look at this', members)).toEqual(['a', 'b']);
    expect(mentionsIn('nobody here', members)).toEqual([]);
  });

  it('takes the longest name that fits', () => {
    expect(mentionsIn('@Night owl first', members)).toEqual(['b']);
    expect(mentionsIn('@Night, then', members)).toEqual(['c']);
  });

  it('does not read an address inside a word', () => {
    expect(mentionsIn('mail me at a@Scout.example', members)).toEqual([]);
    expect(mentionsIn('@Scouts', members)).toEqual([]);
  });

  it('addresses everyone in either language, over any name', () => {
    expect(mentionsIn('@everyone and @Scout', members)).toEqual(['everyone']);
    expect(mentionsIn('@todos, una cosa', members)).toEqual(['everyone']);
  });

  it('cuts a text where it names someone', () => {
    const parts = partsOf('Hi @Scout and @everyone.', members);
    expect(parts.map((part) => part.text)).toEqual(['Hi ', '@Scout', ' and ', '@everyone', '.']);
    expect(parts[1]?.mention).toBe(members[0]);
    expect(parts[3]?.mention).toBe('everyone');
    expect(partsOf('plain', members)).toEqual([{ text: 'plain', mention: null }]);
  });
});
