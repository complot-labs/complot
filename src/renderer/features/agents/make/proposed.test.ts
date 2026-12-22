import { describe, expect, it } from 'vitest';
import { nameFor, roleFrom } from './propose';
import { FOLLOWS, offered, shows, touched, written } from './proposed';

describe('a field the app proposes', () => {
  it('follows the words until it is touched', () => {
    expect(shows(FOLLOWS, 'Nico')).toBe('Nico');
    expect(shows(FOLLOWS, 'Iris')).toBe('Iris');
  });

  it('is never written in by a proposal that was on its way when it was touched', () => {
    // The words had not rested yet: the field still showed what "any" work proposes, and the
    // proposal for research came between the press and the first letter.
    const late = nameFor('research', []);
    const field = touched(FOLLOWS, nameFor('any', []));
    expect(shows(field, late)).toBe('Nico');
    // Still the app's own words, so coming to it selects the whole and typing takes its place.
    expect(field.typed).toBe(false);
    const scout = written('Scout');
    expect(shows(scout, late)).toBe('Scout');
    expect(shows(touched(scout, late), 'Hugo')).toBe('Scout');
  });

  it('keeps what it had when it was only looked at, and an empty field stays empty', () => {
    const job = roleFrom('Research a topic and compare sources');
    const field = touched(FOLLOWS, job);
    expect(shows(touched(field, 'Watch prices'), 'Watch prices')).toBe('Research a topic');
    expect(shows(written(''), job)).toBe('');
  });

  it('holds what a ready agent brings as something proposed, not as something written', () => {
    expect(offered('Scout')).toEqual({ value: 'Scout', typed: false });
    expect(shows(offered('Scout'), 'Iris')).toBe('Scout');
  });
});
