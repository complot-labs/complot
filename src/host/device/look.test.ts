import { describe, expect, it } from 'vitest';
import type { PanelDevice } from '../browser/service';
import { DeviceLooks } from './look';

const DEVICE: PanelDevice = {
  dockTabId: 'd1',
  model: 'pixel-10',
  orientation: 'portrait',
  pageTabId: null,
  sessionId: 't1',
};

function looksOver() {
  const events: [string, unknown][] = [];
  const looks = new DeviceLooks({
    serverWorking: (id) => id === 'working',
    emit: (event, payload) => events.push([event, payload]),
    shrinkOf: (tabId) => (tabId === 'e1' ? 0.75 : 1),
  });
  return { looks, events };
}

describe('the Device tab, as a Code thread’s agent sees it', () => {
  it('says which phone is drawn, and why it shows no app, in one line', () => {
    const { looks } = looksOver();
    const stopped = looks.now(DEVICE);
    expect(stopped.what).toBe('"the project\'s web build on a drawn Pixel 10" 412×924 portrait');
    expect(stopped.state).toMatch(/dev server is not running/);
    const starting = looks.now({ ...DEVICE, orientation: 'landscape', sessionId: 'working' });
    expect(starting.what).toMatch(/924×412 landscape$/);
    expect(starting.state).toMatch(/starting the dev server/);
  });

  it('turns the drawn phone as the person’s own control does', () => {
    const { looks, events } = looksOver();
    expect(looks.rotate('a', DEVICE)).toBe('The drawn phone is turned on its side.');
    expect(events).toEqual([['agentRotate', { threadId: 'a', dockTabId: 'd1' }]]);
    expect(looks.rotate('a', { ...DEVICE, orientation: 'landscape' })).toBe(
      'The drawn phone is turned upright.',
    );
    expect(looks.rotate('a', { ...DEVICE, two: true })).toBe(
      'Both drawn phones are turned on their side.',
    );
  });

  it('places a scripted press on the page as drawn', () => {
    const { looks } = looksOver();
    expect(looks.shrink('e1')).toBe(0.75);
    expect(looks.shrink('e2')).toBe(1);
  });
});
