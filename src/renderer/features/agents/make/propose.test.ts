import { describe, expect, it } from 'vitest';
import type { Item } from '../../../../shared/sessions';
import { arrivalWords, helloOf, isArrival } from './hello';
import { kindOf, NAMES } from './kinds';
import {
  firstAsks,
  instructionsFrom,
  nameFor,
  type Proposal,
  proposalOf,
  roleFrom,
} from './propose';

describe('what a sentence is about', () => {
  it('reads the kind of work from its words, in both languages', () => {
    expect(kindOf('Keep my inbox in order')).toBe('mail');
    expect(kindOf('Revisar los pull requests cada mañana')).toBe('code');
    expect(kindOf('Watch the prices of our five suppliers and tell me when one changes')).toBe(
      'prices',
    );
    expect(kindOf('Preparar las facturas del mes')).toBe('money');
    expect(kindOf('Investigar un tema y comparar fuentes')).toBe('research');
    expect(kindOf('Answers customers in three languages')).toBe('support');
  });

  it('knows a word by its beginning, not by what it holds', () => {
    // "email" is mail; "female" is not.
    expect(kindOf('Find shoes for a female runner')).toBe('research');
    expect(kindOf('Sing')).toBe('any');
  });
});

describe('who is proposed for it', () => {
  it('takes the job from the person’s own words, up to where the next thing begins', () => {
    expect(
      roleFrom('I want it to watch the prices of our suppliers and tell me when one moves'),
    ).toBe('Watch the prices of our suppliers');
    expect(roleFrom('quiero que revise mi correo cada mañana, y me avise')).toBe(
      'Revise mi correo cada mañana',
    );
    expect(roleFrom('Research a topic and compare sources')).toBe('Research a topic');
    expect(roleFrom('Search and compare prices')).toBe('Search and compare prices');
    expect(roleFrom('Keep my notes.')).toBe('Keep my notes');
    expect(roleFrom('')).toBe('');
  });

  it('cuts a long job at a word', () => {
    const role = roleFrom('Translate '.repeat(20));
    expect(role.length).toBeLessThanOrEqual(64);
    expect(role.endsWith('Translate')).toBe(true);
  });

  it('gives a name nobody has', () => {
    expect(nameFor('mail', [])).toBe('Nina');
    expect(nameFor('mail', [{ name: 'nina' }])).toBe('Leo');
    const all = NAMES.map((name) => ({ name }));
    expect(nameFor('mail', all)).toBe('Nina 2');
  });

  it('tells the agent the person’s words as they are, then one rule of its kind', () => {
    const said = instructionsFrom('  Keep my inbox in order ', 'en');
    expect(said.startsWith('Keep my inbox in order\n\n')).toBe(true);
    expect(said).toContain('before you send it');
    expect(instructionsFrom(' ', 'en')).toBe('');
  });

  it('offers three things for every kind', () => {
    expect(firstAsks('chief', 'es')).toHaveLength(3);
    expect(new Set(firstAsks('any', 'en')).size).toBe(3);
  });
});

describe('what was sent', () => {
  const how = { given: false, language: 'en', variation: 'ab12' } as const;
  const asked = 'Keep my calendar clear on Fridays';
  /** The agent the host makes of it, as the list brings it back. */
  const made = ({ name, face }: Proposal) => ({ name, color: face.color, faceSeed: face.seed });

  it('stands while the agent just made joins the list its proposal was worked out from', () => {
    const sent = proposalOf(null, asked, [], how);
    expect(sent.name).toBe('Theo');
    expect(sent.face).toEqual({ seed: 'pill:ab12', color: 'teal' });
    expect(sent.role).toBe('Keep my calendar clear on Fridays');

    const grown = [made(sent)];
    // Worked out again, the form would turn into somebody else under the eye.
    const again = proposalOf(null, asked, grown, how);
    expect(again.name).not.toBe(sent.name);
    expect(again.face.color).not.toBe(sent.face.color);
    expect(again.face.seed).not.toBe(sent.face.seed);

    expect(proposalOf(sent, asked, grown, how)).toBe(sent);
  });

  it('is of one piece when Create is pressed before the words have rested', () => {
    // The form still shows who the first words called for; what goes is all of the last ones.
    const rested = proposalOf(null, 'Keep my', [], how);
    const sent = proposalOf(null, asked, [], how);
    expect(rested.name).toBe('Nico');
    expect(proposalOf(sent, 'Keep my', [], how)).toBe(sent);
  });

  it('goes again as it was when it could not be made, and the words lead again once they change', () => {
    const sent = proposalOf(null, asked, [], how);
    // Another agent came meanwhile: the second press still sends what is on screen.
    const other = [{ name: 'Theo', color: 'teal', faceSeed: 'pill:zz99' } as const];
    expect(proposalOf(sent, asked, other, how)).toBe(sent);
    expect(proposalOf(null, 'Answer my mail', other, how).name).toBe('Nina');
  });
});

describe('what an agent says on arriving', () => {
  it('sets apart the question it ends in', () => {
    expect(helloOf('Hi, I am Scout. I check facts for you. What should I look at first?')).toEqual({
      intro: 'Hi, I am Scout. I check facts for you.',
      ask: 'What should I look at first?',
    });
    expect(helloOf('Hola, soy **Nina**. ¿Qué correo miro primero?')).toEqual({
      intro: 'Hola, soy Nina.',
      ask: '¿Qué correo miro primero?',
    });
  });

  it('reads one sentence as the headline, and words with no question as words', () => {
    expect(helloOf('Ready when you are.')).toEqual({ intro: '', ask: 'Ready when you are.' });
    expect(helloOf('I am here. Tell me when to start.')).toEqual({
      intro: 'I am here. Tell me when to start.',
      ask: '',
    });
  });

  const item = (more: object): Item => ({ id: 'i', seq: 1, turnId: 't', at: 0, ...more }) as Item;
  const greeted = item({
    kind: 'user',
    text: 'Hello',
    attachments: [],
    origin: { kind: 'greeting' },
  });
  const words = item({ kind: 'text', text: 'Hi. What first?', streaming: false });

  it('is an arrival until the person, a card or a failure is in it', () => {
    expect(isArrival([])).toBe(false);
    expect(isArrival([greeted])).toBe(true);
    expect(
      isArrival([greeted, words, item({ kind: 'turnEnd', summary: { status: 'completed' } })]),
    ).toBe(true);
    expect(isArrival([greeted, words, item({ kind: 'user', text: 'Go', origin: null })])).toBe(
      false,
    );
    expect(isArrival([greeted, item({ kind: 'turnEnd', summary: { status: 'failed' } })])).toBe(
      false,
    );
    expect(isArrival([greeted, item({ kind: 'request', request: {} })])).toBe(false);
  });

  it('is read once it is all said', () => {
    expect(arrivalWords([greeted, words])).toBe('Hi. What first?');
    expect(arrivalWords([greeted, item({ kind: 'text', text: 'Hi.', streaming: true })])).toBe('');
  });
});
