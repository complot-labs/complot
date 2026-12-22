import { describe, expect, it } from 'vitest';
import type { Item } from '../../../../shared/sessions';
import { arrivalWords, helloOf, isArrival } from './hello';
import { kindOf, NAMES } from './kinds';
import { firstAsks, instructionsFrom, nameFor, roleFrom } from './propose';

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
