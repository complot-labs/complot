import { afterEach, describe, expect, it } from 'vitest';
import { scriptedCalls } from './index';
import { scriptFor } from './script';

describe('test call lines picked by words', () => {
  afterEach(() => {
    delete process.env.COMPLOT_TEST_DEMO_CALLS;
  });

  it('plays the mapped calls for plain words, and a prompt that writes its own calls plays those', () => {
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'Check the lamp price': 'call complot-browser.navigate {"url":"http://127.0.0.1/"}',
    });
    expect(scriptedCalls('Check the lamp price now')).toBe(
      'call complot-browser.navigate {"url":"http://127.0.0.1/"}',
    );
    const offer =
      'call complot-routines.suggest_routine {"name":"Lamp","prompt":"Check the lamp price now"}';
    expect(scriptedCalls(offer)).toBeNull();
  });

  it('says a mapped answer word for word, so a picture shows no canned text', () => {
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'stand-in tracking page': 'say Nothing moved: still at the depot.',
    });
    const prompt = 'Look at the stand-in tracking page and say if it moved.';
    expect(scriptFor(scriptedCalls(prompt) ?? prompt)).toEqual([
      { type: 'text', text: 'Nothing moved: still at the depot.' },
    ]);
  });

  it('plays the turn a script word names, so the person writes plain words only', () => {
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'Check the repository first': 'approve',
    });
    const prompt = 'Check the repository first';
    expect(scriptFor(scriptedCalls(prompt) ?? prompt)).toEqual([
      { type: 'approval', id: 'approval-1', command: 'git status' },
    ]);
  });
});
