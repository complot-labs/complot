import { afterEach, describe, expect, it } from 'vitest';
import { scriptedCalls } from './index';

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
});
