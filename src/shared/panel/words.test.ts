import { describe, expect, it } from 'vitest';
import { panelAskTitle, panelCallWords, panelToolOf } from './words';

describe('the side panel’s page tools in words', () => {
  it('finds the tool in every spelling the coding tools use, and nothing else', () => {
    expect(panelToolOf('complot-panel_click')).toBe('click');
    expect(panelToolOf('mcp__complot-panel__screenshot')).toBe('screenshot');
    expect(panelToolOf('complot-panel.console')).toBe('console');
    expect(panelToolOf('complot-panel__read')).toBe('read');
    expect(panelToolOf('complot-browser_click')).toBeNull();
    expect(panelToolOf('my-complot-panel_click')).toBeNull();
    expect(panelToolOf('Bash')).toBeNull();
  });

  it('says the act, a site, a key or what is looked for, never typed text', () => {
    expect(panelCallWords('complot-panel_click', '{"ref":"e1"}', 'en')).toEqual({
      name: 'Press on the page',
      target: null,
    });
    expect(panelCallWords('complot-panel_type', '{"ref":"e2","text":"secret"}', 'en')).toEqual({
      name: 'Type on the page',
      target: null,
    });
    expect(
      panelCallWords('complot-panel_navigate', '{"url":"http://shop.test:5173/cart"}', 'en'),
    ).toEqual({ name: 'Open', target: 'shop.test' });
    expect(panelCallWords('complot-panel_navigate', '{"action":"reload"}', 'es')).toEqual({
      name: 'Recargar la página',
      target: null,
    });
    expect(panelCallWords('complot-panel_press', '{"key":"Enter"}', 'en')?.target).toBe('Enter');
    expect(panelCallWords('complot-panel_console', 'not json', 'es')?.name).toBe('Leer la consola');
    expect(panelCallWords('complot-panel_upload', null, 'en')?.name).toBe('Use the page');
    expect(panelCallWords('Read', null, 'en')).toBeNull();
  });

  it('titles a request in words, and leaves any other request as the tool wrote it', () => {
    expect(panelAskTitle('complot-panel_click', '{"ref":"e1"}', 'en')).toBe('Press on the page');
    expect(panelAskTitle('mcp__complot-panel__navigate', '{"url":"http://shop.test/"}', 'en')).toBe(
      'Open shop.test',
    );
    expect(panelAskTitle('Run npm test', null, 'en')).toBeNull();
  });

  it('says the device for a call on the Device tab, in both languages, never typed text', () => {
    expect(panelAskTitle('complot-panel_click', '{"ref":"d2","tabId":"device"}', 'en')).toBe(
      'Press on the device',
    );
    expect(panelAskTitle('complot-panel_type', '{"text":"hola","tabId":"device"}', 'es')).toBe(
      'Escribir en el dispositivo',
    );
    expect(panelAskTitle('complot-panel_read', '{"tabId":"device-2"}', 'en')).toBe(
      'Read the device 2',
    );
    expect(panelAskTitle('complot-panel_press', '{"key":"Back","tabId":"device"}', 'en')).toBe(
      'Press a key on the device Back',
    );
    expect(panelAskTitle('complot-panel_rotate', '{"tabId":"device"}', 'es')).toBe(
      'Girar el dispositivo',
    );
    expect(panelAskTitle('complot-panel_screenshot', '{"tabId":"device"}', 'en')).toBe(
      'Look at the device',
    );
    // A page named like a device is still a page: only these names are the Device tab.
    expect(panelAskTitle('complot-panel_click', '{"ref":"e1","tabId":"devices"}', 'en')).toBe(
      'Press on the page',
    );
  });
});
